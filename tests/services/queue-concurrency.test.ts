import { describe, it, expect, vi } from 'vitest';

const state = vi.hoisted(() => ({
  status: new Map<number, string>(),
  started: [] as number[],
}));

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, app: {} }));
vi.mock('../../desktop/services/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('../../desktop/services/download-engine', () => ({
  DownloadEngine: class {
    setCallbacks() {}
    getActiveCount() { return state.started.length; }
    startDownload(item: { id: number }) { state.started.push(item.id); }
  },
}));
vi.mock('../../desktop/services/disk-space', () => ({
  diskSpaceService: {
    estimateDownloadSize: () => 1,
    formatBytes: () => '',
    hasEnoughSpace: () => new Promise((r) => setTimeout(() => r({ hasSpace: true, available: 1 }), 10)),
  },
}));
vi.mock('../../desktop/services/database', () => ({
  addToQueue: (request: { id: number }) => { state.status.set(request.id, 'pending'); return request; },
  getPendingQueueItems: () => [...state.status].filter(([, s]) => s === 'pending').map(([id]) => ({ id })),
  updateQueueItem: (id: number, u: { status: string }) => state.status.set(id, u.status),
  getQueue: () => [],
  getOutputDir: () => '/tmp',
}));

import { QueueManager } from '../../desktop/services/queue-manager';

describe('QueueManager scheduling', () => {
  it('starts each item once when items are added back to back', async () => {
    const queue = new QueueManager();
    queue.add({ id: 1 } as any);
    queue.add({ id: 2 } as any);
    await new Promise((r) => setTimeout(r, 100));

    expect(state.started).toEqual([1, 2]);
  });
});
