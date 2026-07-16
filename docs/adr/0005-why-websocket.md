# ADR 0005: WebSockets for Real-Time Duplex Communication

- **Status**: Accepted
- **Date**: 2026-07-16
- **Authors**: Antigravity & Pranav Kalkur

---

## 1. Context and Problem Statement
Our platform requires real-time data flow on two pathways:
1. **Agent to Server**: Node Agents must ship metrics every 2 seconds.
2. **Server to Dashboard**: The central dashboard must show live-updating graphs and alerts instantly.

Using standard REST HTTP/1.1 connections introduces heavy overhead because a new TCP connection is opened, TLS is negotiated, and headers are sent for every single 2-second metric push.

---

## 2. Decision Drivers
- **Latency**: Under 100ms delivery from agent to dashboard.
- **Overhead**: Minimize network bandwidth. HTTP headers (often 500B to 1KB) should not dwarf the actual 100B telemetry payload.
- **Bidirectional Control**: The server must be able to send diagnostic requests (like triggering a port scan) back to the agent dynamically over the same connection.

---

## 3. Alternatives Considered

### Alternative A: Short/Long HTTP Polling
* **Pros**: Simple, works through all firewalls without connection lease issues.
* **Cons**: Massive overhead. Floods the server with connection handshakes. High latency.

### Alternative B: Server-Sent Events (SSE)
* **Pros**: Built on standard HTTP, native reconnection handling, lightweight.
* **Cons**: Unidirectional (server-to-client only). The client cannot send data back over the same stream; it requires making separate HTTP POST requests, which breaks our duplex channel model.

### Alternative C: WebSockets (WS/WSS)
* **Pros**: Full-duplex bidirectional communication over a single long-lived TCP connection. Once the HTTP handshakes upgrades (HTTP 101), data frames are sent with minimal framing overhead (only 2 to 10 bytes).
* **Cons**: Requires active connection state management (Pings/Pongs, heartbeats). Challenging to load balance without sticky sessions or message pub/sub buses.

---

## 4. Decision
We chose **Alternative C (WebSockets)**. 

WebSockets provide the low-overhead, full-duplex communication needed for streaming metrics from the agent to the gateway, and for streaming active diagnostic commands and metrics back to client browsers.

---

## 5. Consequences
- **Positive**:
  - Eliminates TCP/TLS handshake overhead for periodic metrics.
  - Sub-millisecond connection response.
  - Enables bidirectional control channels.
- **Negative**:
  - We must implement heartbeats (Pings/Pongs) to prune dead or half-open connections.
  - Load balancers (Nginx) must be configured to support protocol upgrades.
