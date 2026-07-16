# Milestone 1: Observability Core, Auto-Registration & Telemetry Ingestion

---

## 1. System Design & Data Flow
In Milestone 1, we establish the foundation of our platform. A monitored server running the lightweight **Sentinel Agent** auto-registers with our REST Gateway on its first boot, retrieves a UUID lease, and begins streaming local resource consumption telemetry (CPU utilization, memory usage, network throughput, and connection latency) back to the gateway.

```mermaid
sequenceDiagram
    autonumber
    actor Agent as Sentinel Agent Daemon
    participant Gateway as REST Gateway (Fastify)
    participant Service as Telemetry Service
    participant Repo as Telemetry Repository
    participant DB as Database (PostgreSQL)

    Note over Agent: 1. Reads local agent.config.json
    alt No nodeId found in config
        Agent->>Gateway: POST /api/v1/nodes/register { hostname, ipAddress, osType }
        Note over Gateway: Validate body via Zod
        Gateway->>Service: registerNode(input, traceId)
        Service->>Repo: findNodeByHostnameAndIp(hostname, ipAddress)
        Repo->>DB: SELECT * FROM nodes WHERE...
        DB-->>Repo: Node | null
        alt New Node
            Service->>Repo: createNode(input)
            Repo->>DB: INSERT INTO nodes (status: "online")
        else Existing Node
            Service->>Repo: updateNodeHeartbeat(id, "online", NOW())
            Repo->>DB: UPDATE nodes SET status="online"...
        end
        DB-->>Repo: Node
        Repo-->>Service: Node
        Service-->>Gateway: Node
        Gateway-->>Agent: 200 OK { nodeId: "uuid..." }
        Note over Agent: Write nodeId to agent.config.json
    end

    loop Every 2 Seconds (Telemetry loop)
        Agent-->>Agent: Poll local hardware and network metrics
        Agent->>Gateway: POST /api/v1/nodes/telemetry { nodeId, cpu, memory, ... }
        Note over Gateway: Generate Trace ID & Validate
        Gateway->>Service: ingestTelemetry(input, traceId)
        Service->>Repo: findNodeById(nodeId)
        Repo->>DB: SELECT * FROM nodes WHERE id = nodeId
        DB-->>Repo: Node | null
        Service->>Repo: createMetric(input)
        Repo->>DB: INSERT INTO metrics (nodeId, cpu, memory, ..., traceId)
        Service->>Repo: updateNodeHeartbeat(nodeId, "online", NOW())
        Repo->>DB: UPDATE nodes SET status="online", lastHeartbeat=NOW()
        Gateway-->>Agent: 201 Created { success: true, traceId }
    end
```

---

## 2. API Specifications

### 2.1 Node Registration
- **URL**: `/api/v1/nodes/register`
- **Method**: `POST`
- **Headers**:
  - `Content-Type: application/json`
  - `X-Trace-ID`: `tr-uuid...` (Optional, generated on gateway if missing)
- **Request Body (Zod Validated)**:
  ```json
  {
    "hostname": "prod-web-server-1",
    "ipAddress": "192.168.1.15",
    "osType": "Linux 6.8.0-amd64"
  }
  ```
- **Responses**:
  - **`200 OK`** (Registration Success):
    ```json
    {
      "success": true,
      "nodeId": "6a63495d-ba5d-4769-b400-0346a0dcf3f0",
      "message": "Node registered successfully"
    }
    ```
  - **`400 Bad Request`** (Validation failure, e.g., missing hostname or invalid IP):
    ```json
    {
      "success": false,
      "error": "Validation Failed",
      "details": [
        { "field": "ipAddress", "message": "Must be a valid IPv4 address" }
      ],
      "traceId": "tr-b91ad5cf-..."
    }
    ```

### 2.2 Telemetry Ingestion
- **URL**: `/api/v1/nodes/telemetry`
- **Method**: `POST`
- **Headers**:
  - `Content-Type: application/json`
  - `X-Trace-ID`: `tr-uuid...` (Optional)
- **Request Body (Zod Validated)**:
  ```json
  {
    "nodeId": "6a63495d-ba5d-4769-b400-0346a0dcf3f0",
    "cpuUtilization": 14.52,
    "memoryUtilization": 61.22,
    "networkInBytes": 1048576,
    "networkOutBytes": 2097152,
    "latencyMs": 15.4,
    "packetLossPct": 0
  }
  ```
- **Responses**:
  - **`201 Created`** (Metrics persisted):
    ```json
    {
      "success": true,
      "metricId": "8f3e2b9c-d01a-463e-b710-...",
      "traceId": "tr-79ede378-a7ea-4839-868d-0e7d199bb779"
    }
    ```
  - **`404 Not Found`** (Node ID is not registered):
    ```json
    {
      "success": false,
      "error": "Node not found. Please register first.",
      "traceId": "tr-ecb92a..."
    }
    ```

---

## 3. Systems & Networking Deep Dive

### 3.1 Networking: The Lifecycle of a Registration Request
When the Node Agent issues a `POST /api/v1/nodes/register` request to our local server `http://localhost:3000`, the packet traverses the OSI layers:

1. **OSI Layer 7 (Application - HTTP)**: The agent builds an HTTP POST payload containing registration JSON, setting headers like `Content-Length` and `Content-Type`.
2. **OSI Layer 4 (Transport - TCP)**: Because HTTP is a connection-oriented protocol, a reliable TCP session must be established between the agent socket and the gateway listening socket.
   - **TCP 3-Way Handshake**:
     1. Agent sends a **`SYN`** packet to port 3000 (Synchronize sequence number).
     2. Gateway responds with a **`SYN-ACK`** packet (Acknowledge sequence + Synchronize gateway sequence).
     3. Agent returns an **`ACK`** packet. The connection is now in the `ESTABLISHED` state.
