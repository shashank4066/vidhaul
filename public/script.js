// ============================================================
// DOM Elements
// ============================================================
const urlInput = document.getElementById('url-input');
const pasteBtn = document.getElementById('paste-btn');
const fetchBtn = document.getElementById('fetch-btn');
const urlType = document.getElementById('url-type');
const errorContainer = document.getElementById('error-container');
const errorText = document.getElementById('error-text');
const videoInfoSection = document.getElementById('video-info-section');
const videoThumbnail = document.getElementById('video-thumbnail');
const videoDuration = document.getElementById('video-duration');
const videoBadge = document.getElementById('video-badge');
const videoTitle = document.getElementById('video-title');
const videoChannel = document.getElementById('video-channel');
const videoViews = document.getElementById('video-views');
const downloadSection = document.getElementById('download-section');
const videoFormats = document.getElementById('video-formats');
const audioFormats = document.getElementById('audio-formats');
const playlistSection = document.getElementById('playlist-section');
const playlistCount = document.getElementById('playlist-count');
const playlistList = document.getElementById('playlist-list');
const selectAllBtn = document.getElementById('select-all-btn');
const downloadSelectedBtn = document.getElementById('download-selected-btn');
const playlistQuality = document.getElementById('playlist-quality');
const progressSection = document.getElementById('progress-section');
const progressTitle = document.getElementById('progress-title');
const progressStatus = document.getElementById('progress-status');
const progressBar = document.getElementById('progress-bar');

// Store current video title for downloads
let currentVideoTitle = '';

// ============================================================
// URL Detection — improved to avoid false playlist detection
// ============================================================
function detectUrlType(url) {
  if (!url) return null;
  const u = url.trim();

  // Check if it's a pure playlist URL (no v= param, just list=)
  // e.g. youtube.com/playlist?list=PLxxxxx
  if (/\/playlist\?/.test(u) || (/[?&]list=/.test(u) && !/[?&]v=/.test(u) && !/\/shorts\//.test(u))) {
    return 'playlist';
  }

  // Shorts
  if (/\/shorts\//.test(u)) return 'short';

  // Regular video (even if it has list= from autoplay/radio, treat as video)
  if (/youtu\.?be/.test(u) && (/[?&]v=/.test(u) || /youtu\.be\/[a-zA-Z0-9_-]+/.test(u))) {
    return 'video';
  }

  return null;
}

function isValidYouTubeUrl(url) {
  return /^https?:\/\/(www\.)?(youtube\.com|youtu\.be|m\.youtube\.com)\/.+$/i.test(url.trim());
}

// ============================================================
// URL Input Events
// ============================================================
urlInput.addEventListener('input', () => {
  const type = detectUrlType(urlInput.value);
  if (type) {
    const labels = {
      video: ['🎬', 'YouTube Video detected'],
      short: ['⚡', 'YouTube Short detected'],
      playlist: ['📋', 'Playlist detected'],
    };
    const [icon, text] = labels[type];
    urlType.querySelector('.url-type-icon').textContent = icon;
    urlType.querySelector('.url-type-text').textContent = text;
    urlType.classList.add('visible');
  } else {
    urlType.classList.remove('visible');
  }
});

urlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') fetchBtn.click();
});

pasteBtn.addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    urlInput.value = text;
    urlInput.dispatchEvent(new Event('input'));
  } catch {
    showError('Could not access clipboard. Please paste manually.');
  }
});

// ============================================================
// Fetch Button
// ============================================================
fetchBtn.addEventListener('click', async () => {
  const url = urlInput.value.trim();
  if (!url) { showError('Please enter a YouTube URL'); return; }
  if (!isValidYouTubeUrl(url)) { showError('Please enter a valid YouTube URL'); return; }

  hideError();
  hideAll();

  const type = detectUrlType(url);
  const isPlaylist = type === 'playlist';

  setLoading(true, isPlaylist ? 'Fetching playlist...' : 'Fetching video info...');

  try {
    if (isPlaylist) {
      await fetchPlaylistInfo(url);
    } else {
      await fetchVideoInfo(url);
    }
  } catch (err) {
    showError(err.message || 'Something went wrong');
  } finally {
    setLoading(false);
  }
});

