# Contributing to Sentinel

Thank you for your interest in contributing to Sentinel! As an infrastructure observability project, maintaining codebase quality, validation robustness, and type-safety is our highest priority.

## Code of Conduct

By participating, you agree to respect project collaborators and maintain professional, constructive communications.

## Development Workflow

1. **Fork & Clone**: Clone the repository locally.
2. **Install Dependencies**: Run `npm install` in the root directory.
3. **Environment Setup**: Copy `.env.example` to `.env` and fill in:
   * `DATABASE_URL` (PostgreSQL)
   * `REDIS_URL`
   * `JWT_SECRET`
4. **Prisma Client**: Generate database clients using:
   ```bash
   npm run prisma:generate
   ```

## Development Commands

* **Run REST Gateway**: `npm run dev:rest` (starts on port 3000)
* **Run WS Gateway**: `npm run dev:ws` (starts on port 3001)
* **Run Storage Worker**: `npm run dev:worker`
* **Run Edge Agent Daemon**: `npm run dev:agent`
* **Run Ingestion Benchmarks**: `ts-node -r tsconfig-paths/register benchmarks/telemetry-rps.ts`
* **Run Diagnostics Runner**: `npm run test:diagnostics`

## Pull Request Guidelines

Before submitting a Pull Request, ensure that:
* **Types Check**: The monorepo compiles without errors (`npm run build`).
* **Idempotency Checked**: Bulk metric inserts map payload UUIDs cleanly to avoid duplication.
* **Test Coverage Verified**: Tests pass and meet the project standard of `>80%` coverage.
* **Documentation**: Relevant changes are added to the Architecture Decision Records (`docs/adr/`) and software design document.
