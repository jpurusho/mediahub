import React, { useState, useEffect, useRef } from 'react';
import { Box, IconButton, Typography, Slider, Alert, Button, Tooltip } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PauseIcon from '@mui/icons-material/Pause';
import VolumeUpIcon from '@mui/icons-material/VolumeUp';
import VolumeOffIcon from '@mui/icons-material/VolumeOff';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import SubtitlesIcon from '@mui/icons-material/Subtitles';
import SubtitlesOffIcon from '@mui/icons-material/SubtitlesOff';
import TranscriptButton from '../TranscriptButton/TranscriptButton';
import TranscriptViewer from '../TranscriptViewer/TranscriptViewer';
import type { DownloadRecord, LibraryItem, Transcript } from '@shared/types';

interface Props {
  open: boolean;
  record: DownloadRecord | LibraryItem | null;
  onClose: () => void;
}

// What Chromium can usually decode; the <video> onError handler covers the rest
const AUDIO_FORMATS = new Set(['mp3', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wav']);
const PLAYABLE_FORMATS = new Set(['mp4', 'm4v', 'mov', 'mkv', 'webm', ...AUDIO_FORMATS]);

function canPlayInline(format: string): boolean {
  return PLAYABLE_FORMATS.has(format.toLowerCase());
}

function formatTime(seconds: number): string {
  if (!isFinite(seconds) || isNaN(seconds)) return '0:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function VideoPlayer({ open, record, onClose }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [videoUrl, setVideoUrl] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const seekingRef = useRef(false); // Use ref instead of state for synchronous updates
  const [position, setPosition] = useState({ x: 16, y: 16 });
  const [size, setSize] = useState({ w: 560, h: 600 });
  const dragging = useRef(false);
  const resizing = useRef<string | null>(null);
  const dragStart = useRef({ mx: 0, my: 0, x: 0, y: 0, w: 0, h: 0 });
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [showTranscript, setShowTranscript] = useState(() => {
    // Load user preference from localStorage, default to true
    const saved = localStorage.getItem('ytd_showTranscript');
    return saved !== null ? saved === 'true' : true;
  });
  const [transcriptHeight, setTranscriptHeight] = useState(200);
  const [isDraggingDivider, setIsDraggingDivider] = useState(false);
  const dividerStartY = useRef(0);
  const dividerStartHeight = useRef(0);

  // The file on disk is authoritative: a merge can yield another container than requested
  const recordFormat = record?.filePath?.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() || record?.format || 'mp4';
  const isPlayable = record ? canPlayInline(recordFormat) : false;
  const isAudioOnly = AUDIO_FORMATS.has(recordFormat);

  useEffect(() => {
    if (open && record?.filePath) {
      setLoading(true);
      setError('');
      setVideoUrl('');
      setPlaying(false);
      setCurrentTime(0);
      setDuration(0);

      window.api.app.getVideoFileUrl(record.filePath).then((result) => {
        if (result.error) {
          setError(result.error);
          setLoading(false);
        } else if (result.url) {
          if (!isPlayable) {
            setError(`Cannot play .${recordFormat} files inline. Use "Open in system player" instead.`);
            setLoading(false);
          } else {
            setVideoUrl(result.url);
            setLoading(false);
          }
        }
      });

      // Load existing transcript if available
      const videoId = (record as any).videoId || (record as any).id;
      if (videoId) {
        window.api.transcripts.get(videoId).then((existingTranscript) => {
          if (existingTranscript && existingTranscript.status === 'completed') {
            console.log('[VideoPlayer] Loaded existing transcript:', videoId, existingTranscript);
            setTranscript(existingTranscript);
            // Respect user's saved preference
            const savedPref = localStorage.getItem('ytd_showTranscript');
            setShowTranscript(savedPref !== null ? savedPref === 'true' : true);
          }
        }).catch((err) => {
          console.log('[VideoPlayer] No transcript found:', videoId, err);
        });
      }
    } else {
      setVideoUrl('');
      setError('');
      setTranscript(null);
      setShowTranscript(false);
    }
  }, [open, record]);

  async function togglePlay() {
    const el = videoRef.current;
    if (!el) return;

    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      try {
        await el.play();
        setPlaying(true);
      } catch (err) {
        console.error('Video play failed:', err);
        setError(`Playback failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
        setPlaying(false);
      }
    }
  }

  function handleTimeUpdate() {
    const el = videoRef.current;
    if (!el) return;

    if (seekingRef.current) {
      console.log('[TimeUpdate] BLOCKED - seeking in progress, video at:', el.currentTime);
      return;
    }

    console.log('[TimeUpdate] Updating UI time to:', el.currentTime);
    setCurrentTime(el.currentTime);
  }

  function handleLoadedMetadata() {
    const el = videoRef.current;
    if (el) {
      console.log('[LoadedMetadata] Duration:', el.duration);
      setDuration(el.duration);
    }
  }

  function handleSeeked() {
    const el = videoRef.current;
    console.log('[Seeked] Seek complete! Video now at:', el?.currentTime, '- Clearing seeking flag');
    seekingRef.current = false;
  }

  function handleSeekChange(_: any, value: number | number[]) {
    const newTime = Array.isArray(value) ? value[0] : value;
    console.log('[SeekChange] User dragging to:', newTime, '- Setting seeking flag');
    seekingRef.current = true;
    setCurrentTime(newTime);
  }

  function handleSeekCommit(_: any, value: number | number[]) {
    const el = videoRef.current;
    if (!el) {
      console.error('[SeekCommit] No video element!');
      seekingRef.current = false;
      return;
    }

    const newTime = Array.isArray(value) ? value[0] : value;
    const wasPlaying = !el.paused;

    console.log('[SeekCommit] Committing seek to:', newTime, '| Was playing:', wasPlaying, '| Current pos:', el.currentTime, '| Ready state:', el.readyState, '| Duration:', el.duration, '| Seekable:', el.seekable.length > 0 ? `${el.seekable.start(0)} - ${el.seekable.end(0)}` : 'none');

    // Check if video is ready for seeking
    if (el.readyState < 2) {
      console.error('[SeekCommit] Video not ready for seeking! readyState:', el.readyState);
      seekingRef.current = false;
      return;
    }

    // Clamp to seekable range
    const clampedTime = Math.max(0, Math.min(newTime, el.duration || 0));
    console.log('[SeekCommit] Clamped time:', clampedTime);

    seekingRef.current = true;
    el.currentTime = clampedTime;

    console.log('[SeekCommit] After setting currentTime:', el.currentTime, '| seeking property:', el.seeking);

    if (wasPlaying) {
      el.play().catch((err) => {
        console.error('[SeekCommit] Resume play failed:', err);
      });
    }
  }

  function toggleMute() {
    const newMuted = !muted;
    setMuted(newMuted);
    if (videoRef.current) videoRef.current.muted = newMuted;
  }

  function openInSystem() {
    if (record?.filePath) window.api.app.openInSystemPlayer(record.filePath);
  }

  function showInFinder() {
    if (record?.filePath) window.api.app.showInFinder(record.filePath);
  }

  function handleDividerDragStart(e: React.MouseEvent) {
    e.preventDefault();
    setIsDraggingDivider(true);
    dividerStartY.current = e.clientY;
    dividerStartHeight.current = transcriptHeight;

    function onMove(ev: MouseEvent) {
      const dy = ev.clientY - dividerStartY.current;
      const newHeight = Math.max(150, Math.min(600, dividerStartHeight.current - dy));
      setTranscriptHeight(newHeight);
    }

    function onUp() {
      setIsDraggingDivider(false);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    }

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  function handleDragStart(e: React.MouseEvent) {
    e.preventDefault();
    dragging.current = true;
    dragStart.current = { mx: e.clientX, my: e.clientY, x: position.x, y: position.y, w: size.w, h: size.h };

    function onMove(ev: MouseEvent) {
      if (!dragging.current) return;
      const dx = ev.clientX - dragStart.current.mx;
      const dy = ev.clientY - dragStart.current.my;
      setPosition({
        x: Math.max(0, dragStart.current.x - dx),
        y: Math.max(0, dragStart.current.y - dy),
      });
    }
    function onUp() {
      dragging.current = false;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  function handleResizeStart(e: React.MouseEvent, corner: string) {
    e.preventDefault();
    e.stopPropagation();
    resizing.current = corner;
    dragStart.current = { mx: e.clientX, my: e.clientY, x: position.x, y: position.y, w: size.w, h: size.h };

    function onMove(ev: MouseEvent) {
      if (!resizing.current) return;
      const dx = ev.clientX - dragStart.current.mx;
      const dy = ev.clientY - dragStart.current.my;
      const c = resizing.current;

      let newW = dragStart.current.w;
      let newH = dragStart.current.h;
      let newX = dragStart.current.x;
      let newY = dragStart.current.y;

      if (c.includes('l')) { newW = Math.max(320, dragStart.current.w - dx); newX = dragStart.current.x + (dragStart.current.w - newW); }
      if (c.includes('r')) { newW = Math.max(320, dragStart.current.w + dx); }
      if (c.includes('b')) { newY = Math.max(0, dragStart.current.y - dy); newH = Math.max(200, dragStart.current.h + dy); }
      if (c.includes('t')) { newH = Math.max(200, dragStart.current.h - dy); }

      setSize({ w: Math.min(newW, 900), h: Math.min(newH, 700) });
      setPosition({ x: Math.max(0, newX), y: Math.max(0, newY) });
    }
    function onUp() {
      resizing.current = null;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  if (!open) return null;

  return (
    <Box
      sx={{
        position: 'fixed',
        bottom: position.y,
        right: position.x,
        width: size.w,
        height: size.h,
        zIndex: 1300,
        borderRadius: 2,
        overflow: 'hidden',
        boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
        border: '1px solid',
        borderColor: 'divider',
        bgcolor: 'background.paper',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Resize corners */}
      <Box onMouseDown={(e) => handleResizeStart(e, 'tl')} sx={{ position: 'absolute', width: 12, height: 12, top: 0, left: 0, cursor: 'nw-resize', zIndex: 3 }} />
      <Box onMouseDown={(e) => handleResizeStart(e, 'tr')} sx={{ position: 'absolute', width: 12, height: 12, top: 0, right: 0, cursor: 'ne-resize', zIndex: 3 }} />
      <Box onMouseDown={(e) => handleResizeStart(e, 'bl')} sx={{ position: 'absolute', width: 12, height: 12, bottom: 0, left: 0, cursor: 'sw-resize', zIndex: 3 }} />
      <Box onMouseDown={(e) => handleResizeStart(e, 'br')} sx={{ position: 'absolute', width: 12, height: 12, bottom: 0, right: 0, cursor: 'se-resize', zIndex: 3 }} />

      {/* Resize edges */}
      <Box onMouseDown={(e) => handleResizeStart(e, 'l')} sx={{ position: 'absolute', top: 12, bottom: 12, left: 0, width: 5, cursor: 'ew-resize', zIndex: 2 }} />
      <Box onMouseDown={(e) => handleResizeStart(e, 'r')} sx={{ position: 'absolute', top: 12, bottom: 12, right: 0, width: 5, cursor: 'ew-resize', zIndex: 2 }} />
      <Box onMouseDown={(e) => handleResizeStart(e, 't')} sx={{ position: 'absolute', top: 0, left: 12, right: 12, height: 5, cursor: 'ns-resize', zIndex: 2 }} />
      <Box onMouseDown={(e) => handleResizeStart(e, 'b')} sx={{ position: 'absolute', bottom: 0, left: 12, right: 12, height: 5, cursor: 'ns-resize', zIndex: 2 }} />

      {/* Title bar — drag to move */}
      <Box
        onMouseDown={handleDragStart}
        sx={{
          px: 1.5, py: 0.75, display: 'flex', alignItems: 'center', gap: 0.5,
          borderBottom: '1px solid', borderColor: 'divider', bgcolor: 'background.default',
          cursor: 'move', userSelect: 'none', flexShrink: 0,
        }}
      >
        <DragIndicatorIcon sx={{ fontSize: 14, color: 'text.secondary' }} />
        <Typography variant="caption" fontWeight={500} noWrap flex={1}>
          {record?.title || 'Player'}
        </Typography>
        {record?.videoId && (
          <Box onClick={(e) => e.stopPropagation()} display="flex" alignItems="center" gap={0.5}>
            <TranscriptButton
              videoId={record.videoId}
              size="small"
              onComplete={(t) => {
                setTranscript(t);
                setShowTranscript(true);
                localStorage.setItem('ytd_showTranscript', 'true');
              }}
            />
            {transcript && (
              <Tooltip title={showTranscript ? "Hide transcript" : "Show transcript"}>
                <IconButton
                  size="small"
                  onClick={(e) => {
                    e.stopPropagation();
                    const newValue = !showTranscript;
                    setShowTranscript(newValue);
                    localStorage.setItem('ytd_showTranscript', String(newValue));
                  }}
                  sx={{
                    color: showTranscript ? 'primary.main' : 'text.secondary',
                  }}
                >
                  {showTranscript ? (
                    <SubtitlesIcon sx={{ fontSize: 16 }} />
                  ) : (
                    <SubtitlesOffIcon sx={{ fontSize: 16 }} />
                  )}
                </IconButton>
              </Tooltip>
            )}
          </Box>
        )}
        <IconButton size="small" onClick={(e) => { e.stopPropagation(); openInSystem(); }} title="System player">
          <OpenInNewIcon sx={{ fontSize: 16 }} />
        </IconButton>
        <IconButton size="small" onClick={(e) => { e.stopPropagation(); showInFinder(); }} title="Finder">
          <FolderOpenIcon sx={{ fontSize: 16 }} />
        </IconButton>
        <IconButton size="small" onClick={(e) => { e.stopPropagation(); onClose(); }} title="Close">
          <CloseIcon sx={{ fontSize: 16 }} />
        </IconButton>
      </Box>

      {/* Error State */}
      {error && (
        <Box sx={{ p: 2 }}>
          <Alert severity="warning" sx={{ fontSize: '0.75rem' }}>{error}</Alert>
          <Button size="small" variant="outlined" startIcon={<OpenInNewIcon />} onClick={openInSystem} sx={{ mt: 1 }}>
            Open in System Player
          </Button>
        </Box>
      )}

      {/* Video/Audio Content */}
      {videoUrl && !error && (
        <>
          <Box sx={{ flex: 1, bgcolor: '#000', position: 'relative', minHeight: 0 }}>
            {isAudioOnly ? (
              <Box display="flex" alignItems="center" justifyContent="center" height="100%" flexDirection="column" gap={1}>
                {record?.thumbnailUrl && (
                  <img src={record.thumbnailUrl} alt="" style={{ width: 120, height: 68, objectFit: 'cover', borderRadius: 4 }} />
                )}
                <Typography color="#aaa" variant="caption">Audio</Typography>
                <audio
                  ref={videoRef as any}
                  src={videoUrl}
                  onTimeUpdate={handleTimeUpdate}
                  onLoadedMetadata={handleLoadedMetadata}
                  onSeeked={handleSeeked}
                  onEnded={() => setPlaying(false)}
                />
              </Box>
            ) : (
              <video
                ref={videoRef}
                src={videoUrl}
                style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
                onTimeUpdate={handleTimeUpdate}
                onLoadedMetadata={handleLoadedMetadata}
                onSeeked={handleSeeked}
                onEnded={() => setPlaying(false)}
                onError={(e) => {
                  const video = e.target as HTMLVideoElement;
                  const errorDetails = video.error ? {
                    code: video.error.code,
                    message: video.error.message,
                    // 1=ABORTED, 2=NETWORK, 3=DECODE, 4=SRC_NOT_SUPPORTED
                    type: ['', 'MEDIA_ERR_ABORTED', 'MEDIA_ERR_NETWORK', 'MEDIA_ERR_DECODE', 'MEDIA_ERR_SRC_NOT_SUPPORTED'][video.error.code]
                  } : 'Unknown';
                  console.error('Video error:', errorDetails, e);
                  setError(`Video playback error${video.error ? ` (${video.error.code}: ${['', 'Aborted', 'Network', 'Decode', 'Format not supported'][video.error.code]})` : ''}. Try opening in system player.`);
                  setPlaying(false);
                }}
                onClick={togglePlay}
              />
            )}
          </Box>

          {/* Controls */}
          <Box sx={{ px: 1.5, py: 1, display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
            <IconButton size="small" onClick={togglePlay} sx={{ p: 0.5 }}>
              {playing ? <PauseIcon sx={{ fontSize: 18 }} /> : <PlayArrowIcon sx={{ fontSize: 18 }} />}
            </IconButton>

            <Typography variant="caption" color="text.secondary" sx={{ minWidth: 35, fontSize: '0.7rem' }}>
              {formatTime(currentTime)}
            </Typography>

            <Slider
              value={currentTime}
              max={duration || 100}
              onChange={handleSeekChange}
              onChangeCommitted={handleSeekCommit}
              size="small"
              sx={{ flex: 1, '& .MuiSlider-thumb': { width: 10, height: 10 } }}
            />

            <Typography variant="caption" color="text.secondary" sx={{ minWidth: 35, fontSize: '0.7rem' }}>
              {formatTime(duration)}
            </Typography>

            <IconButton size="small" onClick={toggleMute} sx={{ p: 0.5 }}>
              {muted ? <VolumeOffIcon sx={{ fontSize: 16 }} /> : <VolumeUpIcon sx={{ fontSize: 16 }} />}
            </IconButton>
          </Box>

          {/* Transcript Section */}
          {transcript && showTranscript && record?.videoId && (
            <>
              {/* Draggable Divider */}
              <Box
                onMouseDown={handleDividerDragStart}
                sx={{
                  height: 8,
                  backgroundColor: isDraggingDivider ? 'primary.main' : 'divider',
                  cursor: 'ns-resize',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  transition: isDraggingDivider ? 'none' : 'background-color 0.2s',
                  '&:hover': {
                    backgroundColor: 'primary.main',
                  },
                }}
              >
                <Box
                  sx={{
                    width: 40,
                    height: 3,
                    backgroundColor: 'background.paper',
                    borderRadius: 1.5,
                  }}
                />
              </Box>

              {/* Transcript Panel */}
              <Box sx={{
                height: transcriptHeight,
                overflow: 'auto',
                flexShrink: 0,
              }}>
                <TranscriptViewer
                  videoId={record.videoId}
                  currentTime={currentTime}
                  onSeek={(time) => {
                    if (videoRef.current) {
                      seekingRef.current = true;
                      videoRef.current.currentTime = time;
                      setCurrentTime(time);
                    }
                  }}
                />
              </Box>
            </>
          )}

          {/* Media Info Footer */}
          {record && (
            <Box
              sx={{
                borderTop: '1px solid',
                borderColor: 'divider',
                bgcolor: 'background.paper',
                px: 2,
                py: 0.75,
                display: 'flex',
                alignItems: 'center',
                gap: 1.5,
                fontSize: '0.75rem',
                flexShrink: 0,
              }}
            >
              {/* Source Icon & Type */}
              <Box display="flex" alignItems="center" gap={0.5}>
                {(record as any).source === 'local' || !(record as any).url?.includes('youtube') ? (
                  <>
                    <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: 'success.main' }} />
                    <Typography variant="caption" fontWeight={600}>Local</Typography>
                  </>
                ) : (
                  <>
                    <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: '#FF0000' }} />
                    <Typography variant="caption" fontWeight={600}>YouTube</Typography>
                  </>
                )}
              </Box>

              <Box sx={{ width: 1, height: 14, bgcolor: 'divider' }} />

              {/* File Name */}
              {record.filePath && (
                <Typography variant="caption" noWrap sx={{ maxWidth: 250 }}>
                  {record.filePath.split('/').pop()}
                </Typography>
              )}

              {/* Format */}
              {record.format && (
                <>
                  <Typography variant="caption" color="text.secondary">
                    {record.format.toUpperCase()}
                  </Typography>
                </>
              )}

              {/* Resolution */}
              {(record as any).resolution && (
                <Typography variant="caption" color="text.secondary">
                  {(record as any).resolution}p
                </Typography>
              )}

              {/* File Size */}
              {record.fileSize > 0 && (
                <Typography variant="caption" color="text.secondary">
                  {record.fileSize >= 1_073_741_824
                    ? `${(record.fileSize / 1_073_741_824).toFixed(1)} GB`
                    : record.fileSize >= 1_048_576
                    ? `${(record.fileSize / 1_048_576).toFixed(0)} MB`
                    : `${(record.fileSize / 1024).toFixed(0)} KB`}
                </Typography>
              )}

              <Box sx={{ flex: 1 }} />

              {/* File Path (for local files) */}
              {record.filePath && (record as any).source === 'local' && (
                <Tooltip title={record.filePath}>
                  <IconButton
                    size="small"
                    onClick={() => {
                      navigator.clipboard.writeText(record.filePath!);
                    }}
                    sx={{ p: 0.5 }}
                  >
                    <Box display="flex" alignItems="center" gap={0.5}>
                      <FolderOpenIcon sx={{ fontSize: 12 }} />
                      <Typography variant="caption" sx={{ fontSize: '0.65rem' }}>Copy Path</Typography>
                    </Box>
                  </IconButton>
                </Tooltip>
              )}
            </Box>
          )}
        </>
      )}
    </Box>
  );
}
