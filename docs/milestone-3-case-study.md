# Milestone 3 Case Study: Real-Time Stream Pub/Sub & WebSocket Gateway

This case study reviews the implementation of our real-time network path (Read Path), which uses Redis Pub/Sub for sub-second database fan-out and a stateful WebSocket Gateway to stream telemetry updates directly to active dashboard subscribers.

---

## 🏗️ Real-Time Network Architecture

Milestone 3 decouples our **historical persistence path** (durability) from our **real-time event streaming path** (latency).

```mermaid
graph TD
    Agent[Agent Daemon] -->|1. HTTP POST| RESTGateway[REST Gateway]
    RESTGateway -->|2. Buffer Write| RedisStream[Redis Stream]
    
    subgraph Storage Worker Thread
        RedisStream -->|3. Pull Batch| StorageWorker[Storage Worker]
        StorageWorker -->|4. Bulk Persist| PG[(PostgreSQL)]
        StorageWorker -->|5. Publish Fanout| RedisPubSub{Redis Pub/Sub Channel}
    end

    subgraph WebSocket Gateway Cluster
        RedisPubSub -->|6. Subscriber Stream| WSGateway[WS Gateway Port 3001]
        WSGateway -->|7. Subscription Filter| ConnMgr[Connection Manager]
    end

    Dashboard1[Dashboard Client 1] -->|ws://| WSGateway
    Dashboard2[Dashboard Client 2] -->|ws://| WSGateway

    ConnMgr -->|8. Targeted Broadcast| Dashboard1
```

---

## 📡 Connection Lifecycle Sequence

The life of a real-time subscription WebSocket connection follows a strict lifecycle to optimize state and manage memory leaks:

```text
Connect
   │
   ▼
Handshake (HTTP upgrade request to ws://localhost:3001/ws/dashboard)
   │
   ▼
Authorize & Initialize Socket state (isAlive = true)
   │
   ├─► [Command Frame Received] ──► Parse Action (subscribe/unsubscribe) ──► Update ConnectionManager
   │
   ├─► [Heartbeat Schedule] ──► Send Ping ──► Expect Pong within 30s ──► Reset isAlive
   │                                  │
   │                                  └─► Timeout ──► Terminate Socket
   ▼
Disconnect (User leaves page / Unplugs ethernet cable)
   │
   ▼
Teardown & O(1) Reverse lookup cleanup (De-register socket from all nodes in ConnectionManager)
```

---

## 🧠 Real-Time System Design Details

### 1. Connection Manager (Targeted Routing)
To prevent broadcasting every telemetry packet to every client, our `ConnectionManager` utilizes a bi-directional index:
* **Forward Map (`NodeId -> Set<WebSocket>`)**: Allows the Pub/Sub listener to fetch the list of clients watching a node and send updates to them only.
* **Reverse Map (`WebSocket -> Set<NodeId>`)**: Tracks all nodes a specific client is watching. When the socket disconnects, it performs an **`O(1)` cleanup** to wipe all subscription sets without scanning the entire forward index.

### 2. Custom Heartbeats & Dead-Socket Detection
Standard TCP sockets do not immediately detect connection drops if the physical layer is interrupted (e.g. wire pulled, cellular switch). To prevent "ghost connections" from leaking server memory:
* The Gateway initiates a Ping frame every 30 seconds.
* If a Pong frame is not received before the next tick (`isAlive` remains `false`), the Gateway forcefully calls `socket.terminate()`, releasing socket descriptors and clearing subscription memory.

### 3. Backpressure Mitigation (Slow Clients)
A fast server publishing metrics at a high frequency can easily saturate a slow client's connection (mobile client, poor network link). To prevent the server from buffering unsent frames in RAM:
* We check `socket.bufferedAmount` (bytes currently queued in the TCP buffer) before transmitting.
* If the buffer exceeds **512 KB**, we drop the telemetry packet immediately, prioritizing server stability over delivering stale real-time ticks.

---

## 💬 System Design Interview Prep: WebSockets & Pub/Sub

