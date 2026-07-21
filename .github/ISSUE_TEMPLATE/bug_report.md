---
name: Bug Report
about: Create a report to help us improve Sentinel.
title: "[BUG] "
labels: bug, triage
assignees: ''

---

**Describe the Bug**
A clear and concise description of the bug.

**Component Affected**
- [ ] Edge Agent
- [ ] REST Gateway
- [ ] WebSocket Gateway
- [ ] Redis Stream Ingestion
- [ ] Storage Worker
- [ ] PostgreSQL Database
- [ ] Diagnostics Probe Engine
- [ ] Dashboard UI

**Steps to Reproduce**
1. Start service using `docker-compose up`...
2. Run command `...`
3. Check `/metrics` endpoint or logs...
4. See error.

**Expected Behavior**
A clear and concise description of what you expected to happen.

**Observed Metrics / Logs**
Pino log files or metric outputs displaying the failure state (include Trace IDs if available):
```json
// Paste logs here
```

**Environment Details:**
- OS: (e.g. Linux Ubuntu 22.04)
- Node Version: (e.g. v18.16.0)
- Redis Version: (e.g. v7.0)
- Postgres Version: (e.g. v15)
