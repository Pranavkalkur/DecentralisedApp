# ADR 0006: Command Query Responsibility Segregation (CQRS)

- **Status**: Accepted
- **Date**: 2026-07-16
- **Authors**: Antigravity & Pranav Kalkur

---

## 1. Context and Problem Statement
Telemetry platforms exhibit asymmetric read/write ratios:
* **The Write Path** is highly write-intensive, consisting of sequential metric appends from numerous nodes.
* **The Read Path** consists of periodic queries from a few dashboard users asking for aggregated statistics over specific time windows (e.g. average CPU utilization of Node A over the last 1 hour).

Running reads and writes on the same database tables using the same application models leads to database lock contention, slow dashboard load times, and API gateway timeouts.

---

## 2. Decision Drivers
- **Write Availability**: Ingestion writes must never be blocked by slow database read queries.
- **Read Performance**: Dashboards must load charts and history in under 50ms.
- **Independent Scaling**: The write-ingestion nodes should scale independently from the read-API nodes.

---

## 3. Alternatives Considered

### Alternative A: Unified Read-Write Architecture
* **Pros**: Simple code layout. Single database API. Easy database transactions.
* **Cons**: A slow analytical query (e.g. calculating 30-day moving averages of metrics) locks database tables/indexes, stalling incoming telemetry writes.

### Alternative B: CQRS (Command Query Responsibility Segregation)
* **Pros**: Complete separation of concerns.
  - **Commands (Writes)**: Optimized for raw append speed. Telemetry is streamed to Redis, batch inserted to PostgreSQL, and has no complex joins.
  - **Queries (Reads)**: Read APIs query cache layers (Redis) and read-replicas, utilizing pre-aggregated or index-optimized data models.
* **Cons**: Higher architectural complexity. Leads to eventual consistency.

---

## 4. Decision
We chose **Alternative B (CQRS)**. 

Our application separates telemetry ingestion (the Command) from telemetry visualization (the Query). Agents stream data to the ingestion path, which writes to an event log (Redis Streams). The read-path APIs query historical data separately, routing through Redis caching structures.

---

## 5. Consequences
- **Positive**:
  - Analytical reads cannot block telemetry writes.
  - Ingest gateways scale horizontally without database connection pool sizing limits.
  - Read queries are optimized using dedicated caching and pre-aggregation.
- **Negative**:
  - Introduce eventual consistency (there is a slight lag between when an agent sends a metric and when it appears in historical database charts).
  - Codebase is partitioned into separate modules for commands and queries.
