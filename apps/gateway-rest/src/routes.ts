import { FastifyInstance } from 'fastify';
import { ZodTypeProvider } from 'fastify-type-provider-zod';
import { registerNodeSchema, ingestTelemetrySchema } from '@sentinel/validation';
import { telemetryService } from '@sentinel/telemetry';

export const restRoutes = async (server: FastifyInstance) => {
  const typedServer = server.withTypeProvider<ZodTypeProvider>();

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
        const metric = await telemetryService.ingestTelemetry(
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
          metricId: metric.id,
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
};
