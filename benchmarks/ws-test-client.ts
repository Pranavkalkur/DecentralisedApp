import WebSocket from 'ws';
import jwt from 'jsonwebtoken';
import { env } from '@sentinel/config';

// Sign a test token that expires in 1 hour
const testToken = jwt.sign(
  { id: 'usr-mock-123', email: 'admin@sentinel.live', role: 'admin' },
  env.JWT_SECRET,
  { expiresIn: '1h' }
);

const WS_URL = `ws://localhost:3001/ws/dashboard?token=${testToken}`;
const NODE_ID = '04bd7b42-e2ae-4824-946c-5e0266f9f4f1';

console.log(`🔌 Initializing connection to WebSocket Gateway at ${WS_URL}...`);
const ws = new WebSocket(WS_URL);

ws.on('open', () => {
  console.log('✅ Connection established with WebSocket Gateway!');
  
  // Construct subscription message
  const subscribeMsg = JSON.stringify({
    action: 'subscribe',
    nodeId: NODE_ID,
  });

  console.log(`📡 Sending subscription command for Node ID: ${NODE_ID}`);
  ws.send(subscribeMsg);
});

ws.on('message', (data: any) => {
  try {
    const payload = JSON.parse(data.toString());
    console.log('\n🔥 [Real-Time Update Frame Received] 🔥');
    console.log(JSON.stringify(payload, null, 2));
  } catch (err: any) {
    console.error('❌ Failed to parse incoming frame:', err.message);
  }
});

ws.on('close', () => {
  console.log('❌ WebSocket connection closed by remote gateway');
});

ws.on('error', (err: any) => {
  console.error('❌ WebSocket encountered error:', err.message);
});
