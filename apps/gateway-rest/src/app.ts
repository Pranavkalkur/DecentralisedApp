import fastify, { FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { traceHook } from '@sentinel/tracing';
import { env } from '@sentinel/config';
import { restRoutes } from './routes';
import fs from 'fs';
import path from 'path';

export const buildApp = (): FastifyInstance => {
  const server = fastify({
    logger: {
      transport:
        env.NODE_ENV === 'development'
          ? {
              target: 'pino-pretty',
              options: {
                translateTime: 'HH:MM:ss Z',
                ignore: 'pid,hostname',
              },
            }
          : undefined,
    },
  });

  // 1. Register Zod compilers
  server.setValidatorCompiler(validatorCompiler);
  server.setSerializerCompiler(serializerCompiler);

  // 2. Register tracing hooks
  server.addHook('onRequest', traceHook);

  server.addHook('onResponse', async (request, reply) => {
    const traceId = (request as any).traceId;
    request.log.info({
      traceId,
      service: 'gateway-rest',
      route: request.routerPath || request.url,
      latency: Math.round(reply.getResponseTime() * 100) / 100,
      status: reply.statusCode,
      method: request.method,
    }, 'HTTP Request Completed');
  });

  // 3. Register custom validation error handler
  server.setErrorHandler((error, request, reply) => {
    const traceId = (request as any).traceId;
    
    request.log.error(
      { traceId, errorMessage: error.message, stack: error.stack },
      'Exception intercepted by Gateway global error handler'
    );

    if (error.validation) {
      return reply.status(400).send({
        success: false,
        error: 'Validation Failed',
        details: error.validation.map((err) => ({
          field: err.instancePath.replace(/^\//, '') || 'body',
          message: err.message,
        })),
        traceId,
      });
    }

    return reply.status(error.statusCode || 500).send({
      success: false,
      error: error.message || 'Internal Server Error',
      traceId,
    });
  });

  // 4. Register REST API routes prefixed for versioning
  server.register(restRoutes, { prefix: '/api/v1/nodes' });

  // Serve real-time telemetry dashboard (Milestone 5 UI)
  server.get('/', async (request, reply) => {
    const htmlPath = path.resolve(__dirname, '../public/index.html');
    reply.type('text/html');
    return fs.readFileSync(htmlPath, 'utf8');
  });

  // Standard healthcheck
  server.get('/health', async () => {
    return { status: 'healthy', timestamp: new Date() };
  });

  return server;
};
