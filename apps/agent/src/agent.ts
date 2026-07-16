import os from 'os';
import fs from 'fs';
import path from 'path';
import http from 'http';
import si from 'systeminformation';

const CONFIG_PATH = path.resolve(__dirname, '../agent.config.json');
const SERVER_URL = process.env.SERVER_URL || 'http://localhost:3000';

interface AgentConfig {
  nodeId?: string;
  hostname: string;
  ipAddress: string;
  osType: string;
}

// Helper to extract the local node's primary IPv4 address
const getPrimaryIpAddress = (): string => {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    const ifaceInfo = interfaces[name];
    if (ifaceInfo) {
      for (const info of ifaceInfo) {
        if (info.family === 'IPv4' && !info.internal) {
          return info.address;
        }
      }
    }
  }
  return '127.0.0.1'; // Fallback to loopback
};

// Helper function to send HTTP POST requests using native node HTTP client
const postRequest = (urlPath: string, payload: object): Promise<any> => {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload);
    const parsedUrl = new URL(SERVER_URL);
    
    const options = {
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || 80,
      path: urlPath,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data),
      },
    };

    const req = http.request(options, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try {
          const parsed = JSON.parse(body);
          if (res.statusCode && res.statusCode >= 400) {
            const error = new Error(parsed.error || `HTTP ${res.statusCode}`) as any;
            error.statusCode = res.statusCode;
            reject(error);
          } else {
            resolve(parsed);
          }
        } catch {
          reject(new Error(`Failed to parse response body. Code: ${res.statusCode}`));
        }
      });
    });

    req.on('error', (err) => reject(err));
    req.write(data);
    req.end();
  });
};

const loadOrCreateConfig = (): AgentConfig => {
  const currentHostname = os.hostname();
  const currentIp = getPrimaryIpAddress();
  const currentOs = `${os.type()} ${os.release()}`;

  // Ensure directory exists
  const dir = path.dirname(CONFIG_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  if (fs.existsSync(CONFIG_PATH)) {
    try {
      const data = fs.readFileSync(CONFIG_PATH, 'utf8');
      const parsed = JSON.parse(data) as AgentConfig;
      // Update metadata in the config but keep the nodeId
      parsed.hostname = currentHostname;
      parsed.ipAddress = currentIp;
      parsed.osType = currentOs;
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(parsed, null, 2), 'utf8');
      return parsed;
    } catch {
      console.warn('⚠️ Configuration file corrupted. Re-creating...');
    }
  }

  const newConfig: AgentConfig = {
    hostname: currentHostname,
    ipAddress: currentIp,
    osType: currentOs,
  };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(newConfig, null, 2), 'utf8');
  return newConfig;
};

const registerAgent = async (config: AgentConfig): Promise<string> => {
  console.log(`📡 Auto-registering agent with Gateway (${SERVER_URL})...`);
  try {
    const response = await postRequest('/api/v1/nodes/register', {
      hostname: config.hostname,
      ipAddress: config.ipAddress,
      osType: config.osType,
    });

    const nodeId = response.nodeId;
    if (!nodeId) throw new Error('No nodeId returned from server');

    config.nodeId = nodeId;
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
    console.log(`✅ Registration successful! Assigned UUID: ${nodeId}`);
    return nodeId;
  } catch (error: any) {
    console.error(`❌ Registration failed: ${error.message}`);
    throw error;
  }
};

const gatherMetrics = async () => {
  try {
    // 1. Fetch current CPU load
    const load = await si.currentLoad();
    const cpuUtilization = Math.round(load.currentLoad * 100) / 100;

    // 2. Fetch current Memory statistics
    const memory = await si.mem();
    const activeMemory = memory.total - memory.available;
    const memoryUtilization = Math.round((activeMemory / memory.total) * 10000) / 100;

    // 3. Fetch Network statistics
    const netInterfaces = await si.networkStats();
    let networkInBytes = 0;
    let networkOutBytes = 0;
    if (netInterfaces && netInterfaces.length > 0) {
      netInterfaces.forEach((face) => {
        networkInBytes += face.rx_sec || 0;
        networkOutBytes += face.tx_sec || 0;
      });
    }

    // 4. Measure network latency to internet DNS
    let latencyMs = 0;
    let packetLossPct = 0;
    try {
      const pingVal = await si.inetLatency('8.8.8.8');
      latencyMs = Math.round(pingVal * 100) / 100;
    } catch {
      latencyMs = -1;
      packetLossPct = 100;
    }

    return {
      cpuUtilization,
      memoryUtilization,
      networkInBytes,
      networkOutBytes,
      latencyMs: latencyMs === -1 ? 0 : latencyMs,
      packetLossPct,
    };
  } catch (err: any) {
    console.error(`❌ Failed to gather system metrics: ${err.message}`);
    throw err;
  }
};

const runAgent = async () => {
  let config = loadOrCreateConfig();

  // If no ID exists, attempt auto-registration. Retry every 5s if registration endpoint is down.
  while (!config.nodeId) {
    try {
      config.nodeId = await registerAgent(config);
    } catch {
      console.log('🔄 Server unreachable. Retrying registration in 5 seconds...');
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }

  console.log(`🚀 Starting system telemetry loop for Node: ${config.hostname}`);

  // Run the gather and ship loop every 2 seconds
  setInterval(async () => {
    try {
      // Self-healing: if nodeId was cleared, trigger re-registration before sending stats
      if (!config.nodeId) {
        config.nodeId = await registerAgent(config);
        return;
      }

      const metrics = await gatherMetrics();
      const payload = {
        nodeId: config.nodeId,
        ...metrics,
      };

      console.log(
        `📊 Ingesting [Trace: N/A] - CPU: ${metrics.cpuUtilization}%, RAM: ${metrics.memoryUtilization}%, Latency: ${metrics.latencyMs}ms`
      );

      const response = await postRequest('/api/v1/nodes/telemetry', payload);
      if (response.success) {
        console.log(`   └─ Sent telemetry. Server Response Trace: ${response.traceId}`);
      }
    } catch (error: any) {
      console.warn(`⚠️ Failed to ship telemetry: ${error.message} (Will retry in next tick)`);
      if (error.statusCode === 404) {
        console.log('🚨 Node ID rejected by server (404). Clearing local credentials and triggering re-registration...');
        config.nodeId = undefined;
        try {
          fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
        } catch (fsErr) {
          console.error('Failed to wipe configuration:', fsErr);
        }
      }
    }
  }, 2000);
};

// Handle graceful shutdown
const shutdown = () => {
  console.log('\n🛑 Agent shutting down gracefully...');
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// Start the daemon agent
runAgent();
