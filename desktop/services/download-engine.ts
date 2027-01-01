import { spawn, ChildProcess, execSync } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';
import { getYtDlpPath, getFfmpegPath, getQjsPath } from './tool-paths';
import { getSetting, getOutputDir } from './database';
import { buildDownloadArgs, FILE_MARKER } from './ytdlp-args';
import { logger } from './logger';
import type { QueueItem, FormatInfo } from '../../shared/types';

export interface DownloadJob {
  queueId: number;
  process: ChildProcess;
  status: 'downloading' | 'paused';
}

interface ProgressData {
  progress: number;
  speed: string;
  eta: string;
  downloadedBytes: number;
  totalBytes: number;
}

const NON_DOWNLOADABLE_ERRORS: Array<{ pattern: RegExp; message: string }> = [
  { pattern: /Video unavailable/, message: 'This video is unavailable (deleted or private)' },
  { pattern: /Sign in to confirm your age/, message: 'Age-restricted video — requires authentication' },
  { pattern: /members.only/i, message: 'This is a members-only video' },
  { pattern: /This live event will begin/, message: 'This is an upcoming live stream, not yet available' },
  { pattern: /Premieres in/, message: 'This video has not premiered yet' },
  { pattern: /DRM/i, message: 'This video is DRM-protected and cannot be downloaded' },
  { pattern: /copyright/i, message: 'This video is blocked due to copyright' },
  { pattern: /geo.restricted|not available in your country/i, message: 'This video is geo-restricted in your region' },
  { pattern: /Private video/i, message: 'This is a private video' },
  { pattern: /This video has been removed/i, message: 'This video has been removed' },
  { pattern: /HTTP Error 403/i, message: 'Access denied — video may require authentication' },
  { pattern: /HTTP Error 404/i, message: 'Video not found' },
  { pattern: /Requested format is not available/i, message: 'No compatible format found — try enabling browser cookies in Settings, or try a different resolution' },
];

export class DownloadEngine {
  private activeJobs: Map<number, DownloadJob> = new Map();
  private onProgress: ((queueId: number, data: ProgressData) => void) | null = null;
  private onComplete: ((queueId: number, filePath: string, fileSize: number) => void) | null = null;
  private onError: ((queueId: number, error: string) => void) | null = null;

  setCallbacks(callbacks: {
    onProgress: (queueId: number, data: ProgressData) => void;
    onComplete: (queueId: number, filePath: string, fileSize: number) => void;
    onError: (queueId: number, error: string) => void;
  }): void {
    this.onProgress = callbacks.onProgress;
    this.onComplete = callbacks.onComplete;
    this.onError = callbacks.onError;
  }

  startDownload(item: QueueItem): void {
    const outputDir = getOutputDir();
    if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

    const args = this.buildCommand(item, outputDir);
    const ytDlpPath = getYtDlpPath();

    console.log(`[download] Command: ${ytDlpPath} ${args.join(' ')}`);

    const proc = spawn(ytDlpPath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
      env: {
        ...process.env,
        PATH: [
          '/opt/homebrew/bin', '/usr/local/bin',
          '/usr/bin', '/bin', '/usr/sbin', '/sbin',
          process.env.PATH || '',
        ].join(':'),
      },
    });

    const job: DownloadJob = { queueId: item.id, process: proc, status: 'downloading' };
    this.activeJobs.set(item.id, job);

    let stderrBuffer = '';
    let stdoutRest = '';
    let outputFilePath = '';

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (trimmed.startsWith(FILE_MARKER)) {
        outputFilePath = trimmed.slice(FILE_MARKER.length);
        return;
      }

