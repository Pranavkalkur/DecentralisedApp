import { telemetryRepository } from './telemetry.repository';
import { RegisterNodeInput, IngestTelemetryInput, TelemetryEvent } from '@sentinel/validation';
import { logger } from '@sentinel/logger';
import { telemetryProducer } from './telemetry.producer';
import { redis } from './redis';
import crypto from 'crypto';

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
   * Validates and publishes a node's telemetry metrics to Redis Streams.
   * Under Stage 3, the database persistence is handled asynchronously by the worker.
   */
  async ingestTelemetry(input: IngestTelemetryInput, traceId: string) {
    const { nodeId } = input;

    logger.debug({ traceId, nodeId }, 'Service processing telemetry metrics');

    // 1. Verify node exists in registry (Read Path/Gateway check)
    const node = await telemetryRepository.findNodeById(nodeId);
    if (!node) {
      logger.warn({ traceId, nodeId }, 'Ingestion rejected: Node does not exist');
      throw new Error(`Node not found with ID ${nodeId}`);
    }

    // 2. Publish structured event to Redis Streams (Single Write action)
    const event: TelemetryEvent = {
      eventType: 'telemetry.ingested',
      version: 'v1',
      traceId,
      timestamp: Date.now(),
      nodeId,
      payload: {
        ...input,
        id: crypto.randomUUID(), // Unique metric identifier to enable idempotency checks
      },
    };
    
    const start = Date.now();
    const entryId = await telemetryProducer.publish(event);
    const duration = Date.now() - start;

    // Track write path latency asynchronously
    redis.pipeline()
      .incrby('metrics:total_publish_time', duration)
      .incr('metrics:total_publish_count')
      .exec()
      .catch(() => {});

    // Note: Database updates (inserting metric, updating lastHeartbeat status)
    // are now entirely delegated to the Storage Worker to keep this endpoint hot.
    return { entryId, traceId };
  }

  /**
   * Retrieves all registered nodes in the environment
   */
  async getAllNodes() {
    return telemetryRepository.findAllNodes();
  }

  /**
   * Retrieves the historical metrics log for a node
   */
  async getNodeMetrics(nodeId: string, limit?: number) {
    return telemetryRepository.findNodeMetrics(nodeId, limit);
  }

  /**
   * Retrieves the alerts log for a node
   */
  async getNodeAlerts(nodeId: string, limit?: number) {
    return telemetryRepository.findNodeAlerts(nodeId, limit);
  }
}
export const telemetryService = new TelemetryService();
