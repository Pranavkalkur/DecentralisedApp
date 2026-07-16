# Distributed Systems & Networking Interview Prep Ledger

This ledger contains design decisions, alternatives, trade-offs, and actual interview questions derived directly from the engineering of the Sentinel Observability Platform.

---

## 🗂️ Architectural Ledger

### 1. REST Gateway Framework (Fastify vs. Express)
* **Why**: Fastify is a modern, high-performance web framework for Node.js. It features a custom schema compiler (integrated with Ajv/Zod) and is up to **3-5x faster** than Express due to its highly optimized routing tree and serialization mechanism (`fast-json-stringify`).
* **Alternative**: Express (the industry classic, but relies on middleware overhead, has slower regex-based routing, and lacks native async/await error handlers without wrapping).
* **Trade-off**: Express has a larger ecosystem of legacy plugins, whereas Fastify has a steeper initial configuration curve for things like custom schema compilers (e.g., Zod Type Provider setup).
* **Failure Mode**: Schema compile-time crashes if Zod validation hooks conflict with Fastify's native Ajv validators (remediated by setting up `fastify-type-provider-zod`).
* **Interview Question**: *"Why did you choose Fastify over Express for a high-throughput ingestion endpoint?"*
  * **Answer**: Ingestion endpoints must process high volumes of concurrent network I/O. Express utilizes regular expressions for routing and relies on standard runtime JSON serialization. Fastify uses a Radix Trie router (extremely fast route matching) and pre-compiles JSON serialization schemas using the V8 engine, which minimizes runtime CPU cycles. Additionally, Fastify supports a schema-first design using Zod, rejecting invalid payloads before route handler execution to protect memory.

---

### 2. Event Ingestion Pipeline (Redis Streams vs. Redis Pub/Sub)
* **Why**: Telemetry events must be preserved even if the database is offline or workers crash. Redis Streams act as a persistent, append-only log that stores events in memory with disk snapshots, guaranteeing durability.
* **Alternative**: Redis Pub/Sub (fire-and-forget; if no active listener is connected, the message is dropped and lost).
* **Trade-off**: Redis Streams require managing consumer groups, tracking read offsets, and acknowledging messages, whereas Pub/Sub is operationally simple with nearly zero state overhead.
* **Failure Mode**: Memory exhaustion if the stream grows indefinitely (mitigated by implementing approximate stream trimming using `MAXLEN ~ 100000`).
* **Interview Question**: *"What is the difference between Redis Streams and Redis Pub/Sub, and when would you use each?"*
  * **Answer**: Redis Pub/Sub is a real-time messaging channel designed for instantaneous broadcast fan-out. It does not store historical messages. If a subscriber is offline, they miss the event. It is perfect for live dashboard socket feeds. Redis Streams, on the other hand, are persistent append-only logs. Messages are assigned IDs and preserved until explicitly acknowledged. It supports Consumer Groups, which coordinate delivery to pools of workers and track un-ACKed messages in a Pending Entries List (PEL) for self-healing. We use Streams for the Write/Persistence path to guarantee durability, and Pub/Sub for the real-time Read/UI path.

---

### 3. Write-Path Persistence (Decoupled Worker vs. Direct DB Writes)
* **Why**: Direct database writes inside route handlers block the request loop on disk I/O, leading to connection pool exhaustion under load. Offloading writes to Redis Streams and consuming them with an asynchronous worker decouples the gateway.
* **Alternative**: Synchronous database writes (highly consistent, immediate feedback to client, but low throughput).
* **Trade-off**: Eventual consistency. The REST Gateway responds with `201 Created` immediately, but the metrics are not visible in PostgreSQL queries until the worker runs its batch insert, introducing a sub-second lag.
* **Failure Mode**: PostgreSQL crashes, causing the worker to fail. (Mitigated by worker not acknowledging messages; they remain in the stream PEL to be retried automatically when PG returns).
* **Interview Question**: *"Explain how your system maintains eventual consistency and handles database outages."*
  * **Answer**: In our architecture, the REST Gateway writes telemetry payloads to a Redis Stream and returns immediately. A background worker pulls messages from this stream using a consumer group, groups them, and bulk-inserts them into PostgreSQL in batches of 100. If the database crashes, the worker's write transaction fails, and it catches the error without calling `XACK`. The events remain in the Pending Entries List (PEL). Once the database recovers, the worker reads from offset `0` (recovery mode), writes the backlog, and acknowledges them. The client receives immediate success responses while the system guarantees data integrity in the background.
