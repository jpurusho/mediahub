// @vitest-environment node
/**
 * Real database, real indexer, real files. Only Electron's `app` is faked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import Database from 'better-sqlite3';

const env = vi.hoisted(() => ({ userData: '' }));

vi.mock('electron', () => ({
  app: { getPath: () => env.userData, getAppPath: () => process.cwd(), isPackaged: false },
}));

let root: string;
let media: string;
let db: typeof import('../../desktop/services/database');
let rescan: typeof import('../../desktop/services/folder-rescan');
let indexer: typeof import('../../desktop/services/media-indexer').indexer;

const write = (name: string, content = 'data') => {
  const file = path.join(media, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
};

const download = (videoId: string, filePath: string) => db.recordDownloadedMedia({
  videoId, title: `Title ${videoId}`, channel: 'Chan', filePath,
  fileSize: fs.statSync(filePath).size, url: `https://www.youtube.com/watch?v=${videoId}`,
});

async function load() {
  vi.resetModules();
  db = await import('../../desktop/services/database');
  rescan = await import('../../desktop/services/folder-rescan');
  indexer = (await import('../../desktop/services/media-indexer')).indexer;
  db.initDatabase();
}

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'mediahub-test-'));
  env.userData = path.join(root, 'MediaHub');
  media = path.join(root, 'media');
  fs.mkdirSync(media);
  // Keep the developer's ~/.ytd/config.json out of the test
  vi.stubEnv('HOME', root);
  await load();
  db.setSetting('output_dir', media);
});

afterEach(() => {
  db.getDb().close();
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('finished downloads', () => {
  it('appear in the Library with their YouTube identity', () => {
    download('abcdefghijk', write('a.mp4'));

    expect(db.getMediaItems()).toMatchObject([
      { source: 'youtube', youtubeVideoId: 'abcdefghijk', title: 'Title abcdefghijk', youtubeChannel: 'Chan', mediaType: 'video' },
    ]);
  });

  it('merge with the entry the file watcher created first', async () => {
    const file = write('a.mp3');
    await indexer.indexFile(file);
    download('abcdefghijk', file);

    expect(db.getMediaItems()).toMatchObject([{ source: 'youtube', mediaType: 'audio' }]);
  });
});

describe('folder rescan', () => {
  it('keeps IDs, YouTube metadata and playlist entries', async () => {
    const file = write('a.mp4');
    download('abcdefghijk', file);
    const playlist = db.createLocalPlaylist('p');
    db.addPlaylistItem(playlist.id, { videoId: 'abcdefghijk', title: 't', channel: 'c', thumbnailUrl: '', duration: 1 });
    const before = db.getMediaItems()[0];

    await rescan.rescanFolder(media, true);

    expect(db.getMediaItems()).toMatchObject([
      { id: before.id, source: 'youtube', title: before.title, youtubeChannel: 'Chan' },
    ]);
    expect(db.getPlaylistItems(playlist.id)).toHaveLength(1);
  });

  it('follows a downloaded file that moved to a subfolder', async () => {
    const file = write('a.mp4');
    download('abcdefghijk', file);
    const moved = path.join(media, 'sub', 'a.mp4');
    fs.mkdirSync(path.dirname(moved));
    fs.renameSync(file, moved);

    await rescan.rescanFolder(media, true);

    expect(db.getMediaItems()).toMatchObject([{ youtubeVideoId: 'abcdefghijk', filePath: moved }]);
  });

  it('drops deleted files and picks up new ones', async () => {
    const old = write('old.txt');
    await rescan.rescanFolder(media, true);
    fs.unlinkSync(old);
    write('new.txt');

    const result = await rescan.rescanFolder(media, true);

    expect(result.itemsDeleted).toBe(1);
    expect(db.getMediaItems().map((i) => i.title)).toEqual(['new']);
  });

  it('keeps entries when the folder is unavailable', async () => {
    download('abcdefghijk', write('a.mp4'));

    await expect(rescan.rescanFolder(path.join(root, 'unplugged'), true)).rejects.toThrow('not available');
    expect(db.getMediaItems()).toHaveLength(1);
  });

  it('leaves a sibling folder with the same prefix alone on removal', async () => {
    await indexer.indexFile(write('videos/a.txt'));
    await indexer.indexFile(write('videos-old/b.txt'));

    expect(db.deleteMediaItemsByFolderPath(path.join(media, 'videos'))).toBe(1);
    expect(db.getMediaItems().map((i) => i.title)).toEqual(['b']);
  });

  it('skips yt-dlp intermediate and hidden files', async () => {
    write('a.f137.mp4');
    write('a.temp.mp4');
    write('._a.mp4');

    await rescan.rescanFolder(media, true);

    expect(db.getMediaItems()).toHaveLength(0);
  });
});

describe('video metadata', () => {
  const ffmpeg = path.join(process.cwd(), 'bin', 'mac', 'ffmpeg');

  it.skipIf(!fs.existsSync(ffmpeg))('is read with the bundled ffprobe, without a shell or PATH', async () => {
    const file = path.join(media, 'quote " $(touch pwned).mp4');
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:duration=2', file]);
    vi.stubEnv('PATH', '/nowhere');

    await indexer.indexFile(file);
    vi.unstubAllEnvs();

    expect(db.getMediaItems()).toMatchObject([{ duration: 2, videoResolution: '64x64' }]);
  });
});

describe('upgrade from the old "ytd" app', () => {
  it('imports the old library and playlists once', async () => {
    write('a.mp4');
    // Build an old-style database using the app's own schema
    db.upsertLibraryItem({ videoId: 'abcdefghijk', title: 'Old video', url: 'u', filePath: 'a.mp4', fileSize: 4 });
    db.createLocalPlaylist('Old list');
    const legacy = path.join(root, 'ytd', 'ytd.db');
    fs.mkdirSync(path.dirname(legacy));
    await db.getDb().backup(legacy);
    db.getDb().close();

    fs.rmSync(env.userData, { recursive: true, force: true });
    // The new app starts with a playlist of its own: repair already ran once
    // without the old database, so put it aside for the first start
    fs.renameSync(legacy, legacy + '.aside');
    await load();
    db.createLocalPlaylist('New list');
    db.getDb().prepare("DELETE FROM app_settings WHERE key = 'library_repair_v1'").run();
    db.getDb().close();
    fs.renameSync(legacy + '.aside', legacy);
    await load();

    expect(db.getMediaItems()).toMatchObject([{ youtubeVideoId: 'abcdefghijk', title: 'Old video', filePath: path.join(media, 'a.mp4') }]);
    expect(db.getLocalPlaylists().map((p) => p.name).sort()).toEqual(['New list', 'Old list']);
    expect(db.getSetting('output_dir')).toBe(media);

    db.getDb().close();
    await load();
    expect(db.getLocalPlaylists()).toHaveLength(2);
    expect(new Database(legacy, { readonly: true }).prepare('SELECT COUNT(*) AS n FROM library').get()).toEqual({ n: 1 });
  });
});
