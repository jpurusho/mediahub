import Bonjour from 'bonjour-service';
import * as os from 'os';
import { EventEmitter } from 'events';
import type { PeerInfo } from './sync-types';

const SERVICE_TYPE = 'ytd-sync';

export class SyncDiscovery extends EventEmitter {
  private bonjour: InstanceType<typeof Bonjour> | null = null;
  private published: any = null;
  private browser: any = null;
  private peers: Map<string, PeerInfo> = new Map();
  private instanceId: string;
  private mdnsAvailable: boolean = true;

  constructor(instanceId: string) {
    super();
    this.instanceId = instanceId;
  }

  startAdvertising(port: number, meta: { deviceName: string; version: string; libraryCount: number }): void {
    if (!this.mdnsAvailable) {
      console.warn('[SyncDiscovery] mDNS unavailable, skipping advertising');
      return;
    }

    try {
      if (!this.bonjour) {
        this.bonjour = new Bonjour();
        this.setupBonjourErrorHandlers();
      }

      this.stopAdvertising();
      this.published = this.bonjour.publish({
        name: `ytd-${meta.deviceName}`,
        type: SERVICE_TYPE,
        port,
        txt: {
          instanceId: this.instanceId,
          deviceName: meta.deviceName,
          version: meta.version,
          libraryCount: String(meta.libraryCount),
        },
      });

      // Handle publish errors
      if (this.published?.on) {
        this.published.on('error', (err: Error) => {
          console.error('[SyncDiscovery] Advertising error:', err.message);
          this.handleMdnsError(err);
        });
      }
    } catch (error: any) {
      console.error('[SyncDiscovery] Failed to start advertising:', error.message);
      this.handleMdnsError(error);
    }
  }

  stopAdvertising(): void {
    if (this.published) {
      try {
        this.published.stop?.();
      } catch (error: any) {
        console.warn('[SyncDiscovery] Error stopping advertising:', error.message);
      }
      this.published = null;
    }
  }

  startBrowsing(): void {
    if (!this.mdnsAvailable) {
      console.warn('[SyncDiscovery] mDNS unavailable, skipping browsing');
      return;
    }

    try {
      if (!this.bonjour) {
        this.bonjour = new Bonjour();
        this.setupBonjourErrorHandlers();
      }

      this.stopBrowsing();
      this.browser = this.bonjour.find({ type: SERVICE_TYPE }, (service: any) => {
        const txt = service.txt as any;
        if (!txt || txt.instanceId === this.instanceId) return;

        const peer: PeerInfo = {
          instanceId: txt.instanceId,
          deviceName: txt.deviceName || service.name,
          address: service.referer?.address || service.addresses?.[0] || '',
          port: service.port,
          version: txt.version || '',
          libraryCount: parseInt(txt.libraryCount || '0', 10),
        };

        if (!peer.address) return;

        this.peers.set(peer.instanceId, peer);
        this.emit('peer-found', peer);
      });

      this.browser.on?.('down', (service: any) => {
        const txt = service.txt as any;
        if (txt?.instanceId && this.peers.has(txt.instanceId)) {
          this.peers.delete(txt.instanceId);
          this.emit('peer-lost', txt.instanceId);
        }
      });

      // Handle browser errors
      if (this.browser?.on) {
        this.browser.on('error', (err: Error) => {
          console.error('[SyncDiscovery] Browsing error:', err.message);
          this.handleMdnsError(err);
        });
      }
    } catch (error: any) {
      console.error('[SyncDiscovery] Failed to start browsing:', error.message);
      this.handleMdnsError(error);
    }
  }

  private setupBonjourErrorHandlers(): void {
    if (!this.bonjour) return;

    // Handle errors from the underlying multicast DNS socket
    const bonjourInstance = this.bonjour as any;
    if (bonjourInstance.mdns?.on) {
      bonjourInstance.mdns.on('error', (err: Error) => {
        console.error('[SyncDiscovery] mDNS socket error:', err.message);
        this.handleMdnsError(err);
      });
    }
  }

  private handleMdnsError(error: Error): void {
    // Check if this is a network unreachable error
    if (error.message.includes('EHOSTUNREACH') ||
        error.message.includes('ENETUNREACH') ||
        error.message.includes('EADDRNOTAVAIL')) {
      console.warn('[SyncDiscovery] mDNS not available on this network, disabling peer discovery');
      this.mdnsAvailable = false;
      this.stop(); // Clean up resources
      this.emit('mdns-unavailable', error.message);
    }
  }

  stopBrowsing(): void {
    if (this.browser) {
      try {
        this.browser.stop?.();
      } catch (error: any) {
        console.warn('[SyncDiscovery] Error stopping browsing:', error.message);
      }
      this.browser = null;
    }
  }

  getPeers(): PeerInfo[] {
    return Array.from(this.peers.values());
  }

  stop(): void {
    this.stopAdvertising();
    this.stopBrowsing();
    if (this.bonjour) {
      try {
        this.bonjour.destroy();
      } catch (error: any) {
        console.warn('[SyncDiscovery] Error destroying Bonjour:', error.message);
      }
      this.bonjour = null;
    }
    this.peers.clear();
  }

  isMdnsAvailable(): boolean {
    return this.mdnsAvailable;
  }
}
