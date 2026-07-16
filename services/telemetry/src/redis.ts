import Redis from 'ioredis';
import { env } from '@sentinel/config';
import { logger } from '@sentinel/logger';

// Prevent multiple Redis Client instances in development hot reloading
const globalForRedis = globalThis as unknown as {
  redis: Redis | undefined;
};

export const redis =
  globalForRedis.redis ??
  new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null, // Required configuration for stream blocking reads and worker consumers
    retryStrategy(times) {
      // Exponential backoff strategy with a 2-second ceiling
      const delay = Math.min(times * 50, 2000);
      return delay;
    },
  });

redis.on('connect', () => {
  logger.info('🔌 Connected to Redis caching & event stream server');
});

redis.on('error', (err) => {
  logger.error({ err }, '❌ Redis Client experienced a connection error');
});

if (env.NODE_ENV !== 'production') {
  globalForRedis.redis = redis;
}
