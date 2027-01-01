import * as path from 'path';

/** Unicode-aware: keeps letters/digits of every script, so CJK/Cyrillic titles survive. */
export function normaliseTitle(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

const MIN_TRUNCATED_LENGTH = 30;

/**
 * Find the file belonging to a downloaded video. Returns undefined rather than
 * guessing when the answer is ambiguous - a wrong mapping is worse than none.
 */
export function findFileForVideo(files: string[], videoId: string, title: string): string | undefined {
  const stem = (f: string) => path.basename(f, path.extname(f));

  const byId = files.filter((f) => stem(f).includes(`[${videoId}]`));
  if (byId.length > 0) return byId.length === 1 ? byId[0] : undefined;

  const wanted = normaliseTitle(title);
  if (!wanted) return undefined;

  // Files tagged with another video's ID never match by title
  const untagged = files.filter((f) => !/\[[A-Za-z0-9_-]{11}\]/.test(stem(f)));

  const exact = untagged.filter((f) => normaliseTitle(stem(f)) === wanted);
  if (exact.length > 0) return exact.length === 1 ? exact[0] : undefined;

  // Long titles get truncated on disk
  const truncated = untagged.filter((f) => {
    const base = normaliseTitle(stem(f));
    return base.length >= MIN_TRUNCATED_LENGTH && wanted.startsWith(base);
  });
  return truncated.length === 1 ? truncated[0] : undefined;
}
