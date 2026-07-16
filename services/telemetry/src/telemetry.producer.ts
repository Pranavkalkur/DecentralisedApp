import { redis } from './redis';
import { TelemetryEvent } from '@sentinel/validation';
import { logger } from '@sentinel/logger';

export interface ITelemetryProducer {
  publish(event: TelemetryEvent): Promise<string>;
}

export class TelemetryProducer implements ITelemetryProducer {
  private streamName = 'telemetry_stream';
  // Enforce approximate stream trimming to protect Redis memory limits in production
  private maxStreamLength = '100000';

  /**
   * Publishes a TelemetryEvent to the Redis Stream.
   * Returns the generated Redis Stream entry ID.
   */
  async publish(event: TelemetryEvent): Promise<string> {
    try {
      logger.debug(
        { traceId: event.traceId, nodeId: event.nodeId },
        'Producer: Publishing telemetry event to Redis Stream'
      );

      // Execute XADD telemetry_stream MAXLEN ~ 100000 * event <payload>
      const entryId = await redis.xadd(
        this.streamName,
        'MAXLEN',
        '~',
        this.maxStreamLength,
        '*',
        'event',
        JSON.stringify(event)
      );

      if (!entryId) {
        throw new Error('Redis Stream write returned null entry ID');
      }

      return entryId;
    } catch (err: any) {
      logger.error(
        { traceId: event.traceId, error: err.message },
        'Producer: Failed to publish event to Redis Stream'
      );
      throw err;
    }
  }
}

export const telemetryProducer = new TelemetryProducer();
