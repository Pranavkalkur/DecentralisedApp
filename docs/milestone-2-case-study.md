# Milestone 2 Case Study: Asynchronous Stream Ingestion & CQRS

This case study reviews the transformation of our telemetry ingestion path from a synchronous, database-coupled model (Milestone 1) to a decoupled, event-driven architecture using Redis Streams and asynchronous workers (Milestone 2).

---

## 🏗️ Architecture Design & Data Flow

Under our event-driven model, telemetry ingestion is divided into a separate **Write Path** (asynchronous stream buffering) and **Read Path** (direct database querying).

```mermaid
sequenceDiagram
    autonumber
    participant Agent as Monitored Server Agent
    participant Gateway as REST Ingestion Gateway
    participant Stream as Redis Stream (telemetry_stream)
    participant Worker as Storage Worker Daemon
    participant DB as PostgreSQL (metrics table)

    Note over Agent, Gateway: Write Path (Buffered)
    Agent->>Gateway: POST /api/v1/nodes/telemetry (Payload + Trace ID)
    Active-check: Gateway checks node registration in PG
    Gateway->>Stream: XADD (TelemetryEvent with timestamp)
    Gateway-->>Agent: HTTP 201 Created (success: true, entryId, traceId)

    Note over Stream, DB: Asynchronous Processing Path
    loop Long Polling (BLOCK 2000ms)
        Worker->>Stream: XREADGROUP (GROUP telemetry_storage_group)
        Stream-->>Worker: Batch of events (max 100)
    end
    Worker->>DB: createMany() (Bulk Insert transaction)
    Worker->>DB: update() (Bulk Update node lastHeartbeat)
    Worker->>Stream: XACK (Acknowledge processed Entry IDs)
```

---

## 📋 API Specification (Updated Ingestion)

### Ingest Node Telemetry
* **Method**: `POST`
* **Route**: `/api/v1/nodes/telemetry`
* **Headers**: `Content-Type: application/json`
* **Request Schema (Zod)**:
  ```json
  {
    "nodeId": "04bd7b42-e2ae-4824-946c-5e0266f9f4f1",
    "cpuUtilization": 14.52,
    "memoryUtilization": 58.91,
    "networkInBytes": 102400,
    "networkOutBytes": 204800,
    "latencyMs": 12.4,
    "packetLossPct": 0
  }
  ```
* **Success Response (`HTTP 201 Created`)**:
  ```json
  {
    "success": true,
    "entryId": "1721150493000-0",
    "traceId": "tr-9ce6ba25-9343-468f-b1b7-6d2805eb8baa"
  }
  ```
* **Response Concept**: The endpoint no longer returns a database record ID. Returning a Redis Stream `entryId` represents that the event has been safely appended to the write buffer. Database persistence is eventually consistent.

---

## 📖 Deep-Dive Learning Notes

### 1. Redis Streams vs. Pub/Sub
* **Pub/Sub (Publish/Subscribe)**: Fire-and-forget. Messages are pushed to active TCP subscribers but never persisted. If a subscriber is offline, crashed, or restarting, **messages are lost forever**.
* **Redis Streams**: Append-only log. Events are persisted to disk (via Redis AOF/RDB) and assigned unique IDs. Even if all workers are offline, messages compile inside the stream buffer, waiting to be consumed when workers recover.

### 2. Consumer Groups & The Pending Entries List (PEL)
* **Consumer Group**: Allows multiple instances of a worker to cooperate in processing a single stream. Redis partitions the stream so that each event is delivered to only *one* worker in the group, enabling horizontal scaling.
* **Pending Entries List (PEL)**: When a consumer pulls an event using `XREADGROUP`, Redis moves it into the PEL for that specific consumer. The event remains in the PEL until the consumer calls `XACK`. This prevents message loss due to network interruptions or crashes during processing.

---

## 🛠️ Common Bugs & Debugging Strategies

### 1. The Poison Pill Event
* **Problem**: An event with a corrupted payload or missing fields is published to the stream. The worker fails to parse/save it, throws an error, and fails to ACK. The event stays in the PEL and is re-delivered indefinitely, crashing the worker in a loop.
* **Solution**: Implement defensive validation in the worker. In `StorageConsumer`, if an event has an invalid schema, we log a warning and **ACK it immediately** to remove it from the stream, preventing worker starvation. In production, this can be routed to a Dead Letter Queue (DLQ).

