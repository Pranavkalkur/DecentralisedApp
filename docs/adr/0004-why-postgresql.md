# ADR 0004: PostgreSQL for Storage and Time-Series Modeling

- **Status**: Accepted
- **Date**: 2026-07-16
- **Authors**: Antigravity & Pranav Kalkur

---

## 1. Context and Problem Statement
Monitored telemetry data consists of two distinct data classes:
1. **Relational Metadata**: Users, Monitored Nodes, Alert Rules, and Audit Logs.
2. **Time-Series Metrics**: High-frequency, append-only recordings of CPU/Memory (written every 2 seconds).

We need a database solution that enforces strict schema integrity for metadata while handling efficient time-series queries.

---

## 2. Decision Drivers
- **Data Integrity**: Enforce strict relational safety (foreign keys, cascading deletes) between Nodes, Metrics, and Alerts.
- **Developer Overhead**: Avoid managing two separate database engines (SQL and NoSQL/TSDB) during local development and testing.
- **Relational Querying**: Support complex joins (e.g. active alerts grouped by node IP and user permission level).

---

## 3. Alternatives Considered

### Alternative A: MongoDB or Cassandra (NoSQL)
* **Pros**: High-throughput horizontal scaling, schema flexibility.
* **Cons**: No native relational integrity. Joins must be computed in application memory, which increases latency and system complexity.

### Alternative B: ClickHouse or TimescaleDB (Dedicated TSDB)
* **Pros**: Incredible column-based compression and performance for aggregation queries.
* **Cons**: ClickHouse does not handle small OLTP transactions (like user auth or node registration updates) efficiently. TimescaleDB requires loading native C extensions into PostgreSQL.

### Alternative C: PostgreSQL (RDBMS)
* **Pros**: Excellent relational support. With proper index planning (Composite B-Tree Indexes) and daily data purging, Postgres easily handles millions of timeseries records.
* **Cons**: B-Tree indexes degrade in write performance once the table size exceeds RAM boundaries.

---

## 4. Decision
We chose **Alternative C (PostgreSQL)** for the initial phase, utilizing Prisma ORM. 

To prevent scale bottlenecks, we designed our write-path as a **decoupled worker**. The Gateway does not know PostgreSQL exists—it only talks to Redis. Therefore, if data volumes expand, we can swap or extend the `Storage Consumer` worker to write metrics to a specialized Time-Series Database (like ClickHouse or TimescaleDB) without changing a single line of code in our Ingestion Gateway or Agent Daemons.

---

## 5. Consequences
- **Positive**:
  - Simplified deployment architecture (one database engine).
  - Strong relational safety.
  - Pluggable storage architecture.
- **Negative**:
  - PostgreSQL will experience index bloating if high-frequency metrics are kept forever. We must enforce a 24-hour metric retention policy using automated pruning scripts.
