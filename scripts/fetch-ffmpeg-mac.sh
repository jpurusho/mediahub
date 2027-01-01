#!/bin/bash
# Static arm64 ffmpeg + ffprobe 7.0, taken from our own v2.0.0 release and pinned
# by checksum (the original host, osxexperts.net, stopped resolving).
set -euo pipefail

DEST="${1:?usage: fetch-ffmpeg-mac.sh <dest-dir>}"
URL="https://github.com/jpurusho/mediahub/releases/download/v2.0.0/MediaHub-2.0.0-arm64-mac.zip"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

curl -L --fail --retry 3 "$URL" -o "$TMP/app.zip"
unzip -q -j "$TMP/app.zip" 'MediaHub.app/Contents/Resources/bin/ffmpeg' 'MediaHub.app/Contents/Resources/bin/ffprobe' -d "$TMP/out"
(cd "$TMP/out" && shasum -a 256 -c - <<SUMS
326895b16940f238d76e902fc71150f10c388c281985756f9850ff800a2f1499  ffmpeg
307e09bc01bd72bde5f441a1a6df68769da3b2b6e431accfbfc9cf3893ad00c4  ffprobe
SUMS
)
mkdir -p "$DEST"
mv -f "$TMP/out/ffmpeg" "$TMP/out/ffprobe" "$DEST/"
chmod +x "$DEST/ffmpeg" "$DEST/ffprobe"