// ============================================================
// Fetch Video Info
// ============================================================
async function fetchVideoInfo(url) {
  const res = await fetch('/api/info', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Server error ${res.status}`);
  }

  const data = await res.json();
  displayVideoInfo(data, url);
}

function displayVideoInfo(data, url) {
  currentVideoTitle = data.title || 'video';

  videoThumbnail.src = data.thumbnail;
  videoTitle.textContent = data.title;
  videoChannel.textContent = data.channel || 'Unknown Channel';
  videoDuration.textContent = data.durationString || formatDuration(data.duration);
  videoViews.textContent = data.viewCount ? `${formatNumber(data.viewCount)} views` : '';

  if (data.isShort) {
    videoBadge.textContent = 'SHORT';
    videoBadge.classList.add('visible');
  } else {
    videoBadge.classList.remove('visible');
  }

  videoInfoSection.classList.add('visible');

  // Render video format cards
  videoFormats.innerHTML = '';
  const qualities = data.videoFormats.length > 0
    ? data.videoFormats
    : [{ quality: 'Best', height: null }];

  for (const fmt of qualities) {
    const card = createFormatCard(
      fmt.quality,
      'MP4',
      fmt.filesize ? formatBytes(fmt.filesize) : '',
      () => downloadVideo(url, fmt.height || 'best', card)
    );
    videoFormats.appendChild(card);
  }

  // Render audio format cards
  audioFormats.innerHTML = '';
  for (const fmt of data.audioFormats) {
    const card = createFormatCard(
      fmt.label,
      fmt.quality,
      '',
      () => downloadAudio(url, fmt.format, fmt.quality === '320kbps' ? '320' : '128', card)
    );
    audioFormats.appendChild(card);
  }

  downloadSection.classList.add('visible');
}

// ============================================================
// Format Card Creator
// ============================================================
function createFormatCard(quality, label, size, onClick) {
  const card = document.createElement('div');
  card.className = 'format-card';
  card.innerHTML = `
    <div class="format-card-content">
      <div class="format-quality">${quality}</div>
      <div class="format-label">${label}</div>
      ${size ? `<div class="format-size">${size}</div>` : ''}
      <div class="format-dl-icon">
        <svg viewBox="0 0 24 24" fill="none"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" fill="currentColor"/></svg>
      </div>
    </div>
    <div class="download-spinner">
      <svg class="spinner" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" stroke="var(--accent)" stroke-width="3" fill="none" stroke-dasharray="31.4 31.4" stroke-linecap="round"/></svg>
    </div>
  `;
  card.addEventListener('click', onClick);
  return card;
}

// ============================================================
// Download Video — now passes title to avoid server re-fetch
// ============================================================
async function downloadVideo(url, quality, card) {
  if (card.classList.contains('downloading')) return;
  card.classList.add('downloading');

  showProgress('Downloading video...', 'Preparing...');

  try {
    const params = new URLSearchParams({
      url,
      quality: String(quality),
      title: currentVideoTitle,
    });
    const downloadUrl = `/api/download?${params.toString()}`;
    const res = await fetch(downloadUrl);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Download failed');
    }

    showProgress('Downloading video...', 'Saving file...');
    progressBar.classList.remove('indeterminate');
    progressBar.style.width = '100%';

    const blob = await res.blob();
    const cd = res.headers.get('Content-Disposition');
    let filename = 'video.mp4';
    if (cd) {
      // Robust filename extraction for both filename= and filename*=
      const filenameStar = cd.match(/filename\*=UTF-8''([^;]+)/i);
      const filenameNormal = cd.match(/filename="?([^";]+)"?/i);
      
      if (filenameStar) {
        filename = decodeURIComponent(filenameStar[1]);
      } else if (filenameNormal) {
        filename = filenameNormal[1];
      }
    }

    triggerDownload(blob, filename);
    showProgress('Download complete!', '✅ File saved');
    setTimeout(hideProgress, 3000);
  } catch (err) {
    showError('Download failed: ' + err.message);
    hideProgress();
  } finally {
    card.classList.remove('downloading');
  }
}

// ============================================================
// Download Audio — now passes title to avoid server re-fetch
// ============================================================
async function downloadAudio(url, format, quality, card) {
  if (card.classList.contains('downloading')) return;
  card.classList.add('downloading');

  showProgress('Downloading audio...', 'Converting...');

  try {
    const params = new URLSearchParams({
      url,
      format,
      quality,
      title: currentVideoTitle,
    });
    const downloadUrl = `/api/download-audio?${params.toString()}`;
    const res = await fetch(downloadUrl);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Download failed');
    }

    showProgress('Downloading audio...', 'Saving file...');
    progressBar.classList.remove('indeterminate');
    progressBar.style.width = '100%';

    const blob = await res.blob();
    const cd = res.headers.get('Content-Disposition');
    let filename = `audio.${format}`;
    if (cd) {
      const filenameStar = cd.match(/filename\*=UTF-8''([^;]+)/i);
      const filenameNormal = cd.match(/filename="?([^";]+)"?/i);
      
      if (filenameStar) {
        filename = decodeURIComponent(filenameStar[1]);
      } else if (filenameNormal) {
        filename = filenameNormal[1];
      }
    }

    triggerDownload(blob, filename);
    showProgress('Download complete!', '✅ File saved');
    setTimeout(hideProgress, 3000);
  } catch (err) {
    showError('Audio download failed: ' + err.message);
    hideProgress();
  } finally {
    card.classList.remove('downloading');
  }
}

// ============================================================
// Playlist
// ============================================================
async function fetchPlaylistInfo(url) {
  const res = await fetch('/api/playlist-info', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Server error ${res.status}`);
  }

  const data = await res.json();
  displayPlaylist(data);
}

