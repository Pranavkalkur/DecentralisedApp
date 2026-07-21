export interface IEventPublisher {
  publish(channel: string, data: any): Promise<void>;
}

export class RedisEventPublisher implements IEventPublisher {
  private redisClient: any;

  constructor(redisClient: any) {
    this.redisClient = redisClient;
  }

  /**
   * Dispatches an event stringified to a Redis Pub/Sub channel
   */
  async publish(channel: string, data: any): Promise<void> {
    await this.redisClient.publish(channel, JSON.stringify(data));
  }
}
