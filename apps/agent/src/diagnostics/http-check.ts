import http from 'http';
import https from 'https';
import { URL } from 'url';

export interface HttpCheckResult {
  url: string;
  statusCode: number;
  statusMessage: string;
  dnsLookupMs?: number;
  tcpConnectionMs?: number;
  totalMs: number;
  error?: string;
}

/**
 * Executes a GET request on a target URL using Node.js's native HTTP/HTTPS modules,
 * profiling the socket lifecycle milestones (DNS lookup, TCP connection).
 */
export async function checkUrl(
  targetUrl: string,
  timeoutMs = 3000
): Promise<HttpCheckResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    const parsedUrl = new URL(targetUrl);
    const transport = parsedUrl.protocol === 'https:' ? https : http;

    const timings: {
      dnsResolved?: number;
      tcpConnected?: number;
    } = {};

    const options = {
      method: 'GET',
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
      path: parsedUrl.pathname + parsedUrl.search,
      timeout: timeoutMs,
    };

    const req = transport.request(options, (res) => {
      // Drain data stream to complete request processing
      res.on('data', () => {});
      res.on('end', () => {
        const end = Date.now();
        const totalMs = end - start;
        resolve({
          url: targetUrl,
          statusCode: res.statusCode || 0,
          statusMessage: res.statusMessage || '',
          dnsLookupMs: timings.dnsResolved ? timings.dnsResolved - start : undefined,
          tcpConnectionMs:
            timings.tcpConnected && timings.dnsResolved
              ? timings.tcpConnected - timings.dnsResolved
              : undefined,
          totalMs,
        });
      });
    });

    // Intercept low-level socket events to record phase durations
    req.on('socket', (socket) => {
      socket.on('lookup', () => {
        timings.dnsResolved = Date.now();
      });
      socket.on('connect', () => {
        timings.tcpConnected = Date.now();
      });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve({
        url: targetUrl,
        statusCode: 0,
        statusMessage: 'Timeout',
        totalMs: timeoutMs,
        error: `Request timed out after ${timeoutMs}ms`,
      });
    });

    req.on('error', (err) => {
      resolve({
        url: targetUrl,
        statusCode: 0,
        statusMessage: 'Error',
        totalMs: Date.now() - start,
        error: err.message,
      });
    });

    req.end();
  });
}