let playlistVideos = [];

function displayPlaylist(data) {
  playlistVideos = data.videos.map(v => ({ ...v, selected: true, status: '' }));
  playlistCount.textContent = `${data.count} videos`;

  renderPlaylistItems();
  playlistSection.classList.add('visible');
}

function renderPlaylistItems() {
  playlistList.innerHTML = '';
  for (let i = 0; i < playlistVideos.length; i++) {
    const v = playlistVideos[i];
    const item = document.createElement('div');
    item.className = `playlist-item${v.selected ? ' selected' : ''}${v.status === 'done' ? ' downloaded' : ''}`;
    item.innerHTML = `
      <div class="playlist-checkbox"></div>
      <img class="playlist-item-thumb" src="${v.thumbnail}" alt="" loading="lazy" onerror="this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 160 90%22><rect fill=%22%23222%22 width=%22160%22 height=%2290%22/></svg>'">
      <div class="playlist-item-info">
        <div class="playlist-item-title" title="${escapeHtml(v.title)}">${escapeHtml(v.title)}</div>
        <div class="playlist-item-duration">${v.duration ? formatDuration(v.duration) : ''}</div>
      </div>
      <span class="playlist-item-status ${v.status}">${v.status === 'downloading' ? '⏳' : v.status === 'done' ? '✅' : v.status === 'error' ? '❌' : ''}</span>
    `;
    item.addEventListener('click', () => {
      if (v.status === 'downloading') return;
      playlistVideos[i].selected = !playlistVideos[i].selected;
      item.classList.toggle('selected');
    });
    playlistList.appendChild(item);
  }
}

