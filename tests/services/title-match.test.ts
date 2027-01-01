import { describe, it, expect } from 'vitest';
import { findFileForVideo } from '../../desktop/services/title-match';

const id = 'abcdefghijk';

describe('findFileForVideo', () => {
  it('prefers the video ID', () => {
    expect(findFileForVideo(['/d/My video.mp4', `/d/Renamed [${id}].mp4`], id, 'My video')).toBe(`/d/Renamed [${id}].mp4`);
  });

  it('matches non-Latin titles instead of taking the first file', () => {
    expect(findFileForVideo(['/d/other.mp4', '/d/机器学习.mp4'], id, '机器学习')).toBe('/d/机器学习.mp4');
    expect(findFileForVideo(['/d/other.mp4'], id, '机器学习')).toBeUndefined();
    expect(findFileForVideo(['/d/other.mp4'], id, '???')).toBeUndefined();
  });

  it('tolerates the characters yt-dlp substitutes', () => {
    expect(findFileForVideo(['/d/What is it？ A： test.mp4'], id, 'What is it? A: test')).toBe('/d/What is it？ A： test.mp4');
  });

  it('does not confuse titles that share a long prefix', () => {
    const title = 'A very long series title about something - Part';
    expect(findFileForVideo([`/d/${title} 1.mp4`], id, `${title} 2`)).toBeUndefined();
  });

  it('accepts a truncated file name', () => {
    const title = 'A very long series title about something - Part 2';
    expect(findFileForVideo([`/d/${title.slice(0, 40)}.mp4`], id, title)).toBe(`/d/${title.slice(0, 40)}.mp4`);
  });
});
