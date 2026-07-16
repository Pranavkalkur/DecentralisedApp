import { prisma } from './db';
import { RegisterNodeInput, IngestTelemetryInput } from '@sentinel/validation';

export class TelemetryRepository {
  /**
   * Finds a registered node matching hostname and IP address
   */
  async findNodeByHostnameAndIp(hostname: string, ipAddress: string) {
    return prisma.node.findFirst({
      where: { hostname, ipAddress },
    });
  }

  /**
   * Creates a new node record in the database
   */
  async createNode(data: RegisterNodeInput & { status: string; lastHeartbeat: Date }) {
    return prisma.node.create({
      data,
    });
  }

  /**
   * Updates an existing node's heartbeat, status and metadata
   */
  async updateNodeHeartbeat(id: string, status: string, lastHeartbeat: Date) {
    return prisma.node.update({
      where: { id },
      data: {
        status,
        lastHeartbeat,
      },
    });
  }

  /**
   * Finds a node by its primary key UUID
   */
  async findNodeById(id: string) {
    return prisma.node.findUnique({
      where: { id },
    });
  }

  /**
   * Inserts a telemetry metric record
   */
  async createMetric(data: IngestTelemetryInput & { traceId: string }) {
    return prisma.metric.create({
      data: {
        nodeId: data.nodeId,
        cpuUtilization: data.cpuUtilization,
        memoryUtilization: data.memoryUtilization,
        networkInBytes: data.networkInBytes,
        networkOutBytes: data.networkOutBytes,
        latencyMs: data.latencyMs,
        packetLossPct: data.packetLossPct,
        traceId: data.traceId,
      },
    });
  }
}
export const telemetryRepository = new TelemetryRepository();