selectAllBtn.addEventListener('click', () => {
  const allSelected = playlistVideos.every(v => v.selected);
  playlistVideos.forEach(v => { v.selected = !allSelected; });
  selectAllBtn.textContent = allSelected ? 'Select All' : 'Deselect All';
  renderPlaylistItems();
});

downloadSelectedBtn.addEventListener('click', async () => {
  const selected = playlistVideos.filter(v => v.selected && v.status !== 'done');
  if (selected.length === 0) { showError('No videos selected'); return; }

  const quality = playlistQuality.value;
  const isAudio = quality === 'audio';

  showProgress(`Downloading playlist...`, `0 / ${selected.length}`);
  progressBar.classList.remove('indeterminate');

  let completed = 0;
  for (const v of selected) {
    v.status = 'downloading';
    renderPlaylistItems();

    try {
      const videoUrl = v.url.startsWith('http') ? v.url : `https://www.youtube.com/watch?v=${v.id}`;
      const params = new URLSearchParams({ url: videoUrl, title: v.title || '' });

      let downloadUrl;
      if (isAudio) {
        params.set('format', 'mp3');
        params.set('quality', '128');
        downloadUrl = `/api/download-audio?${params.toString()}`;
      } else {
        params.set('quality', quality);
        downloadUrl = `/api/download?${params.toString()}`;
      }

      const res = await fetch(downloadUrl);
      if (!res.ok) throw new Error('Download failed');

      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition');
      const ext = isAudio ? 'mp3' : 'mp4';
      let filename = `${v.title || 'video'}.${ext}`;
      if (cd) {
        const match = cd.match(/filename\*?=(?:UTF-8''|"?)([^";]+)"?/i);
        if (match) filename = decodeURIComponent(match[1]);
      }

      triggerDownload(blob, filename);
      v.status = 'done';
      completed++;
    } catch {
      v.status = 'error';
    }

    progressStatus.textContent = `${completed} / ${selected.length}`;
    progressBar.style.width = `${(completed / selected.length) * 100}%`;
    renderPlaylistItems();
  }

  progressTitle.textContent = 'Playlist download complete!';
  progressStatus.textContent = `✅ ${completed} / ${selected.length} downloaded`;
  setTimeout(hideProgress, 5000);
});

// ============================================================
// Helpers
// ============================================================
function triggerDownload(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function formatDuration(seconds) {
  if (!seconds) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatNumber(n) {
  if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(n);
}

function formatBytes(bytes) {
  if (!bytes) return '';
  if (bytes >= 1e9) return (bytes / 1e9).toFixed(1) + ' GB';
  if (bytes >= 1e6) return (bytes / 1e6).toFixed(1) + ' MB';
  if (bytes >= 1e3) return (bytes / 1e3).toFixed(1) + ' KB';
  return bytes + ' B';
}

function showError(msg) {
  errorText.textContent = msg;
  errorContainer.classList.add('visible');
}

function hideError() {
  errorContainer.classList.remove('visible');
}

function setLoading(loading, text = 'Get Download Options') {
  fetchBtn.disabled = loading;
  if (loading) {
    fetchBtn.classList.add('loading');
    fetchBtn.querySelector('.fetch-btn-text').textContent = text;
  } else {
    fetchBtn.classList.remove('loading');
    fetchBtn.querySelector('.fetch-btn-text').textContent = 'Get Download Options';
  }
}

function showProgress(title, status) {
  progressTitle.textContent = title;
  progressStatus.textContent = status;
  progressBar.style.width = '0%';
  progressBar.classList.add('indeterminate');
  progressSection.classList.add('visible');
}

function hideProgress() {
  progressSection.classList.remove('visible');
  progressBar.classList.remove('indeterminate');
}

function hideAll() {
  videoInfoSection.classList.remove('visible');
  downloadSection.classList.remove('visible');
  playlistSection.classList.remove('visible');
  hideProgress();
  hideError();
}
