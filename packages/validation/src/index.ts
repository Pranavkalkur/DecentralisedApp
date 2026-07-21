import { z } from 'zod';

// Schema for registering a new monitored server node
export const registerNodeSchema = z.object({
  hostname: z.string().min(1, 'Hostname is required').max(100),
  ipAddress: z.string().ip({ version: 'v4', message: 'Must be a valid IPv4 address' }),
  osType: z.string().min(1, 'OS type is required').max(50),
});

export type RegisterNodeInput = z.infer<typeof registerNodeSchema>;

// Schema for HTTP-based telemetry ingestion (used in Milestone 1)
export const ingestTelemetrySchema = z.object({
  id: z.string().uuid('Invalid metric ID format').optional(),
  nodeId: z.string().uuid('Invalid node ID format'),
  cpuUtilization: z.number().min(0).max(100),
  memoryUtilization: z.number().min(0).max(100),
  networkInBytes: z.number().nonnegative(),
  networkOutBytes: z.number().nonnegative(),
  latencyMs: z.number().nonnegative(),
  packetLossPct: z.number().min(0).max(100),
});

export type IngestTelemetryInput = z.infer<typeof ingestTelemetrySchema>;

export interface TelemetryEvent {
  eventType: 'telemetry.ingested';
  version: 'v1';
  traceId: string;
  timestamp: number;
  nodeId: string;
  payload: IngestTelemetryInput;
}
