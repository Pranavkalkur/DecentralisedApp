import { exec } from 'child_process';

export interface TracerouteHop {
  hop: number;
  ip: string;
  host: string;
  rttMs: number[];
}

export interface TracerouteResult {
  destination: string;
  hops: TracerouteHop[];
  rawOutput: string;
  error?: string;
}

/**
 * Executes a traceroute command to map the network routing path to a destination.
 * Caps the traversal at 15 hops to maintain short diagnostics intervals.
 */
export async function runTraceroute(destination: string): Promise<TracerouteResult> {
  return new Promise((resolve) => {
    const isWindows = process.platform === 'win32';
    const cmd = isWindows
      ? `tracert -d -h 15 ${destination}`
      : `traceroute -n -m 15 ${destination}`;

    exec(cmd, (error, stdout, stderr) => {
      if (error || stderr) {
        resolve({
          destination,
          hops: [],
          rawOutput: stdout,
          error: stderr || error?.message || 'Traceroute execution failed',
        });
        return;
      }

      const hops: TracerouteHop[] = [];
      const lines = stdout.split('\n');

      try {
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;

          const parts = trimmed.split(/\s+/);
          const hopNumber = parseInt(parts[0], 10);
          if (isNaN(hopNumber)) continue;

          // Match IPv4 structures in the output hop line
          const ipMatch = trimmed.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
          const ip = ipMatch ? ipMatch[0] : '*';

          // Extract milliseconds latency numbers
          const rtts: number[] = [];
          const msMatches = trimmed.matchAll(/([\d.]+)\s*ms/gi);
          for (const match of msMatches) {
            rtts.push(parseFloat(match[1]));
          }

          hops.push({
            hop: hopNumber,
            ip,
            host: ip,
            rttMs: rtts,
          });
        }
      } catch (err) {
        // Fall back to returning raw output on parsing anomalies
      }

      resolve({
        destination,
        hops,
        rawOutput: stdout,
      });
    });
  });
}
