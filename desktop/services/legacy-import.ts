import * as fs from 'fs';
import type Database from 'better-sqlite3';

export interface LegacyImportResult {
  library: number;
  downloads: number;
  playlists: number;
}

/**
 * Copy data from the pre-rename "ytd" database. Additive only: nothing already
 * in the current database is overwritten, and the old file is left in place.
 */
export function importLegacyData(db: Database.Database, legacyPath: string): LegacyImportResult | null {
  if (!fs.existsSync(legacyPath)) return null;

  const columns = (schema: string, table: string): string[] =>
    (db.prepare(`PRAGMA ${schema}.table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);

  const copy = (table: string, where = '', exclude: string[] = []): number => {
    const legacy = new Set(columns('legacy', table));
    const shared = columns('main', table).filter((c) => legacy.has(c) && !exclude.includes(c)).join(', ');
    if (!shared) return 0;
    return db.prepare(
      `INSERT OR IGNORE INTO main.${table} (${shared}) SELECT ${shared} FROM legacy.${table} ${where}`,
    ).run().changes;
  };

  const isEmpty = (table: string) =>
    (db.prepare(`SELECT COUNT(*) AS n FROM main.${table}`).get() as { n: number }).n === 0;

  // Playlists are matched by name; missing ones are added under new IDs
  const mergePlaylists = (): number => {
    const shared = (table: string, skip: string[]) => {
      const legacy = new Set(columns('legacy', table));
      return columns('main', table).filter((c) => legacy.has(c) && !skip.includes(c)).join(', ');
    };
    const listColumns = shared('local_playlists', ['id']);
    const itemColumns = shared('local_playlist_items', ['id', 'playlist_id']);
    if (!listColumns || !itemColumns) return 0;

    let added = 0;
    for (const old of db.prepare('SELECT id, name FROM legacy.local_playlists').all() as Array<{ id: number; name: string }>) {
      if (db.prepare('SELECT 1 FROM main.local_playlists WHERE name = ?').get(old.name)) continue;
      const newId = db.prepare(
        `INSERT INTO main.local_playlists (${listColumns}) SELECT ${listColumns} FROM legacy.local_playlists WHERE id = ?`,
      ).run(old.id).lastInsertRowid;
      db.prepare(
        `INSERT OR IGNORE INTO main.local_playlist_items (playlist_id, ${itemColumns}) SELECT ?, ${itemColumns} FROM legacy.local_playlist_items WHERE playlist_id = ?`,
      ).run(newId, old.id);
      added++;
    }
    return added;
  };

  db.prepare('ATTACH DATABASE ? AS legacy').run(legacyPath);
  try {
    return db.transaction(() => {
      copy('app_settings', "WHERE key != 'schema_version'");
      copy('auth_tokens');
      copy('user_info');
      const library = copy('library');
      // Auto-increment IDs would collide, so only fill tables that are still empty
      const downloads = isEmpty('downloads') ? copy('downloads') : 0;
      const playlists = mergePlaylists();
      if (isEmpty('transcripts')) copy('transcripts', 'WHERE video_id IN (SELECT video_id FROM main.library)', ['media_item_id']);
      return { library, downloads, playlists };
    })();
  } finally {
    db.exec('DETACH DATABASE legacy');
  }
}
