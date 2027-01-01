import * as path from 'path';

/** Prefix of the stdout line on which yt-dlp reports the final file path. */
export const FILE_MARKER = 'MEDIAHUB_FILE:';

/** yt-dlp's in-progress files, e.g. "name.f137.mp4" or "name.temp.mp4". */
export const INTERMEDIATE_FILE = /\.(f\d+(-\d+)?|temp)\.[a-z0-9]+$/i;

export interface YtDlpArgsInput {
  url: string;
  format: string;
  resolution?: string;
  startTime?: string;
  endTime?: string;
}

export function formatSelectionArgs(format: string, resolution?: string): string[] {
  if (format === 'mp3') return ['-x', '--audio-format', 'mp3', '--audio-quality', '0'];

  const h = resolution ? `[height<=${resolution}]` : '';
  // WebM only accepts VP8/VP9/AV1 + Opus/Vorbis. Mixing in H.264/AAC makes
  // yt-dlp silently produce an .mkv, which the built-in player is not offered.
  const selector = format === 'webm'
    ? `bestvideo[ext=webm]${h}+bestaudio[ext=webm]/best[ext=webm]${h}`
    : `bestvideo[vcodec^=avc1]${h}+bestaudio[acodec^=mp4a]/bestvideo[vcodec^=vp9]${h}+bestaudio/bestvideo${h}+bestaudio/best${h}/best`;

  return ['-f', selector, '--merge-output-format', format];
}

export function buildDownloadArgs(item: YtDlpArgsInput, outputDir: string): string[] {
  const isSegment = !!(item.startTime || item.endTime);

  // The video ID keeps two videos with the same title from sharing one file
  // (yt-dlp would report the second as "already downloaded").
  let name = '%(title).150B [%(id)s]';
  if (isSegment) {
    const tag = (s: string) => s.replace(/:/g, '.');
    name += ` [${tag(item.startTime || '0')}-${tag(item.endTime || 'end')}]`;
  }

  const args: string[] = [
    '--newline',
    '--no-colors',
    '--encoding', 'utf-8',
    // --print implies --quiet, so progress has to be re-enabled
    '--print', `after_move:${FILE_MARKER}%(filepath)s`,
    '--no-quiet',
    '--progress',
    // Segments overwrite intermediates and skip .part files; full downloads resume
    ...(isSegment ? ['--force-overwrites', '--no-part'] : ['--continue', '--no-overwrites']),
    '-o', path.join(outputDir, `${name}.%(ext)s`),
    ...formatSelectionArgs(item.format, item.resolution),
  ];

  if (isSegment) {
    args.push('--download-sections', `*${item.startTime || '0'}-${item.endTime || 'inf'}`);
    args.push('--postprocessor-args', 'ffmpeg:-y');
  }

  return args;
}