### 2. Stream Consumer Race Conditions (Duplicate Heartbeats)
* **Problem**: Concurrently updating a node's heartbeat using `Promise.all` can cause PostgreSQL database deadlocks or row locks if the same node has multiple events in the same batch.
* **Solution**: Dedup node heartbeat records inside the worker memory before writing. By mapping `nodeId -> latestHeartbeatDate` into a unique `Map` inside `StorageConsumer`, we run exactly *one* query per unique node in the batch.

---

## 💬 Backend Engineering Interview Questions & Answers

### Q1. Why use Redis Streams instead of Pub/Sub?
> **Answer**: Pub/Sub is a "fire-and-forget" broker that does not persist messages. If a subscriber is down during message delivery, the message is lost. Redis Streams act as a persistent, append-only log that stores events in memory (and snapshots to disk). This guarantees that even if our storage worker crashes, no telemetry data is lost, supporting reliable asynchronous delivery.

### Q2. Why introduce eventual consistency?
> **Answer**: Eventual consistency decouples our fast write path (HTTP Gateway) from our slow persistence layer (PostgreSQL disk I/O). Instead of waiting for database transaction logs to flush on every API call, we queue the event in Redis Streams in `< 5ms`. The database catches up asynchronously. This increases write throughput, prevents database connection exhaustion under load spikes, and makes the system resilient to database downtime.

### Q3. What happens if the worker crashes after reading but before acknowledging?
> **Answer**: When a consumer pulls a message, Redis places it in the Pending Entries List (PEL) for that consumer. If the consumer crashes before calling `XACK`, the message remains in the PEL. Upon restart, our custom base consumer reads from stream ID `0` (which fetches pending un-ACKed messages first) rather than `>` (new messages). This ensures the message is processed and acknowledged, guaranteeing **At-Least-Once Delivery**.

### Q4. What is a consumer group?
> **Answer**: A consumer group is an abstraction in Redis Streams that allows a pool of workers to divide incoming events among themselves. Each message in the stream is delivered to exactly one active consumer in the group, allowing us to scale processing capacity horizontally by adding more worker processes.

### Q5. What is the Pending Entries List (PEL)?
> **Answer**: The PEL is a tracking system in Redis that records which messages have been delivered to which consumers in a group but have not yet been acknowledged (`XACK`). It maintains metadata like delivery count and idle time, which allows systems to detect dead workers and reclaim abandoned messages.

### Q6. Why batch writes?
> **Answer**: Direct row-by-row database inserts create high network roundtrip overhead and commit lock contention. Executing bulk inserts (such as Prisma's `createMany` which compiles into a single multi-value `INSERT` query) dramatically reduces network overhead and database transaction log flushes, increasing write performance by over 10x.

### Q7. What is backpressure?
> **Answer**: Backpressure occurs when the rate of incoming events exceeds the processing capacity of the consumer workers. In a direct database model, this manifests as API request queues filling up and dropping requests. In an event-driven stream model, the stream acts as a buffer. If consumers are slow, the queue size grows in Redis, preventing the gateway from crashing and allowing workers to process messages at their maximum stable rate.

### Q8. How do you scale consumers horizontally?
> **Answer**: We launch multiple instances of our Storage Worker process. Since all instances register under the same consumer group (`telemetry_storage_group`) with unique consumer names (e.g. appending process IDs or hostnames), Redis automatically partitions the stream and routes new messages to available workers.

### Q9. Why separate producers and consumers?
> **Answer**: Separating producers and consumers implements the Single Responsibility Principle. The Gateway only produces events, caring nothing about database tables or connections. The Worker only consumes events, caring nothing about HTTP status codes, routing, or validation. This allows us to scale, upgrade, or deploy these services completely independently.

### Q10. Why use message versioning?
> **Answer**: In a production system, message formats evolve over time. If we deploy a new Gateway version that changes the telemetry payload structure, our running workers would crash trying to parse it. By including a `version: 'v1'` key in our event contract, our workers can check the version field and dynamically route payloads to compatible parser functions, enabling zero-downtime rolling deployments.
