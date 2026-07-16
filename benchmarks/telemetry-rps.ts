import http from 'http';

const GATEWAY_URL = 'http://localhost:3000';
const CONCURRENCY = 50;
const TOTAL_REQUESTS = 1000;

// Use our mock node ID seeded in database
const NODE_ID = '04bd7b42-e2ae-4824-946c-5e0266f9f4f1';

interface RequestMetrics {
  durationMs: number;
  success: boolean;
}

const sendTelemetryRequest = (nodeId: string): Promise<RequestMetrics> => {
  return new Promise((resolve) => {
    const start = process.hrtime();
    const payload = JSON.stringify({
      nodeId,
      cpuUtilization: 15.5,
      memoryUtilization: 60.2,
      networkInBytes: 10240,
      networkOutBytes: 20480,
      latencyMs: 14.2,
      packetLossPct: 0.0,
    });

    const parsedUrl = new URL(`${GATEWAY_URL}/api/v1/nodes/telemetry`);
    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || 80,
      path: parsedUrl.pathname,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
    };

    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        const diff = process.hrtime(start);
        const durationMs = diff[0] * 1000 + diff[1] / 1000000;
        resolve({
          durationMs,
          success: res.statusCode === 201,
        });
      });
    });

    req.on('error', () => {
      const diff = process.hrtime(start);
      const durationMs = diff[0] * 1000 + diff[1] / 1000000;
      resolve({
        durationMs,
        success: false,
      });
    });

    req.write(payload);
    req.end();
  });
};

async function runBenchmark() {
  console.log(`⚡ Starting load benchmark against REST Gateway (${GATEWAY_URL})...`);
  console.log(`   📈 Parameters: Total Requests = ${TOTAL_REQUESTS}, Concurrency Limit = ${CONCURRENCY}\n`);

  const results: RequestMetrics[] = [];
  const startTotal = process.hrtime();

  // Run in chunks to enforce concurrency limit
  for (let i = 0; i < TOTAL_REQUESTS; i += CONCURRENCY) {
    const chunkPromises = [];
    const currentChunkSize = Math.min(CONCURRENCY, TOTAL_REQUESTS - i);

    for (let j = 0; j < currentChunkSize; j++) {
      chunkPromises.push(sendTelemetryRequest(NODE_ID));
    }

    const chunkResults = await Promise.all(chunkPromises);
    results.push(...chunkResults);
  }

  const diffTotal = process.hrtime(startTotal);
  const totalDurationSeconds = diffTotal[0] + diffTotal[1] / 1000000000;

  // Calculate metrics
  const successfulRequests = results.filter((r) => r.success);
  const failedRequests = results.filter((r) => !r.success);
  const durations = results.map((r) => r.durationMs);

  const avgLatency = durations.reduce((sum, d) => sum + d, 0) / durations.length;
  const minLatency = Math.min(...durations);
  const maxLatency = Math.max(...durations);
  
  // Percentiles
  durations.sort((a, b) => a - b);
  const p95Index = Math.floor(durations.length * 0.95);
  const p99Index = Math.floor(durations.length * 0.99);
  const p95Latency = durations[p95Index];
  const p99Latency = durations[p99Index];

  const rps = TOTAL_REQUESTS / totalDurationSeconds;

  console.log('🏁 Benchmark execution complete!');
  console.log('==================================================');
  console.log(`👉 Total Duration:      ${totalDurationSeconds.toFixed(3)} s`);
  console.log(`👉 Successful Requests:  ${successfulRequests.length}`);
  console.log(`👉 Failed Requests:      ${failedRequests.length}`);
  console.log(`👉 Requests Per Second:  ${rps.toFixed(2)} RPS`);
  console.log('--------------------------------------------------');
  console.log(`👉 Min Latency:          ${minLatency.toFixed(2)} ms`);
  console.log(`👉 Avg Latency:          ${avgLatency.toFixed(2)} ms`);
  console.log(`👉 p95 Latency:          ${p95Latency.toFixed(2)} ms`);
  console.log(`👉 p99 Latency:          ${p99Latency.toFixed(2)} ms`);
  console.log(`👉 Max Latency:          ${maxLatency.toFixed(2)} ms`);
  console.log('==================================================\n');
}

runBenchmark().catch(console.error);
