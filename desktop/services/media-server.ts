import * as fs from 'fs';
import * as path from 'path';
import type { IncomingMessage, ServerResponse } from 'http';

export const MEDIA_MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime',
  '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
  '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.heic': 'image/heic', '.heif': 'image/heif', '.bmp': 'image/bmp',
  '.tiff': 'image/tiff', '.tif': 'image/tiff', '.svg': 'image/svg+xml',
};

/** Returns null for a range that cannot be satisfied. */
export function parseRange(header: string, size: number): { start: number; end: number } | null {
  const match = header.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) return null;

  let start: number;
  let end = size - 1;
  if (!match[1]) {
    start = Math.max(0, size - Number(match[2])); // suffix range: last N bytes
  } else {
    start = Number(match[1]);
    if (match[2]) end = Math.min(Number(match[2]), size - 1);
  }
  return start <= end && start < size ? { start, end } : null;
}

/** Serves /video and /image requests. Returns false if the URL is neither. */
export function handleMediaRequest(req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url || '/', 'http://localhost');
  if (url.pathname !== '/video' && url.pathname !== '/image') return false;

  const filePath = url.searchParams.get('path');
  let stat: fs.Stats | undefined;
  try {
    stat = filePath ? fs.statSync(filePath) : undefined;
  } catch {
    stat = undefined;
  }
  if (!filePath || !stat?.isFile()) {
    res.writeHead(404);
    res.end('Not found');
    return true;
  }

  const headers: Record<string, string | number> = {
    'Accept-Ranges': 'bytes',
    'Content-Type': MEDIA_MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
  };

  let range: { start: number; end: number } | undefined;
  if (req.headers.range) {
    const parsed = parseRange(req.headers.range, stat.size);
    if (!parsed) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return true;
    }
    range = parsed;
    headers['Content-Range'] = `bytes ${range.start}-${range.end}/${stat.size}`;
  }
  headers['Content-Length'] = range ? range.end - range.start + 1 : stat.size;

  res.writeHead(range ? 206 : 200, headers);
  const stream = fs.createReadStream(filePath, range);
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
  return true;
}
