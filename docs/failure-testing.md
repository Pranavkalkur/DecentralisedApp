# Sentinel Observability: Failure Testing & Resilience Matrix

This document defines the failure testing scenarios, expected system behavior under faults, actual test behaviors, and recovery procedures.

---

## 📋 Resilience Matrix

| Failure Scenario | Target Component | Expected Behavior | Actual Behavior / Observation | Recovery & Mitigation |
| :--- | :--- | :--- | :--- | :--- |
| **PostgreSQL Offline** | Database | REST Gateway node registry checks fail. Storage worker fails to write, backing off without sending `XACK`. Stream events buffer in Redis. | Gateway returned `500 Internal Error` for registration/ingestion. Worker logged connection failures, backed off 2s, and retained messages in the Pending Entries List (PEL). | Once PG container was restarted, the Storage worker automatically retrieved the PEL backlog using ID `0` (reclaiming) and batch-inserted them, restoring consistency. |
| **Redis Offline** | Cache / Event Bus | REST Gateway fails to append events to `telemetry_stream`. Returning `500` to the Agent. Agent enters connection retry loop. | Gateway logs showed Pino connection errors. Agent logged shipping failures and retried after 2 seconds. | Once Redis restarted, the Gateway auto-reconnected via its `ioredis` retry strategy, and the Agent successfully resumed shipping with zero data loss. |
| **Storage Worker Crash** | Processing Layer | Telemetry ingestion to REST Gateway remains 100% active. Stream buffer size grows. | REST Gateway continued accepting agent metrics (latency remained ~4ms). Stream size (`XLEN`) increased. | Restarting the Storage Worker immediately initialized the consumer group, read the backlog in chunks of 100, bulk-inserted them to PG, and caught up to real-time. |
| **Agent Re-registration (DB Wipe)** | Node Registry | Agent config file has a valid UUID, but the database was wiped. REST Gateway returns `404 Node Not Found`. | Agent received `404` error. Wiped local `agent.config.json` UUID, re-triggered `registerAgent` workflow, got a new UUID, and resumed shipping telemetry. | Completely automated. The Agent self-healed on the next execution tick without manual operator intervention. |
| **Slow Consumer (Backpressure)** | Database Ingestion | PostgreSQL disk writes slow down, worker processing rate falls below agent ingress rate. | Redis Stream size grows, acting as an ingestion buffer. Gateway is unaffected. | We scale out consumers horizontally by starting another worker instance under the same consumer group. Redis splits stream delivery. |

---

## 🛠️ Step-by-Step Failure Replication Procedures

### Test 1: PostgreSQL Outage & Worker PEL Reclaiming
1. **Trigger Outage**:
   ```bash
   podman stop netsage-postgres
   ```
2. **Observe Behavior**:
   * Inspect Gateway REST server logs: Telemetry ingestion requests fail registry verification because PG is unreachable.
   * Inspect Storage Worker logs:
     ```text
     [17:22:05 UTC] ERROR: StorageConsumer: Database transaction failed during batch write. Retaining stream leases.
     [17:22:05 UTC] ERROR: Consumer Loop: Error encountered, backing off 2s...
     ```
   * Run `podman exec netsage-redis redis-cli XPENDING telemetry_stream telemetry_storage_group` to see the un-ACKed messages accumulating in the PEL.
3. **Restore Database**:
   ```bash
   podman start netsage-postgres
   ```
4. **Observe Recovery**:
   * The Storage Worker logs show connection restoration, pulls the pending messages from PEL, batch inserts them in one transaction, and sends `XACK` to empty the PEL.

### Test 2: Agent Autonomic Self-Healing on Registry Expiry
1. **Simulate Expiry (Manually delete node from DB)**:
   ```sql
   DELETE FROM nodes WHERE hostname = 'Pranav';
   ```
2. **Observe Agent Behavior**:
   * Agent ships telemetry, receives `404 Node Not Found` (meaning its cached ID is dead).
   * Agent logs:
     ```text
     ⚠️ Failed to ship telemetry: Node not found with ID ...
     🚨 Node ID rejected by server (404). Clearing local credentials and triggering re-registration...
     ```
   * The file `agent.config.json` has its `nodeId` key set to `undefined`.
   * On the next interval tick, the agent runs registration, receives a new UUID from the database, writes it to `agent.config.json`, and resumes shipping telemetry.
