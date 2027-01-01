#!/bin/bash
set -e

echo "=== Downloading bundled binaries for ytd ==="

PLATFORM=$(uname -s | tr '[:upper:]' '[:lower:]')
ARCH=$(uname -m)

if [ "$PLATFORM" = "darwin" ]; then
  BIN_DIR="bin/mac"
elif [ "$PLATFORM" = "linux" ]; then
  BIN_DIR="bin/linux"
else
  echo "Unsupported platform: $PLATFORM"
  exit 1
fi

mkdir -p "$BIN_DIR"

# ─── yt-dlp ─────────────────────────────────────────────────────────────────
# yt-dlp_macos is a universal binary (works on both x64 and arm64)

echo "Downloading yt-dlp..."
if [ "$PLATFORM" = "darwin" ]; then
  curl -L --fail "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos" -o "$BIN_DIR/yt-dlp"
elif [ "$PLATFORM" = "linux" ]; then
  curl -L --fail "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux" -o "$BIN_DIR/yt-dlp"
fi
chmod +x "$BIN_DIR/yt-dlp"
echo "  yt-dlp: $("$BIN_DIR/yt-dlp" --version)"

# ─── ffmpeg ──────────────────────────────────────────────────────────────────
# macOS: arm64 build for Apple Silicon

echo "Downloading ffmpeg..."
if [ "$PLATFORM" = "darwin" ]; then
  bash "$(dirname "$0")/fetch-ffmpeg-mac.sh" "$BIN_DIR"

elif [ "$PLATFORM" = "linux" ]; then
  FFMPEG_URL="https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz"
  if [ "$ARCH" = "aarch64" ]; then
    FFMPEG_URL="https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-arm64-static.tar.xz"
  fi
  curl -L --fail "$FFMPEG_URL" -o /tmp/ffmpeg.tar.xz
  tar xf /tmp/ffmpeg.tar.xz -C /tmp/
  cp /tmp/ffmpeg-*-static/ffmpeg "$BIN_DIR/"
  cp /tmp/ffmpeg-*-static/ffprobe "$BIN_DIR/"
  rm -rf /tmp/ffmpeg.tar.xz /tmp/ffmpeg-*-static
fi

chmod +x "$BIN_DIR/ffmpeg" 2>/dev/null || true
chmod +x "$BIN_DIR/ffprobe" 2>/dev/null || true

echo "  ffmpeg: $("$BIN_DIR/ffmpeg" -version 2>&1 | head -1 || echo 'installed')"
echo "  arch: $(file "$BIN_DIR/ffmpeg" 2>/dev/null | grep -o 'arm64\|x86_64' || echo 'unknown')"

# ─── quickjs ────────────────────────────────────────────────────────────────
# Lightweight JS runtime (~700KB) needed by yt-dlp for YouTube format decryption

echo "Installing quickjs..."
if [ "$PLATFORM" = "darwin" ]; then
  if command -v brew &>/dev/null; then
    brew install quickjs 2>/dev/null || true
    QJS_PATH="$(realpath "$(brew --prefix)/bin/qjs" 2>/dev/null || echo "")"
    if [ -n "$QJS_PATH" ] && [ -f "$QJS_PATH" ]; then
      cp "$QJS_PATH" "$BIN_DIR/qjs"
    fi
  fi
elif [ "$PLATFORM" = "linux" ]; then
  # Build from source for linux if needed
  if command -v apt-get &>/dev/null; then
    sudo apt-get install -y quickjs 2>/dev/null || true
    QJS_PATH="$(which qjs 2>/dev/null || echo "")"
    if [ -n "$QJS_PATH" ]; then
      cp "$QJS_PATH" "$BIN_DIR/qjs"
    fi
  fi
fi

if [ -f "$BIN_DIR/qjs" ]; then
  chmod +x "$BIN_DIR/qjs"
  echo "  quickjs: $("$BIN_DIR/qjs" --help 2>&1 | head -1 || echo 'installed')"
else
  echo "  WARNING: quickjs not installed — some YouTube downloads may fail"
fi

echo ""
echo "=== Done! Binaries saved to $BIN_DIR ==="
ls -la "$BIN_DIR"
