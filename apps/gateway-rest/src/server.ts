import { buildApp } from './app';
import { env } from '@sentinel/config';

const start = async () => {
  const app = buildApp();

  try {
    await app.listen({
      port: env.PORT,
      host: env.HOST,
    });
    
    app.log.info(`🚀 Sentinel REST Gateway listening at http://${env.HOST}:${env.PORT} in ${env.NODE_ENV} mode`);
  } catch (err) {
    app.log.error(err, 'Failed to start REST Gateway server');
    process.exit(1);
  }
};

// Start the server execution process
start();
