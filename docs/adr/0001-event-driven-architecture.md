# ADR 0001: Event-Driven Architecture (EDA) for Telemetry Ingestion

- **Status**: Accepted
- **Date**: 2026-07-16
- **Authors**: Antigravity & Pranav Kalkur

---

## 1. Context and Problem Statement
Our platform ingests high-frequency metrics (CPU, RAM, Network I/O, Latency, Packet Loss) from multiple remote agents every 2 seconds. In a traditional synchronous request-response architecture, the Ingestion Gateway receives the data, opens a transaction, writes to the database, and waits for a success response before acknowledging the client. 

As the number of monitored nodes increases from 5 to 500, database connection exhaustion and write bottlenecks will block the Event Loop of the Gateway. If the database locks or slows down, the entire ingestion endpoint halts, resulting in packet loss at the edge.

---

## 2. Decision Drivers
- **Ingestion Throughput**: Ingestion gateways must remain highly available and process payloads in under 5ms.
- **Fault Isolation**: If the storage engine (Postgres) crashes, remote agents should not fail to ingest telemetry.
- **Extensibility**: Adding new consumers (e.g., alert engines, real-time dashboards, anomaly detectors) should not require modifying the gateway or agent scripts.

---

## 3. Alternatives Considered

### Alternative A: Synchronous Direct-to-DB Writes
* **Pros**: Simple to write and debug. Relational constraints (FKs) are validated instantly.
* **Cons**: Gateway performance is bound by database IOPS (Input/Output Operations Per Second). Connection pools can easily exhaust under load.

### Alternative B: Event-Driven Architecture via Event Bus
* **Pros**: Ingestion Gateway validates inputs, pushes them to a memory-backed broker, and returns immediately. Workers handle database writes out-of-band.
* **Cons**: Higher complexity. Requires managing a message broker and handling eventual consistency.

---

## 4. Decision
We chose **Alternative B (Event-Driven Architecture)**. 

The Ingestion Gateway will validate incoming agent packets, append them to a memory-backed stream buffer, and respond with `202 Accepted` immediately. A pool of stateless background workers will consume this buffer asynchronously to update the database, compute alerting states, and push to dashboards.

---

## 5. Consequences
- **Positive**:
  - Ingest latency drops to sub-millisecond levels.
  - Gateway memory and CPU usage remain flat and predictable.
  - A database outage does not result in lost agent telemetry; data is safely buffered in the stream.
- **Negative**:
  - Introduces eventual consistency (telemetry takes a few milliseconds to reflect in historical DB reads).
  - Requires monitoring memory/backpressure on the stream broker.
