import * as fs from 'fs';
import * as path from 'path';
import { indexer } from './media-indexer';
import {
  getMediaItemsUnderFolder, deleteMediaItems, moveYoutubeIdentity,
} from './database';

export interface RescanResult {
  itemsDeleted: number;
  filesFound: number;
  filesIndexed: number;
  filesFailed: number;
}

/**
 * Bring the library in line with what is on disk. Incremental: existing entries
 * keep their ID, YouTube metadata and playlist membership.
 */
export async function rescanFolder(folderPath: string, recursive: boolean): Promise<RescanResult> {
  // An unplugged drive must not wipe its entries
  if (!fs.existsSync(folderPath)) {
    throw new Error(`Folder is not available: ${folderPath}`);
  }

  await indexer.scanFolder(folderPath, recursive);
  const progress = indexer.getProgress();

  const items = getMediaItemsUnderFolder(folderPath);
  const present = items.filter((i) => fs.existsSync(i.filePath));
  const missing = items.filter((i) => !fs.existsSync(i.filePath));
  const claimed = new Set<number>();
  const relocated = new Set<number>();

  // A moved file keeps its YouTube identity
  for (const gone of missing) {
    if (gone.source !== 'youtube') continue;
    const moved = present.find((p) =>
      p.source === 'local' && !claimed.has(p.id) &&
      path.basename(p.filePath) === path.basename(gone.filePath) &&
      p.fileSize === gone.fileSize);
    if (moved) {
      claimed.add(moved.id);
      relocated.add(gone.id);
      moveYoutubeIdentity(gone.id, moved.id);
    }
  }

  const stale = missing.filter((m) => !relocated.has(m.id));
  deleteMediaItems(stale.map((i) => i.id));

  return {
    itemsDeleted: stale.length,
    filesFound: progress.filesFound,
    filesIndexed: progress.filesProcessed,
    filesFailed: progress.filesFailed,
  };
}
