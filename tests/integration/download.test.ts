// @vitest-environment node
/**
 * Runs the bundled yt-dlp with the app's real arguments against a local web
 * server, so no YouTube access is needed.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as http from 'http';
import { execFile, execFileSync } from 'child_process';
import { promisify } from 'util';
import { buildDownloadArgs, formatSelectionArgs, FILE_MARKER } from '../../desktop/services/ytdlp-args';

const run = promisify(execFile);
const bin = path.join(process.cwd(), 'bin', 'mac');
const ytdlp = path.join(bin, 'yt-dlp');

describe('format selection', () => {
  it('only picks WebM-compatible streams for WebM', () => {
    const [, selector] = formatSelectionArgs('webm', '720');
    expect(selector).not.toMatch(/avc1|mp4a/);
    expect(selector).toContain('[ext=webm][height<=720]');
  });

  it('prefers H.264/AAC for MP4', () => {
    expect(formatSelectionArgs('mp4')[1].startsWith('bestvideo[vcodec^=avc1]+bestaudio[acodec^=mp4a]')).toBe(true);
  });
});

describe.skipIf(!fs.existsSync(ytdlp))('bundled yt-dlp', () => {
  let dir: string;
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediahub-dl-'));
    const source = path.join(dir, 'Ünïcode 视频 clip.mp4');
    execFileSync(path.join(bin, 'ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:duration=1', source]);
    server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': fs.statSync(source).size });
      fs.createReadStream(source).pipe(res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/${encodeURIComponent(path.basename(source))}`;
  });

  afterAll(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function download(): Promise<string> {
    const args = buildDownloadArgs({ url, format: 'mp4' }, path.join(dir, 'out'));
    const { stdout } = await run(ytdlp, ['--ignore-config', ...args, '--ffmpeg-location', bin, url], {
      env: { PATH: '/usr/bin:/bin', HOME: dir },
    });
    const line = stdout.split('\n').find((l) => l.startsWith(FILE_MARKER));
    expect(stdout).toMatch(/\[download\]/); // progress is still printed
    return line!.slice(FILE_MARKER.length).trim();
  }

  it('reports the exact path of a non-ASCII file, also when already downloaded', async () => {
    const first = await download();
    expect(first).toContain('Ünïcode 视频 clip');
    expect(fs.existsSync(first)).toBe(true);
    expect(await download()).toBe(first);
  });
});
