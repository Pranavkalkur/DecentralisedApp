import fastify, { FastifyInstance } from 'fastify';
import fastifyWebSocket from '@fastify/websocket';
import Redis from 'ioredis';
import { env } from '@sentinel/config';
import { logger } from '@sentinel/logger';
import { ingestTelemetrySchema } from '@sentinel/validation';
import { telemetryProducer, redis } from '@sentinel/telemetry';
import { connectionManager } from './connection.manager';
import jwt from 'jsonwebtoken';

export const buildWsApp = (): FastifyInstance => {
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

  // 1. Register Fastify WebSocket Plugin
  server.register(fastifyWebSocket, {
    options: {
      maxPayload: 1024 * 1024, // Reject payloads larger than 1 MB
    },
  });

  // 2. Establish dedicated Redis Pub/Sub subscriber client
  const redisSubscriber = new Redis(env.REDIS_URL);
  
  redisSubscriber.on('connect', () => {
    logger.info('🔌 WS Gateway: Connected to Redis Pub/Sub Broker');
  });

  redisSubscriber.subscribe('telemetry_pubsub', (err) => {
    if (err) {
      logger.error({ err: err.message }, '❌ WS Gateway: Failed to subscribe to telemetry_pubsub');
    } else {
      logger.info('📡 WS Gateway: Subscribed to Pub/Sub channel [telemetry_pubsub]');
    }
  });

  redisSubscriber.on('message', (channel, message) => {
    if (channel === 'telemetry_pubsub') {
      try {
        const metric = JSON.parse(message);
        // Forward metric event to all dashboard clients watching this specific node
        connectionManager.broadcast(metric.nodeId, metric);
      } catch (err: any) {
        logger.warn({ error: err.message }, 'WS Gateway: Failed to parse pub/sub message payload');
      }
    }
  });

  // 3. Register WebSocket Routes
  server.register(async (fastifyInstance) => {
    // Channel A: Agent Telemetry Ingestion (Full-Duplex metric streaming)
    fastifyInstance.get('/ws/agent', { websocket: true }, (connection, req) => {
      logger.info('📡 WS Gateway: Monitored Agent connected via WebSocket');
      const ws = (connection as any).socket || connection;
      let isAlive = true;

      // Track connection metric
      redis.incr('metrics:connected_agents').catch(() => {});

      // Handle ping/pong heartbeats
      ws.on('pong', () => {
        isAlive = true;
      });

      const pingInterval = setInterval(() => {
        if (!isAlive) {
          logger.warn('📡 WS Gateway: Agent heartbeat timed out. Terminating connection.');
          ws.terminate();
          return;
        }
        isAlive = false;
        ws.ping();
      }, 30000);

      ws.on('message', async (message: any) => {
        const traceId = `tr-ws-${Math.random().toString(36).substr(2, 9)}`;
        try {
          const payload = JSON.parse(message.toString());
          // Validate incoming schema
          const validated = ingestTelemetrySchema.parse(payload);

          // Push to Redis Streams Write Buffer
          await telemetryProducer.publish({
            eventType: 'telemetry.ingested',
            version: 'v1',
            traceId,
            timestamp: Date.now(),
            nodeId: validated.nodeId,
            payload: validated,
          });

          // Send confirmation back to agent
          ws.send(JSON.stringify({ success: true, traceId, message: 'Telemetry buffered' }));
        } catch (err: any) {
          logger.warn({ error: err.message, traceId }, 'WS Gateway: Invalid agent payload received');
          ws.send(JSON.stringify({ success: false, error: err.message || 'Validation Failed', traceId }));
        }
      });

      ws.on('close', () => {
        logger.info('📡 WS Gateway: Agent WebSocket connection closed');
        redis.decr('metrics:connected_agents').catch(() => {});
        clearInterval(pingInterval);
      });
    });

    // Channel B: Dashboard Subscription & Live Telemetry Stream
    fastifyInstance.get('/ws/dashboard', { websocket: true }, (connection, req) => {
      const ws = (connection as any).socket || connection;
      let isAlive = true;

      // Extract JWT from query parameters: ws://localhost:3001/ws/dashboard?token=<jwt>
      const url = new URL(req.url || '', 'http://localhost');
      const token = url.searchParams.get('token');

      if (!token) {
        logger.warn('💻 WS Gateway: Rejected dashboard socket (Missing authentication token)');
        ws.send(JSON.stringify({ error: 'Unauthorized: Missing token' }));
        ws.terminate();
        return;
      }

      try {
        const decoded = jwt.verify(token, env.JWT_SECRET);
        logger.info({ user: (decoded as any).email || (decoded as any).id }, '💻 WS Gateway: Dashboard client authenticated');
      } catch (err: any) {
        logger.warn({ error: err.message }, '💻 WS Gateway: Rejected dashboard socket (Invalid token)');
        ws.send(JSON.stringify({ error: 'Unauthorized: Invalid token' }));
        ws.terminate();
        return;
      }

      logger.info('💻 WS Gateway: Dashboard client connection active');
      redis.incr('metrics:connected_dashboards').catch(() => {});

      // Register heartbeat listeners
      ws.on('pong', () => {
        isAlive = true;
      });

      const pingInterval = setInterval(() => {
        if (!isAlive) {
          logger.warn('💻 WS Gateway: Dashboard heartbeat timed out. Terminating connection.');
          ws.terminate();
          return;
        }
        isAlive = false;
        ws.ping();
      }, 30000);

      ws.on('message', (message: any) => {
        try {
          const frame = JSON.parse(message.toString());
          const { action, nodeId } = frame;

          if (!nodeId) {
            ws.send(JSON.stringify({ error: 'Missing nodeId field' }));
            return;
          }

          if (action === 'subscribe') {
            connectionManager.subscribe(nodeId, ws);
            ws.send(JSON.stringify({ status: 'subscribed', nodeId }));
          } else if (action === 'unsubscribe') {
            connectionManager.unsubscribe(nodeId, ws);
            ws.send(JSON.stringify({ status: 'unsubscribed', nodeId }));
          } else {
            ws.send(JSON.stringify({ error: `Unknown action: ${action}` }));
          }
        } catch (err: any) {
          ws.send(JSON.stringify({ error: 'Failed to parse command frame' }));
        }
      });

      ws.on('close', () => {
        logger.info('💻 WS Gateway: Dashboard WebSocket connection closed');
        redis.decr('metrics:connected_dashboards').catch(() => {});
        clearInterval(pingInterval);
        connectionManager.removeConnection(ws);
      });
    });
  });

  // Graceful shutdown helper
  server.addHook('onClose', async () => {
    logger.info('🔌 WS Gateway: Closing subscriber connections...');
    await redisSubscriber.quit();
  });

  return server;
};
