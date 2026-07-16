import Redis from 'ioredis';
import { logger } from '@sentinel/logger';

export abstract class BaseStreamConsumer {
  protected abstract streamName: string;
  protected abstract groupName: string;
  protected abstract consumerName: string;
  
  protected redisClient: Redis;
  protected batchSize = 100;
  protected blockTimeMs = 2000;
  private isRunning = false;
  private shutdownPromise: Promise<void> | null = null;

  constructor(redisClient: Redis) {
    this.redisClient = redisClient;
  }

  /**
   * Abstract handler to be implemented by sub-classes to process a batch of events.
   * Returns an array of entry IDs that were successfully processed and should be ACKed.
   */
  protected abstract handleEvents(events: { id: string; data: any }[]): Promise<string[]>;

  /**
   * Initializes the Redis Stream and Consumer Group if they do not exist
   */
  private async initConsumerGroup(): Promise<void> {
    try {
      // XGROUP CREATE stream group 0 MKSTREAM
      // We use '0' to read historical events if the group is newly created
      await this.redisClient.xgroup('CREATE', this.streamName, this.groupName, '0', 'MKSTREAM');
      logger.info(
        { stream: this.streamName, group: this.groupName },
        'ConsumerGroup: Created consumer group'
      );
    } catch (err: any) {
      // If group already exists, Redis throws 'BUSYGROUP Consumer Group name already exists'
      if (err.message.includes('BUSYGROUP')) {
        logger.debug(
          { stream: this.streamName, group: this.groupName },
          'ConsumerGroup: Consumer group already exists'
        );
      } else {
        logger.error(
          { stream: this.streamName, error: err.message },
          'ConsumerGroup: Failed to initialize consumer group'
        );
        throw err;
      }
    }
  }

  /**
   * Starts the polling loop
   */
  public async start(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    
    logger.info(
      { stream: this.streamName, group: this.groupName, consumer: this.consumerName },
      'Consumer: Starting event processing loop'
    );

    await this.initConsumerGroup();

    this.shutdownPromise = this.loop();
  }

  /**
   * Central poll loop
   */
  private async loop(): Promise<void> {
    while (this.isRunning) {
      try {
        // 1. First, process any pending unacknowledged messages (PEL recovery)
        // By reading with ID '0', we fetch messages assigned to this consumer that are not yet ACKed
        let processed = await this.readAndProcess('0');

        // 2. If no pending messages, read new messages using '>'
        if (!processed) {
          await this.readAndProcess('>');
        }
      } catch (err: any) {
        logger.error({ error: err.message }, 'Consumer Loop: Error encountered, backing off 2s...');
        // Backoff to avoid hammering Redis/DB if down
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  }

  /**
   * Reads batch from Redis Stream and invokes handler
   * Returns true if any messages were read and processed
   */
  private async readAndProcess(idSymbol: '0' | '>'): Promise<boolean> {
    // XREADGROUP GROUP group consumer COUNT count BLOCK blockTime STREAMS stream idSymbol
    const results = (await this.redisClient.xreadgroup(
      'GROUP',
      this.groupName,
      this.consumerName,
      'COUNT',
      this.batchSize.toString(),
      'BLOCK',
      this.blockTimeMs.toString(),
      'STREAMS',
      this.streamName,
      idSymbol
    )) as any;

    if (!results || results.length === 0) {
      return false;
    }

    const [stream, entries] = results[0] as [string, any[]];
    if (!entries || entries.length === 0) {
      return false;
    }

    logger.debug(
      { count: entries.length, idSymbol, stream },
      'Consumer: Fetched batch from Redis Stream'
    );

    // Map entries to a clean format
    const events = entries.map(([id, fields]: [string, string[]]) => {
      // Fields are returned as flat array [key1, val1, key2, val2...]
      // In our case, we publish event data under key 'event'
      let data = {};
      for (let i = 0; i < fields.length; i += 2) {
        if (fields[i] === 'event') {
          try {
            data = JSON.parse(fields[i + 1]);
          } catch {
            logger.warn({ id }, 'Consumer: Failed to parse event JSON');
          }
        }
      }
      return { id, data };
    });

    // Invoke concrete batch handler
    const ackIds = await this.handleEvents(events);

    // Acknowledge successfully processed events
    if (ackIds.length > 0) {
      await this.redisClient.xack(this.streamName, this.groupName, ...ackIds);
      logger.debug(
        { ackCount: ackIds.length, group: this.groupName },
        'Consumer: Acknowledged processed events'
      );
    }

    return true;
  }

  /**
   * Graceful stop of the polling loop
   */
  public async stop(): Promise<void> {
    if (!this.isRunning) return;
    logger.info({ stream: this.streamName }, 'Consumer: Stopping stream polling loop...');
    this.isRunning = false;

    if (this.shutdownPromise) {
      await this.shutdownPromise;
    }
    logger.info({ stream: this.streamName }, 'Consumer: Stream polling loop stopped.');
  }
}
