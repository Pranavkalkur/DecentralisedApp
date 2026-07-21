import WebSocket from 'ws';
import jwt from 'jsonwebtoken';
import { env } from '@sentinel/config';

const testToken = jwt.sign(
  { id: 'usr-stress-123', email: 'stress@sentinel.live' },
  env.JWT_SECRET,
  { expiresIn: '1h' }
);

const WS_URL = `ws://localhost:3001/ws/dashboard?token=${testToken}`;
const TOTAL_CONNECTIONS = 1000;
const CONCURRENCY = 50; // Batch connection size

async function connectAndDisconnect(): Promise<void> {
  return new Promise((resolve) => {
    const ws = new WebSocket(WS_URL);

    ws.on('open', () => {
      // Immediately close connection after handshake succeeds
      ws.close();
    });

    ws.on('close', () => {
      resolve();
    });

    ws.on('error', () => {
      resolve(); // Count failed handshakes to keep loop progressing
    });
  });
}

async function run() {
  console.log(`🚀 Starting WebSocket Churn Stress Test: ${TOTAL_CONNECTIONS} cycles...`);
  const start = Date.now();

  for (let i = 0; i < TOTAL_CONNECTIONS; i += CONCURRENCY) {
    const batch = [];
    for (let j = 0; j < CONCURRENCY && i + j < TOTAL_CONNECTIONS; j++) {
      batch.push(connectAndDisconnect());
    }
    await Promise.all(batch);
    if ((i + CONCURRENCY) % 200 === 0) {
      console.log(`   Processed ${i + CONCURRENCY} connections...`);
    }
  }

  const durationMs = Date.now() - start;
  console.log(`\n✅ Finished ${TOTAL_CONNECTIONS} WebSocket cycles in ${durationMs}ms`);
}

run().catch(console.error);