      const progressMatch = trimmed.match(/^\[download\]\s+(\d+\.?\d*)%/);
      if (progressMatch) {
        this.onProgress?.(item.id, {
          progress: parseFloat(progressMatch[1]),
          speed: trimmed.match(/at\s+(\S+)/)?.[1] || '',
          eta: trimmed.match(/ETA\s+(\S+)/)?.[1] || '',
          downloadedBytes: 0,
          totalBytes: 0,
        });
      }
    };

    proc.stdout?.setEncoding('utf8');
    proc.stdout?.on('data', (data: string) => {
      // A chunk can end mid-line
      const lines = (stdoutRest + data).split('\n');
      stdoutRest = lines.pop() || '';
      lines.forEach(handleLine);
    });

    proc.stderr?.on('data', (data: Buffer) => {
      stderrBuffer += data.toString();
    });

    proc.on('close', (code) => {
      this.activeJobs.delete(item.id);
      handleLine(stdoutRest);

      if (code !== 0) {
        console.error(`[download] yt-dlp exited with code ${code} for queue ${item.id}:\n${stderrBuffer}`);
        this.onError?.(item.id, this.classifyError(stderrBuffer));
      } else if (!outputFilePath || !fs.existsSync(outputFilePath)) {
        // Never guess: picking another file would map this video to the wrong one
        logger.warn('Downloaded file could not be located', { outputFilePath, outputDir });
        this.onError?.(item.id, 'Download finished but the file could not be located');
      } else {
        this.onComplete?.(item.id, outputFilePath, fs.statSync(outputFilePath).size);
      }
    });

    proc.on('error', (err) => {
      this.activeJobs.delete(item.id);
      this.onError?.(item.id, `Failed to start yt-dlp: ${err.message}`);
    });
  }

  /**
   * Get all child PIDs of a process on macOS/Linux using pgrep.
   * Returns the parent PID plus all descendant PIDs.
   */
  private getProcessTree(pid: number): number[] {
    const pids = [pid];
    try {
      // pgrep -P finds direct children; we recurse to find entire tree
      const output = execSync(`pgrep -P ${pid}`, { encoding: 'utf8', timeout: 3000 });
      const children = output.trim().split('\n').map(Number).filter(n => n > 0);
      for (const child of children) {
        pids.push(...this.getProcessTree(child));
      }
    } catch {
      // pgrep returns exit code 1 if no children found — that's fine
    }
    return pids;
  }

  /**
   * Send a signal to a process and all its children.
   * Uses the system `kill` command which is more reliable than Node's process.kill
   * on macOS, especially for process groups and SIGSTOP/SIGCONT.
   */
  private signalTree(pid: number, signal: string): boolean {
    const pids = this.getProcessTree(pid);
    try {
      // Use system kill command — more reliable than Node's process.kill for SIGSTOP
      execSync(`kill -${signal} ${pids.join(' ')}`, { timeout: 3000 });
      return true;
    } catch (error) {
      // Fallback: try each individually (process group might not exist)
      logger.debug('Process group signal failed, trying individual processes', { signal, pids });
      let success = false;
      for (const p of pids) {
        try {
          execSync(`kill -${signal} ${p}`, { timeout: 2000 });
          success = true;
        } catch {
          // Process may already be dead, ignore
        }
      }
      return success;
    }
  }

  pauseDownload(queueId: number): boolean {
    const job = this.activeJobs.get(queueId);
    if (!job || job.status !== 'downloading') return false;

    const pid = job.process.pid;
    if (!pid) return false;

    const success = this.signalTree(pid, 'STOP');
    if (success) {
      job.status = 'paused';
    }
    return success;
  }

  resumeDownload(queueId: number): boolean {
    const job = this.activeJobs.get(queueId);
    if (!job || job.status !== 'paused') return false;

    const pid = job.process.pid;
    if (!pid) return false;

    const success = this.signalTree(pid, 'CONT');
    if (success) {
      job.status = 'downloading';
    }
    return success;
  }

  cancelDownload(queueId: number): void {
    const job = this.activeJobs.get(queueId);
    if (!job) return;

    const pid = job.process.pid;
    if (!pid) {
      this.activeJobs.delete(queueId);
      return;
    }

    // If paused, resume first so the process can respond to TERM
    if (job.status === 'paused') {
      this.signalTree(pid, 'CONT');
    }

    // Kill entire process tree with SIGTERM, then SIGKILL as fallback
    const killed = this.signalTree(pid, 'TERM');
    if (!killed) {
      try {
        job.process.kill('SIGKILL');
      } catch {
        // Process already dead, ignore
      }
    }

    // Give a moment then force-kill any stragglers
    setTimeout(() => {
      try {
        const remaining = this.getProcessTree(pid);
        if (remaining.length > 0) {
          execSync(`kill -9 ${remaining.join(' ')}`, { timeout: 2000 });
        }
      } catch {
        // Processes already dead, ignore
      }
    }, 500);

    this.activeJobs.delete(queueId);
  }

  isActive(queueId: number): boolean {
    return this.activeJobs.has(queueId);
  }

  getActiveCount(): number {
    return this.activeJobs.size;
  }

  private buildCommand(item: QueueItem, outputDir: string): string[] {
    const args = buildDownloadArgs(item, outputDir);

    // Tell yt-dlp where ffmpeg is
    const ffmpegPath = getFfmpegPath();
    const ffmpegDir = path.dirname(ffmpegPath);
    args.push('--ffmpeg-location', ffmpegDir);

    // Tell yt-dlp where quickjs is (required for YouTube format decryption)
    const qjsPath = getQjsPath();
    if (qjsPath) {
      args.push('--js-runtimes', `quickjs:${qjsPath}`);
    }

    // Anti-bot measures: User-Agent + referer
    // Mimic a real browser to avoid YouTube 403 errors
    args.push('--user-agent', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
    args.push('--add-header', 'Referer:https://www.youtube.com');
    args.push('--add-header', 'Accept-Language:en-US,en;q=0.9');

    // Browser cookies for authenticated downloads
    // Note: Requires Full Disk Access permission on macOS
    // Disabled by default - enable in Settings only after granting Full Disk Access
    const useCookies = getSetting('use_browser_cookies');
    const cookieBrowser = getSetting('cookie_browser') || 'safari';

    // Only use cookies if explicitly enabled (requires Full Disk Access)
    if (useCookies === 'true') {
      args.push('--cookies-from-browser', cookieBrowser);
      args.push('--compat-options', 'no-youtube-unavailable-videos');
    }

    args.push(item.url);
    return args;
  }

  private classifyError(stderr: string): string {
    for (const { pattern, message } of NON_DOWNLOADABLE_ERRORS) {
      if (pattern.test(stderr)) return message;
    }
    if (/ffmpeg exited with code/i.test(stderr)) {
      return 'ffmpeg failed while processing the video. If downloading a segment, try a slightly different start/end time, or retry the download.';
    }
    // Return last meaningful line from stderr
    const lines = stderr.trim().split('\n').filter(l => l.trim());
    const lastLine = lines[lines.length - 1] || 'Unknown error';
    return lastLine.replace(/^ERROR:\s*/i, '');
  }
}