3. **OSI Layer 3 (Network - IP)**: Standard IP routing handles packet transmission. Since we target `localhost` (`127.0.0.1`), the kernel routes the packets directly through the loopback virtual interface (`lo`), completely bypassing the physical network card (NIC) hardware.
4. **OSI Layer 2 & 1 (Data Link & Physical)**: For remote hosts, IP packets are encapsulated into Ethernet frames with MAC addresses and pushed as electrical, optical, or radio signals across physical mediums.

---

### 3.2 Database: Relational Indexing and Aggregation
We configured a composite index:
```prisma
@@index([nodeId, createdAt(sort: Desc)])
```
- **Why this structure is optimal**:
  Observability read queries are highly window-bound (e.g. "Select the last 100 metrics for Node X"). In SQL terms:
  ```sql
  SELECT * FROM "metrics" 
  WHERE "nodeId" = '6a63495d...' 
  ORDER BY "createdAt" DESC 
  LIMIT 100;
  ```
  A database with a single index on `nodeId` has to find the matching rows (index scan), fetch them, and then sort all matched rows in memory by `createdAt`. A single index on `createdAt` has to traverse the date tree and throw out records that don't match the `nodeId`.
  By creating a **Composite Index on `(nodeId, createdAt DESC)`**, PostgreSQL creates a B-Tree sorted first by the UUID, and for each UUID, pre-sorted by the date descending. The query planner performs an **Index-Range Scan**, jumping directly to the node's metrics and reading the first 100 leaf nodes. No in-memory sorting is executed.

---

### 3.3 Systems: Node.js Single-Threaded Event Loop
Node.js is single-threaded; it executes JavaScript in a single thread running the **Event Loop**. 

#### The Event Loop Phases
1. **Poll**: Retrieves new I/O events (incoming network connections, TCP socket data).
2. **Check**: Executes callbacks registered via `setImmediate()`.
3. **Close Callbacks**: Handles close events (e.g. `socket.on('close')`).
4. **Timers**: Executes callbacks scheduled by `setTimeout()` and `setInterval()`.
5. **Pending Callbacks**: Executes I/O callbacks deferred from the previous iteration.

#### The libuv Thread Pool
For operations that cannot be executed asynchronously by the OS kernel (like local file system writes `fs.readFile` or cryptography `bcrypt.hash`), Node hands the work off to the **libuv thread pool** (default size: 4 threads). Once complete, the thread pool pushes a callback to the Event Loop queue.

#### What happens if we block the CPU?
If you run a heavy synchronous computation (like calculating prime numbers or running synchronous password hashing `bcrypt.hashSync()`) inside a Fastify route handler:
- The single JavaScript execution thread is hijacked.
- The Event Loop stops spinning and cannot process the **Poll** phase.
- New incoming WebSocket handshakes, TCP connections, or packet reads sit unhandled in the operating system's kernel TCP backlog queue (`backlog`).
- Once this queue fills up, client connections are refused, leading to severe latency spikes and system-wide timeouts.

---

## 4. Debugging Log & Commands Run

### 4.1 Resolving fastify-type-provider-zod Schema Validation Failures
* **Symptoms**: Fastify crashed on boot with: `schema is invalid: data/required must be array`.
* **Investigation**:
  - We inspected our route configurations and found that we passed a raw Zod object (`registerNodeSchema`) directly to Fastify's schema body.
  - Standard Fastify expects JSON Schema, compiled by Ajv.
  - We installed `fastify-type-provider-zod` v7.0.0, but it threw `Cannot read properties of undefined (reading 'run')` inside Zod core parsing files.
* **Troubleshooting Commands**:
  - We ran `npm ls zod` and discovered that the new `fastify-type-provider-zod` v7 expects **Zod v4**, whereas our package.json specified **Zod v3**.
  - We executed a downgrade of the type provider to a v4-compatible version:
    ```bash
    npm install fastify-type-provider-zod@2.0.0 --legacy-peer-deps
    ```
  - This aligned all peer dependencies, restoring clean validation compile sweeps.

### 4.2 Releasing Lingering Ports (`EADDRINUSE`)
* **Symptoms**: Server failed to boot with `listen EADDRINUSE: address already in use 0.0.0.0:3000`.
* **Troubleshooting Commands**:
  - Identified which process was holding port 3000:
    ```bash
    lsof -i :3000
    ```
  - Terminated the lingering background `ts-node-dev` process:
    ```bash
    kill -9 $(lsof -t -i:3000)
    ```

---

## 5. Mock Interview: Key Questions

1. **Question**: *"If Node.js is single-threaded, how is it capable of handling thousands of concurrent WebSocket connections on our gateway?"*
   - **Answer**: Node.js delegates I/O operations (like network socket listening and writing) directly to the operating system kernel via system calls (such as `epoll` on Linux, `kqueue` on macOS). The kernel monitors these sockets and notifies Node.js when data is ready to be read, meaning Node.js does not block its thread waiting for packets. The single thread is only used to execute JavaScript callbacks when events occur.

2. **Question**: *"Why did you design your agent registration to be idempotent?"*
   - **Answer**: In real-world environments, network connections are unstable. If an agent experiences a socket disconnect, it will attempt to reconnect and re-register. If registration were not idempotent, every reconnect would insert a new duplicate Node record in PostgreSQL, fragmenting our historical metrics. Check-then-insert logic using hostname and IP matches ensures the agent reclaims its existing lease.
