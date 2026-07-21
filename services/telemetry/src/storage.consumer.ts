import { BaseStreamConsumer } from './base.consumer';
import { prisma } from './db';
import { TelemetryEvent } from '@sentinel/validation';
import { logger } from '@sentinel/logger';
import Redis from 'ioredis';
import { IEventPublisher } from './event.publisher';

export class StorageConsumer extends BaseStreamConsumer {
  protected streamName = 'telemetry_stream';
  protected groupName = 'telemetry_storage_group';
  protected consumerName = `telemetry_storage_worker_${process.pid}`;
  private eventPublisher: IEventPublisher;

  constructor(redisClient: Redis, eventPublisher: IEventPublisher) {
    super(redisClient);
    this.eventPublisher = eventPublisher;
  }

  /**
   * Processes a batch of events by bulk-inserting them into PostgreSQL
   * and updating the heartbeat status of their corresponding monitored nodes.
   * Utilizes skipDuplicates to enforce database-level idempotency under At-Least-Once streams.
   */
  protected async handleEvents(events: { id: string; data: any }[]): Promise<string[]> {
    const metricsToPersist: any[] = [];
    const ackIds: string[] = [];
    const latestHeartbeats = new Map<string, Date>();

    logger.debug(
      { batchSize: events.length },
      'StorageConsumer: Mapping telemetry event batch for database write'
    );

    for (const wrap of events) {
      const event = wrap.data as TelemetryEvent;

      // 1. Contract validation check
      if (
        !event ||
        event.eventType !== 'telemetry.ingested' ||
        event.version !== 'v1'
      ) {
        logger.warn(
          { id: wrap.id, eventType: event?.eventType },
          'StorageConsumer: Skipping corrupted or unsupported event schema'
        );
        // Acknowledge so it's cleared from stream and doesn't block processing
        ackIds.push(wrap.id);
        continue;
      }

      const { nodeId, payload, traceId, timestamp } = event;
      const heartbeatDate = new Date(timestamp);

      // Map event payloads directly to database columns
      metricsToPersist.push({
        id: payload.id, // Idempotency check: map exact metrics ID from producer
        nodeId,
        cpuUtilization: payload.cpuUtilization,
        memoryUtilization: payload.memoryUtilization,
        networkInBytes: payload.networkInBytes,
        networkOutBytes: payload.networkOutBytes,
        latencyMs: payload.latencyMs,
        packetLossPct: payload.packetLossPct,
        traceId,
        createdAt: heartbeatDate, // Enforce producer-side event time
      });

      // Keep track of the most recent heartbeat for this node in the batch
      const existing = latestHeartbeats.get(nodeId);
      if (!existing || heartbeatDate > existing) {
        latestHeartbeats.set(nodeId, heartbeatDate);
      }

      ackIds.push(wrap.id);
    }

    // 2. Perform batch insert and node heartbeats concurrently
    if (metricsToPersist.length > 0) {
      const start = Date.now();
      try {
        // Bulk insert metrics records - skip duplicates to ensure idempotency
        await prisma.metric.createMany({
          data: metricsToPersist,
          skipDuplicates: true,
        });

        // Concurrently update heartbeats and online status for all active nodes in the batch
        const heartbeatPromises = Array.from(latestHeartbeats.entries()).map(([nodeId, date]) =>
          prisma.node.update({
            where: { id: nodeId },
            data: {
              status: 'online',
              lastHeartbeat: date,
            },
          })
        );
        await Promise.all(heartbeatPromises);

        // Publish successfully persisted metrics to the Event Publisher abstraction (Read Path fanout)
        const publishPromises = metricsToPersist.map((metric) =>
          this.eventPublisher.publish('telemetry_pubsub', metric)
        );
        await Promise.all(publishPromises);

        const duration = Date.now() - start;

        // Record processing latency metrics asynchronously in Redis
        this.redisClient.pipeline()
          .incrby('metrics:total_processing_time', duration)
          .incr('metrics:total_processing_count')
          .exec()
          .catch(() => {});

        logger.info(
          { recordCount: metricsToPersist.length, uniqueNodes: latestHeartbeats.size },
          'StorageConsumer: Successfully batch-persisted telemetry metrics, heartbeats, and published to event subscriber'
        );
      } catch (err: any) {
        logger.error(
          { error: err.message },
          'StorageConsumer: Database transaction failed during batch write. Retaining stream leases.'
        );
        
        // Critical: return empty array so NO events are ACKed. 
        // This keeps the messages in the Pending Entries List (PEL) to be processed on retry.
        return [];
      }
    }

    return ackIds;
  }
}
