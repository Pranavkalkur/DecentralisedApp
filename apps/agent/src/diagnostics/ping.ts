import { exec } from 'child_process';
import net from 'net';

export interface PingResult {
  host: string;
  type: 'ICMP' | 'TCP';
  latencyMs: number;
  packetLossPct?: number;
  error?: string;
}

/**
 * Conducts a TCP Ping by timing a full TCP connection handshake.
 * Highly useful for endpoints blocking standard ICMP echoes.
 */
export async function tcpPing(
  host: string,
  port = 80,
  timeoutMs = 1500
): Promise<PingResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    socket.setTimeout(timeoutMs);

    socket.on('connect', () => {
      const latencyMs = Date.now() - start;
      socket.destroy();
      resolve({ host, type: 'TCP', latencyMs });
    });

    socket.on('timeout', () => {
      socket.destroy();
      resolve({ host, type: 'TCP', latencyMs: timeoutMs, error: 'Connection timed out' });
    });

    socket.on('error', (err) => {
      socket.destroy();
      resolve({ host, type: 'TCP', latencyMs: Date.now() - start, error: err.message });
    });

    socket.connect(port, host);
  });
}

/**
 * Conducts an ICMP Ping by executing the OS shell ping utility
 * and parsing the output metrics.
 */
export async function icmpPing(host: string): Promise<PingResult> {
  return new Promise((resolve) => {
    const isWindows = process.platform === 'win32';
    const cmd = isWindows ? `ping -n 3 ${host}` : `ping -c 3 ${host}`;

    exec(cmd, (error, stdout, stderr) => {
      if (error || stderr) {
        resolve({
          host,
          type: 'ICMP',
          latencyMs: 0,
          packetLossPct: 100,
          error: stderr || error?.message || 'ICMP ping command failed',
        });
        return;
      }

      try {
        // Parse packet loss percentage
        const lossMatch = stdout.match(/(\d+)%\s+packet\s+loss/i);
        const packetLossPct = lossMatch ? parseInt(lossMatch[1], 10) : 0;

        let avgLatency = 0;
        if (!isWindows) {
          // Parse Unix: rtt min/avg/max/mdev = 12.34/14.56/16.78/1.23 ms
          const rttMatch = stdout.match(
            /rtt\s+min\/avg\/max\/mdev\s+=\s+([\d.]+)\/([\d.]+)\/([\d.]+)\/([\d.]+)\s+ms/i
          );
          if (rttMatch) {
            avgLatency = parseFloat(rttMatch[2]);
          }
        } else {
          // Parse Windows: Average = 14ms
          const rttMatch = stdout.match(/Average\s+=\s+(\d+)ms/i);
          if (rttMatch) {
            avgLatency = parseFloat(rttMatch[1]);
          }
        }

        resolve({
          host,
          type: 'ICMP',
          latencyMs: avgLatency,
          packetLossPct,
        });
      } catch (err: any) {
        resolve({
          host,
          type: 'ICMP',
          latencyMs: 0,
          error: `Failed to parse ping output: ${err.message}`,
        });
      }
    });
  });
}
