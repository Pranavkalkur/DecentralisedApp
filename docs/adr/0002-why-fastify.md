# ADR 0002: Choosing Fastify as the Core Web Framework

- **Status**: Accepted
- **Date**: 2026-07-16
- **Authors**: Antigravity & Pranav Kalkur

---

## 1. Context and Problem Statement
Node.js web frameworks handle all inbound HTTP requests and WebSocket handshakes. The routing, middleware overhead, and JSON serialization speeds directly affect the latency profiles of our REST and WebSocket Gateways.

---

## 2. Decision Drivers
- **Throughput**: Telemetry systems must handle thousands of concurrent requests per second (RPS) with minimal CPU and memory footprints.
- **Input Validation**: Telemetry packets must be schema-validated before processing to prevent SQL injection or database pollution.
- **Ergonomics**: Native support for modern TypeScript, async/await error catching, and structured logging out of the box.

---

## 3. Alternatives Considered

### Alternative A: Express
* **Pros**: Largest ecosystem, most popular, massive tutorial backing.
* **Cons**: Synchronous route-matching overhead. Lacks native async route error handling (causes unhandled promise rejections unless wrapped in try-catch). Slow JSON serialization (uses standard `JSON.stringify`, which traverses objects dynamically).

### Alternative B: Fastify
* **Pros**: Extremely low overhead. Built-in schema compilation (`fast-json-stringify` pre-compiles validation schemas, achieving up to 2x the speed of `JSON.stringify`). Excellent plugin architecture. Native TypeScript support.
* **Cons**: Smaller ecosystem than Express, though highly active and mature.

### Alternative C: NestJS
* **Pros**: Highly structured, corporate-standard architecture, clean dependency injection.
* **Cons**: Significant boilerplate and overhead for micro-gateway applications.

---

## 4. Decision
We chose **Alternative B (Fastify)**. 

Fastify's focus on bare-metal HTTP/WS routing performance, schema compilation, and clean async hooks aligns perfectly with the requirements of a high-throughput telemetry gateway.

---

## 5. Consequences
- **Positive**:
  - Request serialization overhead is near-zero.
  - Native schema compilation integrates directly with Zod.
  - Clean async/await hook registrations prevent memory leaks.
- **Negative**:
  - Requires learning Fastify's plugin and encapsulation patterns (which differ slightly from Express's global middleware pipeline).
