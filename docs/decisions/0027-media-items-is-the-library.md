# media_items is the source of truth for the Library page

## Context
Downloads were written to `library`/`downloads` while the UI read `media_items`, so
they were invisible or showed up as anonymous local files. Folder rescan deleted and
re-inserted rows, losing YouTube metadata and playlist entries. The ytd -> MediaHub
rename left the old database behind.

## Decision
- A finished download is also upserted into `media_items`, one entry per video.
- Rescan is incremental; rows are removed only when the file is gone and the folder is reachable.
- One-time startup repair (`library_repair_v1`): additive import of `../ytd/ytd.db`, then backfill.
- Download file names include `[video id]`; the final path comes from `yt-dlp --print after_move`,
  never from "newest file in the folder". Ambiguous title matches are left unmatched.

## Consequences
- Re-downloading a video repoints its entry; the older file reappears as a local file on rescan.
- `library` is still written (transcripts have a foreign key to it). Merging the two tables is open work.
- Bundled yt-dlp is fixed at build time and goes stale as YouTube changes.
