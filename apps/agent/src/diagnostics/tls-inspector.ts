import tls from 'tls';

export interface TlsCertInfo {
  host: string;
  port: number;
  authorized: boolean;
  authorizationError?: string;
  peerCertificate?: {
    subject: any;
    issuer: any;
    validFrom: string;
    validTo: string;
    remainingDays: number;
    serialNumber: string;
    fingerprint: string;
  };
  error?: string;
}

/**
 * Inspects the SSL/TLS certificate of a target host, calculating expiration dates
 * and extracting validity metadata.
 */
export async function inspectTlsCert(
  host: string,
  port = 443,
  timeoutMs = 2500
): Promise<TlsCertInfo> {
  return new Promise((resolve) => {
    const socket = tls.connect(
      {
        host,
        port,
        servername: host, // Enforce Server Name Indication (SNI)
        rejectUnauthorized: false, // Proceed with handshake to inspect expired/self-signed certs
      },
      () => {
        const cert = socket.getPeerCertificate(true); // Fetch the raw certificate
        const authorized = socket.authorized;
        const authError = socket.authorizationError;

        socket.destroy();

        if (!cert || Object.keys(cert).length === 0) {
          resolve({
            host,
            port,
            authorized,
            authorizationError: authError ? String(authError) : undefined,
            error: 'No peer certificate returned by host',
          });
          return;
        }

        // Calculate days left until expiration
        const validToDate = new Date(cert.valid_to);
        const remainingMs = validToDate.getTime() - Date.now();
        const remainingDays = Math.max(0, Math.floor(remainingMs / (1000 * 60 * 60 * 24)));

        resolve({
          host,
          port,
          authorized,
          authorizationError: authError ? String(authError) : undefined,
          peerCertificate: {
            subject: cert.subject,
            issuer: cert.issuer,
            validFrom: cert.valid_from,
            validTo: cert.valid_to,
            remainingDays,
            serialNumber: cert.serialNumber,
            fingerprint: cert.fingerprint,
          },
        });
      }
    );

    socket.setTimeout(timeoutMs);

    socket.on('timeout', () => {
      socket.destroy();
      resolve({ host, port, authorized: false, error: 'TLS handshake timed out' });
    });

    socket.on('error', (err) => {
      socket.destroy();
      resolve({ host, port, authorized: false, error: err.message });
    });
  });
}
