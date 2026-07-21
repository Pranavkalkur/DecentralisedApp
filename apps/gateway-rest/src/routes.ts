import { FastifyInstance } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { registerNodeSchema, ingestTelemetrySchema } from '@sentinel/validation';
import { telemetryService, redis } from '@sentinel/telemetry';
import {
  resolveDns,
  tcpPing,
  icmpPing,
  scanPorts,
  checkUrl,
  inspectTlsCert,
  runTraceroute,
} from '../../agent/src/diagnostics';
import jwt from 'jsonwebtoken';
import { env } from '@sentinel/config';

// Local Event Loop Lag tracking (Self-observability)
let eventLoopLag = 0;
let lastTime = Date.now();
setInterval(() => {
  const now = Date.now();
  eventLoopLag = Math.max(0, now - lastTime - 1000); // 1000ms expected tick delta
  lastTime = now;
}, 1000).unref();

export const restRoutes = async (server: FastifyInstance) => {
  const typedServer = server.withTypeProvider<ZodTypeProvider>();

  // GET /api/v1/nodes/token (Generates transient JWT for dashboard socket handshake)
  typedServer.get('/token', async (request, reply) => {
    try {
      const token = jwt.sign(
        { id: 'usr-dashboard-123', email: 'dashboard@sentinel.live', role: 'admin' },
        env.JWT_SECRET,
        { expiresIn: '1h' }
      );
      return reply.status(200).send({ success: true, token });
    } catch (error: any) {
      request.log.error(error, 'Gateway HTTP: Failed to generate dashboard token');
      return reply.status(500).send({ success: false, error: 'Failed to generate token' });
    }
  });

  // POST /api/v1/nodes/register
  typedServer.post(
    '/register',
    {
      schema: {
        body: registerNodeSchema,
      },
    },
    async (request, reply) => {
      const traceId = (request as any).traceId;
      const { hostname, ipAddress, osType } = request.body;

      request.log.info({ traceId, hostname }, 'Gateway HTTP: register node');

      try {
        const node = await telemetryService.registerNode(
          { hostname, ipAddress, osType },
          traceId
        );

        return reply.status(200).send({
          success: true,
          nodeId: node.id,
          message: 'Node registered successfully',
        });
      } catch (error: any) {
        request.log.error({ traceId, error }, 'Gateway HTTP: Failed to register node');
        return reply.status(500).send({
          success: false,
          error: 'Internal Server Error',
        });
      }
    }
  );

  // POST /api/v1/telemetry
  typedServer.post(
    '/telemetry',
    {
      schema: {
        body: ingestTelemetrySchema,
      },
    },
    async (request, reply) => {
      const traceId = (request as any).traceId;
      const {
        nodeId,
        cpuUtilization,
        memoryUtilization,
        networkInBytes,
        networkOutBytes,
        latencyMs,
        packetLossPct,
      } = request.body;

      request.log.info({ traceId, nodeId }, 'Gateway HTTP: ingest telemetry');

      try {
        const { entryId } = await telemetryService.ingestTelemetry(
          {
            nodeId,
            cpuUtilization,
            memoryUtilization,
            networkInBytes,
            networkOutBytes,
            latencyMs,
            packetLossPct,
          },
          traceId
        );

        return reply.status(201).send({
          success: true,
          entryId,
          traceId,
        });
      } catch (error: any) {
        request.log.error({ traceId, error }, 'Gateway HTTP: Telemetry ingestion error');

        if (error.message.includes('Node not found')) {
          return reply.status(404).send({
            success: false,
            error: error.message,
          });
        }

        return reply.status(500).send({
          success: false,
          error: 'Internal Server Error',
        });
      }
    }
  );

  // GET /api/v1/nodes/metrics (Observability stats endpoint)
  typedServer.get('/metrics', async (request, reply) => {
    try {
      // 1. Measure Redis roundtrip Ping latency
      const pingStart = Date.now();
      await redis.ping();
      const redisLatency = Date.now() - pingStart;

      // 2. Query Stream length
      const queueLength = await redis.xlen('telemetry_stream').catch(() => 0);

      // 3. Compute Consumer Group Processing Lag
      let workerLagMs = 0;
      try {
        const streamInfo: any = await redis.xinfo('STREAM', 'telemetry_stream');
        let lastGeneratedId = '';
        for (let i = 0; i < streamInfo.length; i += 2) {
          if (streamInfo[i] === 'last-generated-id') {
            lastGeneratedId = streamInfo[i + 1];
            break;
          }
        }

        const groupsInfo: any = await redis.xinfo('GROUPS', 'telemetry_stream');
        let lastDeliveredId = '';
        for (const group of groupsInfo) {
          let name = '';
          let lastDelivered = '';
          if (Array.isArray(group)) {
            for (let i = 0; i < group.length; i += 2) {
              if (group[i] === 'name') name = group[i + 1];
              if (group[i] === 'last-delivered-id') lastDelivered = group[i + 1];
            }
          } else if (group && typeof group === 'object') {
            name = group.name;
            lastDelivered = group.lastDeliveredId || group['last-delivered-id'];
          }

          if (name === 'telemetry_storage_group') {
            lastDeliveredId = lastDelivered;
            break;
          }
        }

        if (lastGeneratedId && lastDeliveredId) {
          const genTime = parseInt(lastGeneratedId.split('-')[0], 10);
          const delTime = parseInt(lastDeliveredId.split('-')[0], 10);
          workerLagMs = Math.max(0, genTime - delTime);
        }
      } catch (err) {
        // Stream or consumer group not initialized yet
      }

      // 4. Fetch counters from Redis
      const [
        connectedDashboardsStr,
        connectedAgentsStr,
        backpressureDropsStr,
        totalPublishTimeStr,
        totalPublishCountStr,
        totalProcessingTimeStr,
        totalProcessingCountStr,
      ] = await redis.mget(
        'metrics:connected_dashboards',
        'metrics:connected_agents',
        'metrics:backpressure_drops',
        'metrics:total_publish_time',
        'metrics:total_publish_count',
        'metrics:total_processing_time',
        'metrics:total_processing_count'
      );

      const connectedDashboards = parseInt(connectedDashboardsStr || '0', 10);
      const connectedAgents = parseInt(connectedAgentsStr || '0', 10);
      const backpressureDrops = parseInt(backpressureDropsStr || '0', 10);

      const totalPublishTime = parseInt(totalPublishTimeStr || '0', 10);
      const totalPublishCount = parseInt(totalPublishCountStr || '0', 10);
      const avgPublishTimeMs = totalPublishCount > 0 ? (totalPublishTime / totalPublishCount) : 0;

      const totalProcessingTime = parseInt(totalProcessingTimeStr || '0', 10);
      const totalProcessingCount = parseInt(totalProcessingCountStr || '0', 10);
      const avgProcessingTimeMs = totalProcessingCount > 0 ? (totalProcessingTime / totalProcessingCount) : 0;

      return reply.status(200).send({
        success: true,
        metrics: {
          queueLength,
          workerLagMs,
          redisLatencyMs: redisLatency,
          connectedDashboards,
          connectedAgents,
          backpressureDrops,
          avgPublishTimeMs: parseFloat(avgPublishTimeMs.toFixed(3)),
          avgProcessingTimeMs: parseFloat(avgProcessingTimeMs.toFixed(3)),
          eventLoopLagMs: eventLoopLag,
        },
      });
    } catch (error: any) {
      request.log.error(error, 'Gateway HTTP: Failed to retrieve systems metrics');
      return reply.status(500).send({
        success: false,
        error: 'Failed to retrieve metrics',
      });
    }
  });

  // GET /api/v1/nodes (Retrieves all registered nodes for topology)
  typedServer.get('/', async (request, reply) => {
    try {
      const nodes = await telemetryService.getAllNodes();
      return reply.status(200).send({ success: true, nodes });
    } catch (error: any) {
      request.log.error(error, 'Gateway HTTP: Failed to retrieve nodes');
      return reply.status(500).send({ success: false, error: 'Failed to retrieve nodes' });
    }
  });

  // GET /api/v1/nodes/:nodeId/metrics (Retrieves history for graphs/replay)
  typedServer.get('/:nodeId/metrics', async (request, reply) => {
    try {
      const { nodeId } = request.params as { nodeId: string };
      const metrics = await telemetryService.getNodeMetrics(nodeId);
      return reply.status(200).send({ success: true, metrics });
    } catch (error: any) {
      request.log.error(error, 'Gateway HTTP: Failed to retrieve historical metrics');
      return reply.status(500).send({ success: false, error: 'Failed to retrieve metrics' });
    }
  });

  // GET /api/v1/nodes/:nodeId/alerts (Retrieves alert history)
  typedServer.get('/:nodeId/alerts', async (request, reply) => {
    try {
      const { nodeId } = request.params as { nodeId: string };
      const alerts = await telemetryService.getNodeAlerts(nodeId);
      return reply.status(200).send({ success: true, alerts });
    } catch (error: any) {
      request.log.error(error, 'Gateway HTTP: Failed to retrieve alert history');
      return reply.status(500).send({ success: false, error: 'Failed to retrieve alerts' });
    }
  });

  // POST /api/v1/nodes/diagnose (Executes ad-hoc network diagnostics)
  typedServer.post('/diagnose', async (request, reply) => {
    const { type, target, port } = request.body as {
      type: 'ping' | 'dns' | 'port' | 'http' | 'tls' | 'trace';
      target: string;
      port?: number;
    };

    if (!type || !target) {
      return reply.status(400).send({ success: false, error: 'Missing type or target' });
    }

    try {
      let results: any;
      if (type === 'dns') {
        results = await resolveDns(target);
      } else if (type === 'ping') {
        results = await icmpPing(target);
        if (results.error) {
          results = await tcpPing(target, port || 80);
        }
      } else if (type === 'port') {
        const ports = port ? [port] : [22, 80, 443, 3000, 5432, 6379];
        results = await scanPorts(target, ports);
      } else if (type === 'http') {
        const url = target.startsWith('http') ? target : `http://${target}`;
        results = await checkUrl(url);
      } else if (type === 'tls') {
        results = await inspectTlsCert(target, port || 443);
      } else if (type === 'trace') {
        results = await runTraceroute(target);
      } else {
        return reply.status(400).send({ success: false, error: `Invalid check type: ${type}` });
      }

      return reply.status(200).send({ success: true, results });
    } catch (error: any) {
      request.log.error(error, 'Gateway HTTP: Diagnostics run failed');
      return reply.status(500).send({ success: false, error: error.message || 'Diagnostics execution failed' });
    }
  });
};
