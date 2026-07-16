import { FastifyReply, FastifyRequest } from 'fastify';
import { randomUUID } from 'crypto';

/**
 * Hook to inject and propagate Trace IDs for distributed tracing.
 * It checks the incoming headers for 'x-trace-id', generates one if missing,
 * attaches it to the request context, and sets it on the response header.
 */
export const traceHook = async (request: FastifyRequest, reply: FastifyReply) => {
  // Check if client or upstream load balancer provided a trace ID
  const traceId = (request.headers['x-trace-id'] as string) || `tr-${randomUUID()}`;

  // Attach traceId to the request context so it is accessible in handlers
  request.headers['x-trace-id'] = traceId;
  
  // Custom property on request to access trace ID easily in TS
  (request as any).traceId = traceId;

  // Set the header in the response so the client has the trace context for debugging
  reply.header('X-Trace-ID', traceId);
};
