import { WebSocket } from 'ws';
import { logger } from '@sentinel/logger';
import { redis } from '@sentinel/telemetry';

export class ConnectionManager {
  // Map nodeId -> Set of dashboard sockets subscribed to this node
  private subscriptions = new Map<string, Set<WebSocket>>();
  // Map socket -> Set of nodeIds this socket is subscribed to (reverse lookup for O(1) cleanup)
  private clientSubs = new Map<WebSocket, Set<string>>();

  /**
   * Subscribes a dashboard client connection to a specific node's telemetry streams
   */
  public subscribe(nodeId: string, socket: WebSocket): void {
    if (!this.subscriptions.has(nodeId)) {
      this.subscriptions.set(nodeId, new Set());
    }
    this.subscriptions.get(nodeId)!.add(socket);

    if (!this.clientSubs.has(socket)) {
      this.clientSubs.set(socket, new Set());
    }
    this.clientSubs.get(socket)!.add(nodeId);

    logger.info(
      { nodeId, clientCount: this.subscriptions.get(nodeId)!.size },
      'ConnectionManager: Client subscribed to telemetry feed'
    );
  }

  /**
   * Unsubscribes a dashboard client from a specific node's streams
   */
  public unsubscribe(nodeId: string, socket: WebSocket): void {
    const subs = this.subscriptions.get(nodeId);
    if (subs) {
      subs.delete(socket);
      if (subs.size === 0) {
        this.subscriptions.delete(nodeId);
      }
    }

    const clientNodes = this.clientSubs.get(socket);
    if (clientNodes) {
      clientNodes.delete(nodeId);
    }

    logger.info({ nodeId }, 'ConnectionManager: Client unsubscribed from telemetry feed');
  }

  /**
   * Broadcasts a telemetry event to all dashboard sockets subscribed to the target node.
   * Enforces backpressure limits to prevent slow client network buffers from exhausting memory.
   */
  public broadcast(nodeId: string, data: any): void {
    const sockets = this.subscriptions.get(nodeId);
    if (!sockets || sockets.size === 0) return;

    const payload = JSON.stringify({ event: 'telemetry.update', data });
    const maxBufferLimitBytes = 512 * 1024; // 512 KB backpressure ceiling

    for (const socket of sockets) {
      if (socket.readyState !== WebSocket.OPEN) continue;

      // Backpressure Check: If transmission buffer is congested, drop telemetry packet
      if (socket.bufferedAmount > maxBufferLimitBytes) {
        logger.warn(
          { nodeId, bufferedBytes: socket.bufferedAmount },
          'ConnectionManager: Slow client buffer congested. Dropping packet.'
        );
        redis.incr('metrics:backpressure_drops').catch(() => {});
        continue;
      }

      socket.send(payload);
    }
  }

  /**
   * Performs clean O(1) de-registration of all subscriptions for a disconnected socket
   */
  public removeConnection(socket: WebSocket): void {
    const nodeIds = this.clientSubs.get(socket);
    if (nodeIds) {
      for (const nodeId of nodeIds) {
        const subs = this.subscriptions.get(nodeId);
        if (subs) {
          subs.delete(socket);
          if (subs.size === 0) {
            this.subscriptions.delete(nodeId);
          }
        }
      }
      this.clientSubs.delete(socket);
    }
    logger.debug('ConnectionManager: Cleaned up disconnected client subscriptions');
  }
}

export const connectionManager = new ConnectionManager();
