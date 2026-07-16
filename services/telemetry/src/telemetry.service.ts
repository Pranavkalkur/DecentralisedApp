import { telemetryRepository } from './telemetry.repository';
import { RegisterNodeInput, IngestTelemetryInput } from '@sentinel/validation';
import { logger } from '@sentinel/logger';

export class TelemetryService {
  /**
   * Registers a new node, maintaining idempotency for re-connections
   */
  async registerNode(input: RegisterNodeInput, traceId: string) {
    const { hostname, ipAddress, osType } = input;
    
    logger.info({ traceId, hostname, ipAddress }, 'Service registering node');

    // Idempotency: check if node already exists
    let node = await telemetryRepository.findNodeByHostnameAndIp(hostname, ipAddress);

    if (node) {
      logger.info({ traceId, nodeId: node.id }, 'Node already registered, reclaiming session');
      node = await telemetryRepository.updateNodeHeartbeat(
        node.id,
        'online',
        new Date()
      );
    } else {
      logger.info({ traceId }, 'Inserting new node record');
      node = await telemetryRepository.createNode({
        hostname,
        ipAddress,
        osType,
        status: 'online',
        lastHeartbeat: new Date(),
      });
    }

    return node;
  }

  /**
   * Validates and persists a node's telemetry metrics
   */
  async ingestTelemetry(input: IngestTelemetryInput, traceId: string) {
    const { nodeId } = input;

    logger.debug({ traceId, nodeId }, 'Service processing telemetry metrics');

    // 1. Verify node exists in registry
    const node = await telemetryRepository.findNodeById(nodeId);
    if (!node) {
      logger.warn({ traceId, nodeId }, 'Ingestion rejected: Node does not exist');
      throw new Error(`Node not found with ID ${nodeId}`);
    }

    // 2. Create metric record in PostgreSQL
    const metric = await telemetryRepository.createMetric({
      ...input,
      traceId,
    });

    // 3. Keep node online and update heartbeat
    await telemetryRepository.updateNodeHeartbeat(nodeId, 'online', new Date());

    return metric;
  }
}
export const telemetryService = new TelemetryService();
