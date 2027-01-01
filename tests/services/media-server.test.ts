// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as http from 'http';
import { handleMediaRequest } from '../../desktop/services/media-server';

let dir: string;
let server: http.Server;
let base: string;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediahub-srv-'));
  fs.writeFileSync(path.join(dir, 'a b.m4a'), '0123456789');
  server = http.createServer((req, res) => {
    if (!handleMediaRequest(req, res)) res.end('app');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(() => {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const get = (file: string, range?: string) =>
  fetch(`${base}/video?path=${encodeURIComponent(path.join(dir, file))}`, { headers: range ? { Range: range } : {} });

describe('media server', () => {
  it('serves a whole file with its MIME type', async () => {
    const res = await get('a b.m4a');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('audio/mp4');
    expect(await res.text()).toBe('0123456789');
  });

  it.each([
    ['bytes=2-4', '234'],
    ['bytes=7-', '789'],
    ['bytes=-3', '789'],
    ['bytes=8-999', '89'],
  ])('serves range %s', async (range, body) => {
    const res = await get('a b.m4a', range);
    expect(res.status).toBe(206);
    expect(await res.text()).toBe(body);
  });

  it('rejects unsatisfiable ranges, missing files and directories', async () => {
    expect((await get('a b.m4a', 'bytes=50-')).status).toBe(416);
    expect((await get('nope.mp4')).status).toBe(404);
    expect((await get('.')).status).toBe(404);
  });
});