export async function getAvailableFormats(url: string): Promise<FormatInfo[]> {
  const ytDlpPath = getYtDlpPath();
  const qjsPath = getQjsPath();
  const args = ['--dump-json', '--no-download'];
  if (qjsPath) args.push('--js-runtimes', `quickjs:${qjsPath}`);
  args.push(url);

  return new Promise((resolve, reject) => {
    const proc = spawn(ytDlpPath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PATH: [
          '/opt/homebrew/bin', '/usr/local/bin',
          '/usr/bin', '/bin', '/usr/sbin', '/sbin',
          process.env.PATH || '',
        ].join(':'),
      },
    });

    let stdout = '';
    let stderr = '';

    proc.stdout?.on('data', (data: Buffer) => { stdout += data.toString(); });
    proc.stderr?.on('data', (data: Buffer) => { stderr += data.toString(); });

    proc.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || 'Failed to get video formats'));
        return;
      }

      try {
        const info = JSON.parse(stdout);
        const formats: FormatInfo[] = (info.formats || [])
          .filter((f: any) => f.vcodec !== 'none' || f.acodec !== 'none')
          .map((f: any) => ({
            formatId: f.format_id || '',
            ext: f.ext || '',
            resolution: f.resolution || (f.height ? `${f.height}p` : 'audio'),
            fps: f.fps || 0,
            vcodec: f.vcodec || 'none',
            acodec: f.acodec || 'none',
            filesize: f.filesize || f.filesize_approx || null,
            qualityLabel: f.format_note || f.resolution || '',
          }));

        // Deduplicate by resolution and return unique options
        const seen = new Set<string>();
        const unique = formats.filter((f: FormatInfo) => {
          const key = `${f.resolution}-${f.ext}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });

        resolve(unique);
      } catch (err) {
        reject(new Error('Failed to parse video format information'));
      }
    });

    proc.on('error', (err) => {
      reject(new Error(`Failed to run yt-dlp: ${err.message}`));
    });

    setTimeout(() => {
      proc.kill();
      reject(new Error('Format detection timed out'));
    }, 30000);
  });
}
