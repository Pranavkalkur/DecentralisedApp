import { redis, prisma, StorageConsumer, RedisEventPublisher } from '@sentinel/telemetry';
import { logger } from '@sentinel/logger';

async function main() {
  logger.info('🚀 Starting Sentinel Telemetry Storage Worker...');

  const eventPublisher = new RedisEventPublisher(redis);
  const consumer = new StorageConsumer(redis, eventPublisher);

  // Start the polling loop
  await consumer.start();

  const shutdown = async (signal: string) => {
    logger.info(`🛑 Received ${signal}. Beginning graceful shutdown sequence...`);
    
    // Stop consumer polling
    await consumer.stop();

    // Close resource connections
    try {
      logger.info('🔌 Disconnecting from Redis...');
      await redis.quit();
      logger.info('🔌 Disconnecting from PostgreSQL...');
      await prisma.$disconnect();
    } catch (err: any) {
      logger.error({ err: err.message }, 'Error occurred during resource cleanup');
    }

    logger.info('👋 Sentinel Telemetry Storage Worker shutdown complete.');
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.fatal({ err: err.message }, 'Failed to start Storage Worker process');
  process.exit(1);
});