### Q1. Why separate the write path (Streams) from the read path (Pub/Sub)?
> **Answer**: They serve different operational requirements. Redis Streams provide **durability and persistence**. If our database or workers crash, the stream accumulates events, allowing workers to resume processing from the last offset. Redis Pub/Sub provides **real-time, low-latency fan-out**. It is in-memory and fire-and-forget. Using Pub/Sub for live dashboard feeds ensures that WebSocket gateways process updates in microseconds without polluting the durable stream queue.

### Q2. What is a "half-open" connection, and how does your heartbeat solve it?
> **Answer**: A half-open connection occurs when one side of a TCP connection terminates (due to power loss, network routing failure, or signal loss) without sending a FIN/RST packet to notify the other side. The server assumes the socket is open and continues to allocate memory and broadcast events. Our heartbeat solves this by sending active WS Pings every 30 seconds. If the client fails to return a Pong within that period, the connection is closed, triggering memory cleanup.

### Q3. How does your system handle backpressure on WebSocket connections?
> **Answer**: If a client's network connection slows down, the data sent by the server piles up in Node's runtime socket buffer. We monitor `socket.bufferedAmount` before sending. If the queued data exceeds 512 KB, we discard the current packet. Since telemetry represents time-series data, dropping an intermediate update is acceptable as the client will receive the latest state in the next interval, protecting our server from Out-Of-Memory (OOM) failures.

### Q4. Why is a reverse map (`clientSubs`) necessary in the Connection Manager?
> **Answer**: When a client disconnects, we must remove their socket instance from all node subscription sets. Without a reverse map, we would have to loop through every single Node ID key in our database subscription index and scan the associated Socket Sets to delete the socket—which is an `O(N)` operation. The reverse map keeps a record of exactly which Node IDs the client is subscribed to, allowing `O(1)` cleanup.

### Q5. How would you scale the WebSocket Gateway horizontally?
> **Answer**: Since WebSocket connections are stateful, clients are pinned to specific server nodes. We can run multiple WebSocket gateway instances behind an Nginx load balancer configured with session affinity (sticky sessions) or round-robin routing. To synchronize real-time updates across multiple WebSocket servers, we use Redis Pub/Sub as our central bus: every WS gateway instance subscribes to `telemetry_pubsub` and broadcasts matching metrics to its locally connected clients.

### Q6. Why use Fastify WebSockets instead of Socket.io?
> **Answer**: Socket.io is a heavy abstraction layer that provides automatic fallbacks (like long-polling) and custom framing. While developer-friendly, it introduces high frame size overhead and memory footprint. Fastify WebSockets uses the native, lightweight standard WebSocket protocol, yielding significantly higher raw throughput, smaller memory footprint per connection, and full compatibility with standard browser socket APIs.

### Q7. How does Redis Pub/Sub compare to a traditional broker like RabbitMQ?
> **Answer**: Redis Pub/Sub is designed for ultra-fast, in-memory message distribution with latency under `< 1 ms`. However, it lacks advanced broker features like persistent exchange queues, message acknowledgments, routing keys, or dead-letter queues. For broadcasting real-time monitoring charts where speed is critical and minor packet drops are acceptable, Redis Pub/Sub is far superior. For transactional data, a broker like RabbitMQ is better.

### Q8. What happens to the WebSocket connection if Redis crashes?
> **Answer**: If Redis crashes, our subscriber client emits an error and initiates reconnection attempts. Since no new pub/sub messages are received, the WebSocket gateways stop broadcasting updates. However, the existing WebSocket connections to dashboards remain open due to our local heartbeat loops, recovering live streams automatically as soon as Redis comes back online.

### Q9. Why did you use `Promise.all` in the Storage Worker when publishing to Pub/Sub?
> **Answer**: The worker processes telemetry events in batches of up to 100. Instead of executing 100 sequential Redis `PUBLISH` TCP roundtrips (which would take ~50-100 ms due to network turnarounds), we execute them concurrently using `Promise.all`. This allows the Node.js event loop to pipeline the requests, reducing the total publish time to a few milliseconds.

### Q10. How do you authorize WebSocket connections?
> **Answer**: WebSocket handshakes start as standard HTTP GET requests. We can inspect cookies, query parameters, or authorization headers during this initial HTTP handshake phase. If the token is invalid or missing, we return a `401 Unauthorized` HTTP status code and reject the socket upgrade before the WebSocket connection is established.
