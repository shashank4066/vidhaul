const express = require('express');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const { spawn, execSync } = require('child_process');

const app = express();
const PORT = process.env.PORT || 4000;

// Ensure downloads directory exists
const DOWNLOADS_DIR = path.join(__dirname, 'downloads');
if (!fs.existsSync(DOWNLOADS_DIR)) {
  fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
}

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

// Detect yt-dlp binary: prefer system-installed (Docker/Linux), fall back to bundled (Windows local dev)
function findYtDlp() {
  // Check system path first
  try {
    const systemPath = execSync('which yt-dlp 2>/dev/null || where yt-dlp 2>nul', { encoding: 'utf8' }).trim().split('\n')[0];
    if (systemPath && fs.existsSync(systemPath.trim())) return systemPath.trim();
  } catch {}

  // Fall back to bundled binary from youtube-dl-exec
  try {
    const { constants } = require('youtube-dl-exec');
    if (fs.existsSync(constants.YOUTUBE_DL_PATH)) return constants.YOUTUBE_DL_PATH;
  } catch {}

  return 'yt-dlp'; // hope it's in PATH
}

const YT_DLP_PATH = findYtDlp();
console.log(`📁 yt-dlp binary: ${YT_DLP_PATH}`);

// Detect ffmpeg directory (Windows local dev needs explicit path; Linux/Docker has it in PATH)
function findFfmpegDir() {
  // On Linux/Docker, ffmpeg is in PATH — no need for explicit dir
  try {
    execSync('ffmpeg -version', { stdio: 'ignore' });
    return null; // already in PATH, no --ffmpeg-location needed
  } catch {}

  // Windows: search common install locations
  const searchDirs = [
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links'),
    'C:\\ffmpeg\\bin',
    'C:\\ProgramData\\chocolatey\\bin',
  ];

  const wingetPkgs = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
  if (fs.existsSync(wingetPkgs)) {
    try {
      const pkgDirs = fs.readdirSync(wingetPkgs).filter(d => d.startsWith('Gyan.FFmpeg'));
      for (const pkg of pkgDirs) {
        const pkgPath = path.join(wingetPkgs, pkg);
        // Recursively find bin dir containing ffmpeg.exe
        const findBin = (dir) => {
          try {
            const entries = fs.readdirSync(dir, { withFileTypes: true });
            for (const e of entries) {
              if (e.isFile() && e.name.toLowerCase() === 'ffmpeg.exe') return dir;
              if (e.isDirectory()) {
                const found = findBin(path.join(dir, e.name));
                if (found) return found;
              }
            }
          } catch {}
          return null;
        };
        const binDir = findBin(pkgPath);
        if (binDir) searchDirs.unshift(binDir);
      }
    } catch {}
  }

  for (const dir of searchDirs) {
    if (fs.existsSync(path.join(dir, 'ffmpeg.exe'))) return dir;
  }
  return null;
}

const FFMPEG_DIR = findFfmpegDir();
console.log(`📦 FFmpeg: ${FFMPEG_DIR ? 'at ' + FFMPEG_DIR : 'in system PATH'}`);

// Build fresh PATH with ffmpeg (Windows only)
const freshPath = (() => {
  let p = process.env.Path || process.env.PATH || '';
  if (FFMPEG_DIR && !p.includes(FFMPEG_DIR)) {
    p = FFMPEG_DIR + (process.platform === 'win32' ? ';' : ':') + p;
  }
  return p;
})();

// Helper: sanitize URL to prevent command injection
function sanitizeUrl(url) {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  const ytRegex = /^https?:\/\/(www\.)?(youtube\.com|youtu\.be|m\.youtube\.com)\/.+$/i;
  if (!ytRegex.test(trimmed)) return null;
  return trimmed;
}

// Helper: strip playlist params from a URL to get just the video
function stripPlaylistParams(url) {
  try {
    const u = new URL(url);
    u.searchParams.delete('list');
    u.searchParams.delete('index');
    u.searchParams.delete('start_radio');
    return u.toString();
  } catch {
    return url;
  }
}

