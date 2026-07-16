# ADR 0003: Choosing Redis Streams as our Messaging Backplane

- **Status**: Accepted
- **Date**: 2026-07-16
- **Authors**: Antigravity & Pranav Kalkur

---

## 1. Context and Problem Statement
To support a decoupled event-driven pipeline, the system requires a high-throughput message broker to act as an ingestion buffer. It must support multiple independent consumers (Storage, Alerts, Dashboards) reading the same stream of data.

---

## 2. Decision Drivers
- **Throughput & Latency**: Message delivery latency should be under 1ms.
- **Resource Footprint**: The infrastructure must run on developer laptops and standard isolated virtual machines without hogging gigabytes of RAM.
- **Multi-Consumer Support**: Support for "pub/sub" patterns and "consumer groups" (allowing load-balanced parallel processing of queue items).

---

## 3. Alternatives Considered

### Alternative A: RabbitMQ
* **Pros**: Relational AMQP routing key support, highly durable, native acknowledgment protocols.
* **Cons**: Slower than in-memory alternatives. Higher setup complexity. RabbitMQ does not support multiple consumers reading the same historical events from the queue independently (once a message is acknowledged, it is deleted from the queue).

### Alternative B: Apache Kafka
* **Pros**: High-throughput distributed commit log, partition-based scaling, infinite retention.
* **Cons**: Extreme operational overhead (requires ZooKeeper/KRaft, large JVM memory footprint, complex client configurations). Overkill for a local or medium-scale system.

### Alternative C: Redis Streams
* **Pros**: In-memory speeds (100k+ operations per second). Native support for Consumer Groups (XGROUP). Allows multiple consumers to read historical metrics independently. We already require Redis for rate limiting and cache layers, reducing our infrastructure footprint to a single container.
* **Cons**: Memory-bound (events are stored in RAM). Requires configuring message trimming (MAXLEN) to prevent RAM exhaustion.

---

## 4. Decision
We chose **Alternative C (Redis Streams)**. 

Redis Streams matches our requirement for low-latency event buffering while sharing the same memory engine we use for caching and rate limiting. It supports multi-consumer pattern groups out of the box.

---

## 5. Consequences
- **Positive**:
  - Sub-millisecond queue insertion latencies.
  - Zero addition of new infrastructure components (reuses Redis).
  - Clean scaling of workers using Consumer Groups.
- **Negative**:
  - We must actively trim streams (`XADD MAXLEN ~ 10000`) to prevent unbounded RAM usage.
  - Telemetry is volatile if Redis crashes and lacks persistent append-only configurations (AOF/RDB configuration must be explicitly enabled).
