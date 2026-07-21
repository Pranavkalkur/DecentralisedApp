import dns from 'dns';

export interface DnsLookupResult {
  host: string;
  resolvedAddresses: string[];
  latencyMs: number;
  error?: string;
}

/**
 * Resolves a hostname's A (IPv4) records using the system DNS resolver,
 * measuring the exact lookup time.
 */
export async function resolveDns(host: string): Promise<DnsLookupResult> {
  const start = Date.now();
  try {
    const addresses = await dns.promises.resolve(host, 'A');
    const latencyMs = Date.now() - start;
    return {
      host,
      resolvedAddresses: addresses,
      latencyMs,
    };
  } catch (err: any) {
    const latencyMs = Date.now() - start;
    return {
      host,
      resolvedAddresses: [],
      latencyMs,
      error: err.message || 'DNS resolution failed',
    };
  }
}