// Helper: run yt-dlp as spawned process and collect output
function runYtDlp(args, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(YT_DLP_PATH, args, {
      env: { ...process.env, Path: freshPath },
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (data) => { stdout += data.toString(); });
    proc.stderr.on('data', (data) => { stderr += data.toString(); });

    proc.on('close', (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr || `yt-dlp exited with code ${code}`));
    });

    proc.on('error', reject);

    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error('yt-dlp timed out'));
    }, timeoutMs);

    proc.on('close', () => clearTimeout(timer));
  });
}

// ============================================================
// API: Get video info (fast — skip download, just metadata)
// ============================================================
app.post('/api/info', async (req, res) => {
  try {
    let url = sanitizeUrl(req.body.url);
    if (!url) return res.status(400).json({ error: 'Invalid YouTube URL' });

    // Always strip playlist params for single-video info
    url = stripPlaylistParams(url);

    console.log(`[INFO] Fetching info for: ${url}`);
    const startTime = Date.now();

    const output = await runYtDlp([
      '--dump-json',
      '--no-playlist',
      '--no-warnings',
      '--no-check-certificates',
      '--skip-download',
      url,
    ], 60000);

    const info = JSON.parse(output);

    // Extract and group video formats
    const videoFormats = [];
    const seenQualities = new Set();

    const formats = (info.formats || [])
      .filter(f => f.vcodec !== 'none' && f.height)
      .sort((a, b) => (b.height || 0) - (a.height || 0));

    for (const f of formats) {
      const label = `${f.height}p`;
      if (!seenQualities.has(label)) {
        seenQualities.add(label);
        videoFormats.push({
          formatId: f.format_id,
          quality: label,
          height: f.height,
          ext: f.ext,
          filesize: f.filesize || f.filesize_approx || null,
          fps: f.fps || null,
          vcodec: f.vcodec,
          acodec: f.acodec,
          hasAudio: f.acodec !== 'none',
        });
      }
    }

    const audioFormats = [
      { format: 'mp3', label: 'MP3', quality: '128kbps' },
      { format: 'mp3', label: 'MP3 HD', quality: '320kbps' },
      { format: 'm4a', label: 'M4A (AAC)', quality: 'Best' },
      { format: 'wav', label: 'WAV', quality: 'Lossless' },
      { format: 'flac', label: 'FLAC', quality: 'Lossless' },
    ];

    const result = {
      id: info.id,
      title: info.title,
      thumbnail: info.thumbnail,
      duration: info.duration,
      durationString: info.duration_string,
      channel: info.channel || info.uploader,
      viewCount: info.view_count,
      uploadDate: info.upload_date,
      description: (info.description || '').substring(0, 300),
      videoFormats,
      audioFormats,
      isShort: (info.duration && info.duration <= 60) || url.includes('/shorts/'),
    };

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`[INFO] Found ${videoFormats.length} video formats for: ${info.title} (${elapsed}s)`);
    res.json(result);
  } catch (err) {
    console.error('[ERROR] Info fetch failed:', err.message);
    res.status(500).json({ error: 'Failed to fetch video information. ' + err.message });
  }
});

// ============================================================
// API: Get playlist info
// ============================================================
app.post('/api/playlist-info', async (req, res) => {
  try {
    const url = sanitizeUrl(req.body.url);
    if (!url) return res.status(400).json({ error: 'Invalid YouTube URL' });

    console.log(`[INFO] Fetching playlist info for: ${url}`);

    const output = await runYtDlp([
      '--dump-json',
      '--flat-playlist',
      '--no-warnings',
      '--no-check-certificates',
      url,
    ], 60000);

    const lines = output.trim().split('\n').filter(l => l.trim());
    const videos = lines.map((line, index) => {
      try {
        const entry = JSON.parse(line);
        return {
          id: entry.id,
          title: entry.title || `Video ${index + 1}`,
          url: entry.url || `https://www.youtube.com/watch?v=${entry.id}`,
          duration: entry.duration,
          thumbnail: entry.thumbnails?.[0]?.url || `https://i.ytimg.com/vi/${entry.id}/hqdefault.jpg`,
        };
      } catch { return null; }
    }).filter(Boolean);

    console.log(`[INFO] Found ${videos.length} videos in playlist`);
    res.json({ videos, count: videos.length });
  } catch (err) {
    console.error('[ERROR] Playlist info failed:', err.message);
    res.status(500).json({ error: 'Failed to fetch playlist information. ' + err.message });
  }
});

