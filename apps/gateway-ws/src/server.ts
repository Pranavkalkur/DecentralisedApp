import { buildWsApp } from './app';
import { logger } from '@sentinel/logger';

const PORT = parseInt(process.env.WS_PORT || '3001', 10);
const HOST = '0.0.0.0';

const app = buildWsApp();

const start = async () => {
  try {
    await app.listen({ port: PORT, host: HOST });
    logger.info(`🚀 WebSocket Gateway listening on ws://${HOST}:${PORT}`);
  } catch (err: any) {
    logger.error(err);
    process.exit(1);
  }
};

const shutdown = async (signal: string) => {
  logger.info(`🛑 WebSocket Gateway: Received ${signal}. Shutting down...`);
  try {
    await app.close();
    logger.info('👋 WebSocket Gateway shutdown complete.');
    process.exit(0);
  } catch (err: any) {
    logger.error(err);
    process.exit(1);
  }
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

start();
