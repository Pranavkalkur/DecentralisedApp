import net from 'net';

export interface PortScanResult {
  port: number;
  status: 'open' | 'closed' | 'timeout';
  latencyMs: number;
}

/**
 * Scans a single TCP port on a target host.
 * Uses native Node.js net.Socket for low-level connection timing.
 */
export async function scanPort(
  host: string,
  port: number,
  timeoutMs = 1500
): Promise<PortScanResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();

    // Configure connection timeout
    socket.setTimeout(timeoutMs);

    socket.on('connect', () => {
      const latencyMs = Date.now() - start;
      socket.destroy();
      resolve({ port, status: 'open', latencyMs });
    });

    socket.on('timeout', () => {
      const latencyMs = Date.now() - start;
      socket.destroy();
      resolve({ port, status: 'timeout', latencyMs });
    });

    socket.on('error', () => {
      const latencyMs = Date.now() - start;
      socket.destroy();
      resolve({ port, status: 'closed', latencyMs });
    });

    socket.connect(port, host);
  });
}

/**
 * Scans a list of TCP ports concurrently.
 */
export async function scanPorts(
  host: string,
  ports: number[],
  timeoutMs = 1500
): Promise<PortScanResult[]> {
  const tasks = ports.map((port) => scanPort(host, port, timeoutMs));
  return Promise.all(tasks);
}