// ============================================================
// API: Download video — accepts title from frontend, no extra info call
// ============================================================
app.get('/api/download', async (req, res) => {
  try {
    let url = sanitizeUrl(req.query.url);
    if (!url) return res.status(400).json({ error: 'Invalid YouTube URL' });

    // Strip playlist params so yt-dlp doesn't try to download playlist
    url = stripPlaylistParams(url);

    const quality = req.query.quality || 'best';
    const height = parseInt(quality) || null;
    // Accept title from frontend to avoid a second --dump-json call
    const title = req.query.title || '';
    const safeTitle = (title || 'video').replace(/[<>:"/\\|?*]/g, '_').substring(0, 100);

    console.log(`[DOWNLOAD] Starting video download: ${url} @ ${quality}`);

    let formatArg;
    if (height) {
      formatArg = `bestvideo[height<=${height}]+bestaudio/best[height<=${height}]/best`;
    } else {
      formatArg = 'bestvideo+bestaudio/best';
    }

    const outputPath = path.join(DOWNLOADS_DIR, `${safeTitle}_${Date.now()}.mp4`);

    const args = [
      '-f', formatArg,
      '--merge-output-format', 'mp4',
      '--postprocessor-args', 'Merger:-c:v copy -c:a aac -b:a 192k',
      '-o', outputPath,
      '--no-playlist',
      '--no-warnings',
      '--no-check-certificates',
    ];

    if (FFMPEG_DIR) args.push('--ffmpeg-location', FFMPEG_DIR);
    args.push(url);

    await new Promise((resolve, reject) => {
      const proc = spawn(YT_DLP_PATH, args, {
        env: { ...process.env, Path: freshPath },
        windowsHide: true,
      });

      let stderr = '';
      proc.stderr.on('data', (d) => { stderr += d.toString(); });
      proc.stdout.on('data', (d) => {
        const line = d.toString().trim();
        if (line.includes('[download]') && line.includes('%')) {
          process.stdout.write(`\r  ${line}`);
        }
      });

      proc.on('close', (code) => {
        process.stdout.write('\n');
        if (code === 0) resolve();
        else reject(new Error(stderr || `yt-dlp exited with code ${code}`));
      });

      proc.on('error', reject);

      // 10 minute timeout for large files
      const timer = setTimeout(() => { proc.kill(); reject(new Error('Download timed out')); }, 600000);
      proc.on('close', () => clearTimeout(timer));
    });

    // Find the actual output file — yt-dlp may name it differently
    let actualPath = outputPath;
    if (!fs.existsSync(actualPath)) {
      const baseName = path.basename(outputPath, '.mp4');
      const files = fs.readdirSync(DOWNLOADS_DIR)
        .filter(f => f.startsWith(baseName))
        .sort((a, b) => fs.statSync(path.join(DOWNLOADS_DIR, b)).mtimeMs - fs.statSync(path.join(DOWNLOADS_DIR, a)).mtimeMs);
      if (files.length > 0) actualPath = path.join(DOWNLOADS_DIR, files[0]);
    }

    if (!fs.existsSync(actualPath)) {
      return res.status(500).json({ error: 'Download failed - output file not found' });
    }

    const stat = fs.statSync(actualPath);
    res.setHeader('Content-Length', stat.size);
    res.setHeader('Content-Type', 'video/mp4');
    // Using a simpler disposition that browsers handle more reliably for UTF-8 and special characters
    const encodedTitle = encodeURIComponent(safeTitle + '.mp4');
    res.setHeader('Content-Disposition', `attachment; filename="${safeTitle}.mp4"; filename*=UTF-8''${encodedTitle}`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');

    const stream = fs.createReadStream(actualPath);
    stream.pipe(res);
    stream.on('end', () => { try { fs.unlinkSync(actualPath); } catch {} });
    stream.on('error', (err) => {
      console.error('[ERROR] Stream error:', err);
      try { fs.unlinkSync(actualPath); } catch {}
      if (!res.headersSent) res.status(500).json({ error: 'Failed to stream file' });
    });
  } catch (err) {
    console.error('[ERROR] Download failed:', err.message);
    if (!res.headersSent) res.status(500).json({ error: 'Download failed: ' + err.message });
  }
});

// ============================================================
// API: Download audio — accepts title from frontend
// ============================================================
app.get('/api/download-audio', async (req, res) => {
  try {
    let url = sanitizeUrl(req.query.url);
    if (!url) return res.status(400).json({ error: 'Invalid YouTube URL' });

    url = stripPlaylistParams(url);

    const format = req.query.format || 'mp3';
    const quality = req.query.quality || '128';
    const title = req.query.title || '';
    const safeTitle = (title || 'audio').replace(/[<>:"/\\|?*]/g, '_').substring(0, 100);

    console.log(`[DOWNLOAD] Starting audio download: ${url} @ ${format} ${quality}`);

    const outputPath = path.join(DOWNLOADS_DIR, `${safeTitle}_${Date.now()}.%(ext)s`);

    const args = [
      '-x',
      '--audio-format', format,
      '-o', outputPath,
      '--no-playlist',
      '--no-warnings',
      '--no-check-certificates',
    ];

    if (format === 'mp3') {
      args.push('--audio-quality', quality === '320' ? '0' : '5');
    }

    if (FFMPEG_DIR) args.push('--ffmpeg-location', FFMPEG_DIR);
    args.push(url);

    await new Promise((resolve, reject) => {
      const proc = spawn(YT_DLP_PATH, args, {
        env: { ...process.env, Path: freshPath },
        windowsHide: true,
      });

      let stderr = '';
      proc.stderr.on('data', (d) => { stderr += d.toString(); });
      proc.stdout.on('data', (d) => {
        const line = d.toString().trim();
        if (line) console.log('[YT-DLP]', line);
      });

      proc.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(stderr || `yt-dlp exited with code ${code}`));
      });

      proc.on('error', reject);

      const timer = setTimeout(() => { proc.kill(); reject(new Error('Download timed out')); }, 600000);
      proc.on('close', () => clearTimeout(timer));
    });

    // Find the actual output file
    const baseName = `${safeTitle}_`;
    const files = fs.readdirSync(DOWNLOADS_DIR)
      .filter(f => f.startsWith(baseName))
      .sort((a, b) => fs.statSync(path.join(DOWNLOADS_DIR, b)).mtimeMs - fs.statSync(path.join(DOWNLOADS_DIR, a)).mtimeMs);

    const actualPath = files.length > 0 ? path.join(DOWNLOADS_DIR, files[0]) : null;

    if (!actualPath || !fs.existsSync(actualPath)) {
      return res.status(500).json({ error: 'Download failed - output file not found' });
    }

    const mimeTypes = { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', flac: 'audio/flac', opus: 'audio/opus', webm: 'audio/webm' };
    const ext = path.extname(actualPath).substring(1);
    const stat = fs.statSync(actualPath);

    res.setHeader('Content-Length', stat.size);
    res.setHeader('Content-Type', mimeTypes[ext] || 'application/octet-stream');
    const encodedTitle = encodeURIComponent(safeTitle + '.' + ext);
    res.setHeader('Content-Disposition', `attachment; filename="${safeTitle}.${ext}"; filename*=UTF-8''${encodedTitle}`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');

    const stream = fs.createReadStream(actualPath);
    stream.pipe(res);
    stream.on('end', () => { try { fs.unlinkSync(actualPath); } catch {} });
    stream.on('error', (err) => {
      console.error('[ERROR] Stream error:', err);
      try { fs.unlinkSync(actualPath); } catch {}
      if (!res.headersSent) res.status(500).json({ error: 'Failed to stream file' });
    });
  } catch (err) {
    console.error('[ERROR] Audio download failed:', err.message);
    if (!res.headersSent) res.status(500).json({ error: 'Audio download failed: ' + err.message });
  }
});

// ============================================================
// Serve the frontend
// ============================================================
app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// ============================================================
// Start server
// ============================================================
app.listen(PORT, () => {
  console.log(`\n🎬 VidHaul running at http://localhost:${PORT}`);
  console.log(`📂 Downloads dir: ${DOWNLOADS_DIR}\n`);
});
