/* ============================================================
   LoopTube Music — paste a YouTube link, loop it forever.
   Vanilla JS, no build step. YouTube IFrame API + Media Session.
   ============================================================ */
'use strict';

/*PURE-START*/
/* ---------- pure helpers (unit-testable) ---------- */
const ID_RE = /^[a-zA-Z0-9_-]{11}$/;

function parseVideoId(raw) {
  if (raw == null) return null;
  let s = String(raw).trim();
  if (!s) return null;
  if (ID_RE.test(s)) return s;
  // bare parameter fragment anywhere in the text: watch?v=…, ?video_id=…
  const vm = s.match(/[?&](?:v|video_id|videoId)=([a-zA-Z0-9_-]{11})(?=[&#/]|$)/);
  if (vm) return vm[1];
  // pull the first URL out of arbitrary text
  if (!/^https?:\/\//i.test(s) && !/^[\w.-]+\.[a-z]{2,}\//i.test(s)) {
    const m = s.match(/https?:\/\/\S+/i);
    if (!m) return null;
    s = m[0];
  }
  let u;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch (e) { return null; }
  const host = u.hostname.replace(/^www\./i, '').toLowerCase();
  const path = u.pathname;
  if (host === 'youtu.be') {
    const seg = path.split('/').filter(Boolean)[0];
    return seg && ID_RE.test(seg) ? seg : null;
  }
  if (/(^|\.)youtube\.com$/.test(host) || host === 'youtube-nocookie.com' || host === 'looptube.io') {
    const v = u.searchParams.get('v');
    if (v && ID_RE.test(v.trim())) return v.trim();
    const m = path.match(/\/(?:embed|shorts|live|watch|v)\/([a-zA-Z0-9_-]{11})/);
    if (m) return m[1];
    const segs = path.split('/').filter(Boolean);
    const last = segs[segs.length - 1];
    if (host === 'looptube.io' && last && ID_RE.test(last)) return last;
  }
  return null;
}

function extractVideoIds(text) {
  const ids = [], seen = new Set();
  String(text || '').split(/[\s,;]+/).forEach(tok => {
    const id = parseVideoId(tok);
    if (id && !seen.has(id)) { seen.add(id); ids.push(id); }
  });
  return ids;
}

function parseTimeParam(v) {
  if (v == null) return 0;
  const s = String(v).trim();
  if (!s) return 0;
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  // handles '1h2m30s', '1m30', '45s', '2h5' …
  let t = 0, matched = false, m;
  const re = /(\d+)([hms]?)/gi;
  while ((m = re.exec(s)) !== null) {
    matched = true;
    const n = parseInt(m[1], 10), unit = (m[2] || '').toLowerCase();
    if (unit === 'h') t += n * 3600;
    else if (unit === 'm') t += n * 60;
    else t += n;
  }
  return matched ? t : 0;
}

function fmt(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
}

function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
/*PURE-END*/

/* ---------- storage ---------- */
const LS = {
  get(k, dflt) { try { const v = localStorage.getItem(k); return v == null ? dflt : JSON.parse(v); } catch (e) { return dflt; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  keys(prefix) {
    const out = [];
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(prefix)) out.push(k); } } catch (e) {}
    return out;
  }
};
const K = {
  queue: 'lt.queue.v1', prefs: 'lt.prefs.v1',
  preset: id => 'lt.preset.' + id, note: id => 'lt.note.' + id, meta: id => 'lt.meta.' + id
};

/* ---------- state ---------- */
const SPEEDS = [0.25, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2];
const state = {
  queue: LS.get(K.queue, []),          // [{id,title,author}]
  qi: LS.get(K.queue + '.i', -1),
  currentId: null,
  loopMode: 'off',                     // off | whole | ab
  a: null, b: null,
  speed: 1,
  shuffle: false,
  repeat: 'off',                       // off | all | one
  expectPlaying: false,
  playerState: -1,
  pendingSeek: 0,                      // seek here on first PLAYING (URL t= param)
  bgAudio: null,
  bgResumes: 0,
  sleepAt: 0,
  seeking: false,
  maxDur: 0,                           // longest duration seen for current video (ad detection)
  adNow: false,
  adWasUserMuted: false,
  lastT: 0, lastD: 0,
  offlineActive: false                 // true → play phone-stored audio instead of the YT iframe
};
const prefs = Object.assign(
  { vol: 80, muted: false, speed: 1, shuffle: false, repeat: 'off', bg: true, audioMode: false },
  LS.get(K.prefs, {})
);

/* ---------- dom ---------- */
const $ = id => document.getElementById(id);
const el = {
  urlForm: $('url-form'), urlInput: $('url-input'),
  playerShell: $('player-shell'), videoArt: $('video-art'), idleHint: $('idle-hint'),
  npTitle: $('np-title'), npAuthor: $('np-author'),
  badgeLoop: $('badge-loop'), badgeSpeed: $('badge-speed'),
  seekbar: $('seekbar'), seekFill: $('seek-fill'), seekMarker: $('seek-marker'),
  seekAb: $('seek-ab'), abMarkA: $('ab-marker-a'), abMarkB: $('ab-marker-b'),
  tCur: $('t-cur'), tA: $('t-a'), tB: $('t-b'), tDur: $('t-dur'),
  btnPlay: $('btn-play'), btnPrev: $('btn-prev'), btnNext: $('btn-next'),
  btnBack: $('btn-back'), btnFwd: $('btn-fwd'), btnFs: $('btn-fs'),
  abControls: $('ab-controls'), abA: $('ab-a-val'), abB: $('ab-b-val'),
  speedVal: $('speed-val'), vol: $('vol'), volVal: $('vol-val'),
  speedSlider: $('speed-slider'), pitchVal: $('pitch-val'), badgeAd: $('badge-ad'),
  btnMute: $('btn-mute'),
  btnOffline: $('btn-offline'), offCount: $('off-count'), offList: $('off-list'),
  offInput: $('off-input'), offStatus: $('off-status'), btnOffDownload: $('btn-off-download'),
  btnOffPersist: $('btn-off-persist'), btnOffRefresh: $('btn-off-refresh'),
  offStorageLine: $('off-storage-line'), offEndpointInput: $('off-endpoint-input'),
  btnOffEndpoint: $('btn-off-endpoint'), offEndpointHint: $('off-endpoint-hint'),
  offTokenInput: $('off-token-input'), btnOffToken: $('btn-off-token'), btnOffTokenClear: $('btn-off-token-clear'),
  sleepMin: $('sleep-min'), sleepLeft: $('sleep-left'), chkBg: $('chk-bg'),
  qInput: $('q-input'), qList: $('q-list'), qCount: $('q-count'),
  btnShuffle: $('btn-shuffle'), btnRepeat: $('btn-repeat'),
  loopList: $('loop-list'),
  notes: $('notes'), noteStatus: $('note-status'),
  helpModal: $('help-modal'), toast: $('toast')
};

/* ---------- tiny ui helpers ---------- */
let toastTimer = 0;
function toast(msg, ms = 2200) {
  el.toast.textContent = msg; el.toast.hidden = false;
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.toast.classList.remove('show'); el.toast.hidden = true; }, ms);
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

/* ============================================================
   BACKGROUND / LOCK-SCREEN PLAYBACK
   Three tricks combined:
   1. Media Session API — lock-screen play/pause/next + artwork.
   2. A looping *silent* audio element keeps the page's audio
      session alive (esp. iOS) so timers + iframe audio survive.
   3. When the app is hidden and the iframe gets paused by the
      OS, a watchdog auto-resumes playback (unless the user
      really paused it).
   ============================================================ */
function makeSilentWav(seconds = 2) {
  const rate = 8000, n = rate * seconds;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true); // samples are already digital silence
  const bytes = new Uint8Array(buf); let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return 'data:audio/wav;base64,' + btoa(bin);
}

function bgStart() {
  if (!prefs.bg) return;
  try {
    if (!state.bgAudio) {
      const a = new Audio(makeSilentWav());
      a.loop = true; a.volume = 1;      // content is digital silence → inaudible
      state.bgAudio = a;
    }
    if (state.bgAudio.paused) state.bgAudio.play().catch(() => {});
  } catch (e) {}
}
function bgStop() {
  if (state.bgAudio && !state.bgAudio.paused) state.bgAudio.pause();
}

function setExpectPlaying(on) {
  state.expectPlaying = on;
  if (on) { state.bgResumes = 0; bgStart(); }
  else bgStop();
  updatePlayBtn();
}

// watchdog: if the OS/iframe paused us while we expected to play, kick it back
function bgWatchdog() {
  if (typeof YT === 'undefined' || !player) return;
  if (!prefs.bg || !state.expectPlaying || state.playerState !== YT.PlayerState.PAUSED) return;
  if (!state.currentId) return;
  if (state.bgResumes > 80) return;               // give up after ~20s of fighting
  state.bgResumes++;
  eng().play();
}
const bgKick = () => {                            // staggered kicks on hide/lock
  if (!prefs.bg || !state.expectPlaying) return;
  [150, 700, 2000, 4000].forEach(d => setTimeout(bgWatchdog, d));
};
document.addEventListener('visibilitychange', () => { if (document.hidden) bgKick(); });
window.addEventListener('pagehide', bgKick);
window.addEventListener('freeze', bgKick);

/* ---------- media session ---------- */
const ms = 'mediaSession' in navigator ? navigator.mediaSession : null;
function msUpdate() {
  if (!ms || !state.currentId) return;
  const m = metaOf(state.currentId);
  try {
    ms.metadata = new MediaMetadata({
      title: m.title || 'YouTube song',
      artist: m.author || 'LoopTube Music',
      album: 'LoopTube Music',
      artwork: [
        { src: `https://i.ytimg.com/vi/${state.currentId}/mqdefault.jpg`, sizes: '320x180', type: 'image/jpeg' },
        { src: `https://i.ytimg.com/vi/${state.currentId}/hqdefault.jpg`, sizes: '480x360', type: 'image/jpeg' }
      ]
    });
  } catch (e) {}
}
function msBind() {
  if (!ms) return;
  const set = (action, fn) => { try { ms.setActionHandler(action, fn); } catch (e) {} };
  set('play', () => { actionPlay(); });
  set('pause', () => { actionPause(); });
  set('previoustrack', () => prevTrack());
  set('nexttrack', () => nextTrack());
  set('seekbackward', d => seekBy(-(d && d.offset || 10)));
  set('seekforward', d => seekBy(d && d.offset || 10));
  set('seekto', d => { if (d && d.seekTime != null && !d.fastSeek) doSeek(d.seekTime); });
}
function msState() {
  if (!ms) return;
  try { ms.playbackState = state.expectPlaying ? 'playing' : 'paused'; } catch (e) {}
}
let lastPosSync = 0;
function msPosition(t, d) {
  if (!ms || d <= 0) return;
  const now = Date.now();
  if (now - lastPosSync < 3000) return;
  lastPosSync = now;
  try { ms.setPositionState({ duration: d, playbackRate: state.speed, position: clamp(t, 0, d) }); } catch (e) {}
}

/* ============================================================
   PLAYBACK ENGINES — yt iframe (stream) vs <audio> (phone-stored)
   ============================================================ */
const ytEng = {
  name: 'yt', supportsAds: true,
  cue(id) { try { player.cueVideoById(id); } catch (e) {} },
  load(id) { try { player.loadVideoById(id); } catch (e) {} },
  play() { try { player.playVideo(); } catch (e) {} },
  pause() { try { player.pauseVideo(); } catch (e) {} },
  seek(t) { try { player.seekTo(t, true); } catch (e) {} },
  rate(r) { try { player.setPlaybackRate(r); } catch (e) {} },
  vol() { try { player.setVolume(prefs.vol); if (prefs.muted) player.mute(); else player.unMute(); } catch (e) {} },
  time() { try { return player.getCurrentTime() || 0; } catch (e) { return 0; } },
  dur() { try { return player.getDuration() || 0; } catch (e) { return 0; } }
};

const auEng = {
  name: 'audio', supportsAds: false, el: null,
  ensure() {
    if (this.el) return;
    const a = new Audio();
    a.preload = 'auto';
    a.addEventListener('play', () => { state.playerState = YT.PlayerState.PLAYING; updatePlayBtn(); msState(); });
    a.addEventListener('pause', () => { state.playerState = YT.PlayerState.PAUSED; updatePlayBtn(); msState(); });
    a.addEventListener('ended', () => onEnded());
    this.el = a;
  },
  async load(id, autoplay, at) {
    const u = await Offline.url(id);
    if (!u) return false;
    this.ensure();
    this.el.src = u;
    try { this.el.preservesPitch = false; this.el.webkitPreservesPitch = false; } catch (e) {}
    this.el.playbackRate = state.speed;
    this.el.volume = prefs.vol / 100;
    this.el.muted = !!prefs.muted;
    if (at > 0) { try { this.el.currentTime = at; } catch (e) {} }
    if (autoplay) { this.play(); setExpectPlaying(true); }
    return true;
  },
  play() { this.ensure(); this.el.play().catch(() => {}); },
  pause() { if (this.el) this.el.pause(); },
  seek(t) { if (this.el) { try { this.el.currentTime = t; } catch (e) {} } },
  rate(r) { if (this.el) this.el.playbackRate = r; },
  vol() { if (this.el) { this.el.volume = prefs.vol / 100; this.el.muted = !!prefs.muted; } },
  time() { return this.el ? (this.el.currentTime || 0) : 0; },
  dur() { const d = this.el ? this.el.duration : 0; return isFinite(d) ? d : 0; }
};

function eng() { return state.offlineActive ? auEng : ytEng; }

async function useOffline(on) {
  const t = now();
  const id = state.currentId;
  if (on) {
    if (!id || !Offline.meta(id)) { toast(id ? 'No offline copy of this song yet' : 'Load a song first'); return; }
    state.offlineActive = true;
    ytEng.pause();
    const ok = await auEng.load(id, state.expectPlaying, t);
    if (!ok) { state.offlineActive = false; toast('Offline copy unavailable'); updateOfflineBtn(); return; }
    toast('🎧 Playing from phone storage — lock-screen ready', 3500);
  } else {
    state.offlineActive = false;
    auEng.pause();
    if (id && apiReady) {
      ytEng.load(id);
      try { player.seekTo(t, true); } catch (e) {}
      if (state.expectPlaying) ytEng.play();
    }
    toast('Back to YouTube stream');
  }
  state.maxDur = 0; state.adNow = false; state.lastT = t; state.lastD = 0;
  el.badgeAd.hidden = true;
  updateOfflineBtn(); updatePlayBtn(); renderOfflineTab();
}

function updateOfflineBtn() {
  const id = state.currentId;
  if (!id) { el.btnOffline.textContent = '⬇ offline'; return; }
  const j = Offline.jobs().get(id);
  if (j && j.phase !== 'ready' && j.phase !== 'error') { el.btnOffline.textContent = '⬇ ' + (j.percent || 0) + '%'; return; }
  if (state.offlineActive) { el.btnOffline.textContent = '📶 stream'; return; }
  el.btnOffline.textContent = Offline.meta(id) ? '🎧 offline ✓' : '⬇ offline';
}

/* ============================================================
   YOUTUBE PLAYER
   ============================================================ */
let player = null, apiReady = false, queued = false;

function whenApiReady(cb) {
  if (window.YT && window.YT.Player) return cb();
  const prev = window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady = () => { try { prev && prev(); } catch (e) {} cb(); };
  let n = 0;
  const t = setInterval(() => {                    // in case the ready event already fired
    if (window.YT && window.YT.Player) { clearInterval(t); cb(); }
    else if (++n > 200) { clearInterval(t); toast('⚠️ YouTube player failed to load — check your connection', 5000); }
  }, 200);
}

function createPlayer() {
  if (queued) return; queued = true;
  const pvars = {
    autoplay: 0, controls: 0, disablekb: 1, modestbranding: 1, rel: 0,
    playsinline: 1, iv_load_policy: 3, fs: 0
  };
  if (location.protocol.startsWith('http')) pvars.origin = location.origin;
  player = new YT.Player('player', {
    width: '100%', height: '100%', playerVars: pvars,
    events: {
      onReady: onPlayerReady,
      onStateChange: onPlayerState,
      onPlaybackRateChange: onRateChange,
      onError: onPlayerError
    }
  });
}

function onRateChange(e) {
  const r = e && e.data;
  if (!r || Math.abs(r - state.speed) < 0.01) { if (r) state.speed = r; return; }
  state.speed = r;                    // YouTube rounded to a supported rate — sync honestly
  el.speedVal.textContent = fmtRate(r);
  syncSpeedSlider();
  updatePitch();
}
function fmtRate(r) { return String(+(+r).toFixed(2)) + '×'; }

function onPlayerReady() {
  apiReady = true;
  applyVolume();
  applySpeed();
  // boot source: URL param v= → saved queue position → nothing (idle)
  const bootId = bootParams.v || (state.queue.length ? (state.queue[state.qi] || state.queue[0] || {}).id : null);
  if (bootId) {
    loadTrack(bootId, { autoplay: false });
  }
  setInterval(tick, 250);
  const renderOffSoon = debounce(renderOfflineTab, 700);
  Offline.onChange(() => renderOffSoon());
  Offline.init().then(() => renderOfflineTab());
}

function onPlayerState(e) {
  const S = YT.PlayerState;
  state.playerState = e.data;
  if (e.data === S.PLAYING) {
    if (state.pendingSeek > 0) { try { player.seekTo(state.pendingSeek, true); } catch (er) {} state.pendingSeek = 0; }
  } else if (e.data === S.ENDED) {
    onEnded();
  }
  updatePlayBtn();
  msState();
}

function onPlayerError(e) {
  const msgs = {
    2: 'Invalid video ID', 5: 'Playback error', 100: 'Video not found or private',
    101: 'Owner disabled embedding for this video', 150: 'Owner disabled embedding for this video'
  };
  toast('⚠️ ' + (msgs[e.data] || 'Cannot play this video'), 3500);
  if (state.queue.length > 1) setTimeout(() => nextTrack(), 2500);  // skip broken track
}

/* ---------- main tick: ad guard + AB loop + progress + watchdog ---------- */
function tick() {
  if (!state.currentId) return;
  const E = eng();
  if (!state.offlineActive && !apiReady) return;
  let t = 0, d = 0;
  try { t = E.time(); d = E.dur(); } catch (e) { return; }

  // --- ad detection: YouTube swaps in a much shorter stream while an ad plays ---
  if (E.supportsAds) {
    if (d > 0 && d >= 30 && d < 4 * 3600) state.maxDur = Math.max(state.maxDur, d);
    const adNow = d > 0 && state.maxDur > 0 && d < state.maxDur - 3;
    if (adNow !== state.adNow) {
      state.adNow = adNow;
      if (adNow) {
        state.adWasUserMuted = prefs.muted;
        if (!prefs.muted) { try { player.mute(); } catch (e) {} }
        el.badgeAd.hidden = false;
        el.badgeAd.textContent = '📺 ad — muted, sound resumes after';
        toast('📺 Ad detected — muted. Sound comes back automatically.', 3500);
      } else {
        if (state.adWasUserMuted === false) { try { player.unMute(); } catch (e) {} }
        el.badgeAd.hidden = true;
        toast('Ad finished — sound back on ✓', 1800);
      }
    }
  }

  if (!state.adNow) {
    if (state.loopMode === 'ab' && state.a != null && state.b != null && d > 0) {
      if (t >= state.b - 0.05) {
        E.seek(state.a + Math.max(0, t - state.b));
      } else if (t < state.a - 1) {
        E.seek(state.a);
      }
    }
  }

  bgWatchdog();
  msPosition(t, d);

  if (!state.adNow) { state.lastT = t; state.lastD = d; }   // freeze display on video time during ads
  if (!state.seeking && state.lastD > 0) {
    el.seekFill.style.width = (clamp(state.lastT / state.lastD, 0, 1) * 100) + '%';
    el.seekMarker.style.left = (clamp(state.lastT / state.lastD, 0, 1) * 100) + '%';
  }
  el.tCur.textContent = fmt(state.lastT);
  el.tDur.textContent = state.lastD > 0 ? fmt(state.lastD) : '–:––';

  if (state.sleepAt && Date.now() >= state.sleepAt) {
    actionPause();
    state.sleepAt = 0; el.sleepMin.value = '0'; el.sleepLeft.hidden = true;
    toast('💤 Sleep timer — paused');
  } else if (state.sleepAt) {
    el.sleepLeft.hidden = false;
    el.sleepLeft.textContent = fmt((state.sleepAt - Date.now()) / 1000);
  }
}

/* ============================================================
   LOAD / PLAY TRACKS
   ============================================================ */
function presetOf(id) { return LS.get(K.preset(id), null); }

function loadTrack(id, { autoplay = false } = {}) {
  const offline = state.offlineActive && !!Offline.meta(id);
  if (!offline && !apiReady) { bootParams.v = id; return; }
  state.currentId = id;
  el.idleHint.style.display = 'none';
  state.maxDur = 0; state.adNow = false; state.lastT = 0; state.lastD = 0;
  el.badgeAd.hidden = true;

  // restore this song's saved loop + speed
  const p = presetOf(id);
  if (p) {
    state.a = (p.a == null ? null : p.a);
    state.b = (p.b == null ? null : p.b);
    state.loopMode = p.loopMode || (p.a != null && p.b != null ? 'ab' : 'off');
    if (p.speed) { state.speed = p.speed; }
  } else {
    state.a = null; state.b = null; state.loopMode = 'off';
  }

  // make sure it exists in the queue; point qi at it
  const idx = state.queue.findIndex(x => x.id === id);
  if (idx >= 0) state.qi = idx;
  else {
    state.queue.push({ id, title: '', author: '' });
    state.qi = state.queue.length - 1;
    persistQueue();
  }

  try {
    if (offline) {
      auEng.load(id, autoplay, 0).then(ok => {
        if (!ok) { state.offlineActive = false; toast('Offline copy unavailable — streaming'); loadTrack(id, { autoplay }); }
        updateOfflineBtn();
      });
    } else if (autoplay) { player.loadVideoById(id); setExpectPlaying(true); }
    else player.cueVideoById(id);
  } catch (e) {}

  applySpeed(); applyVolume(); renderLoopUI(); renderQueue(); renderLoops(); loadNotesUI(); updateOfflineBtn(); updateBadges(); updateShareUrl(); updatePlayBtn();
  fetchMeta(id).then(m => {
    el.npTitle.textContent = m.title;
    el.npAuthor.textContent = m.author;
    document.title = `▶ ${m.title} — LoopTube Music`;
    el.videoArt.src = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    if (prefs.audioMode) el.videoArt.hidden = false;
    msUpdate(); renderQueue(); renderLoops();
  });
}

function playIndex(i) {
  if (i < 0 || i >= state.queue.length) return;
  state.qi = i; persistQueue();
  loadTrack(state.queue[i].id, { autoplay: true });
}

function nextTrack(auto = false) {
  const n = state.queue.length;
  if (!n) return;
  let ni;
  if (state.shuffle && n > 1) {
    do { ni = Math.floor(Math.random() * n); } while (ni === state.qi);
  } else {
    ni = state.qi + 1;
    if (ni >= n) {
      if (state.repeat === 'all' || !auto) ni = 0;
      else { setExpectPlaying(false); toast('Queue finished'); return; }
    }
  }
  playIndex(ni);
}

function prevTrack() {
  const n = state.queue.length;
  if (!n) return;
  playIndex((state.qi - 1 + n) % n);
}

function onEnded() {
  if (state.loopMode === 'whole' || state.loopMode === 'ab') {
    try { eng().seek(state.loopMode === 'ab' && state.a != null ? state.a : 0); eng().play(); } catch (e) {}
    setExpectPlaying(true);
    return;
  }
  if (state.repeat === 'one') {
    try { eng().seek(0); eng().play(); } catch (e) {}
    setExpectPlaying(true);
    return;
  }
  setExpectPlaying(false);
  nextTrack(true);
}

/* ---------- transport actions ---------- */
function actionPlay() {
  if (!state.currentId) return;
  eng().play();
  setExpectPlaying(true); msState();
}
function actionPause() {
  eng().pause();
  setExpectPlaying(false); msState();
}
function togglePlay() {
  if (!state.currentId) { el.urlInput.focus(); return; }
  if (state.expectPlaying && state.playerState !== YT.PlayerState.ENDED) actionPause();
  else actionPlay();
}
function seekBy(dt) {
  if (!state.currentId) return;
  doSeek(now() + dt);
}
function doSeek(t) {
  let d = 0; try { d = eng().dur(); } catch (e) {}
  if (d > 0) t = clamp(t, 0, d - 0.2);
  if (state.loopMode === 'ab' && state.a != null && state.b != null) t = clamp(t, state.a, Math.max(state.a, state.b - 0.2));
  eng().seek(t);
}

/* ---------- loop mode / A-B ---------- */
function cycleLoop() {
  const order = ['off', 'whole', 'ab'];
  setLoopMode(order[(order.indexOf(state.loopMode) + 1) % 3]);
}
function setLoopMode(mode) {
  state.loopMode = mode;
  if (mode === 'ab' && (state.a == null || state.b == null)) {
    const t = now();
    state.a = Math.max(0, t - 15); state.b = t > 0 ? t : 30;   // sensible default: last 15s
    toast('A–B set — adjust with the −1s/+1s buttons or A/B keys');
  }
  renderLoopUI(); savePresetSoon(); updateShareUrl();
}
function setPoint(which) {
  const t = now();
  if (t <= 0) return toast('Start playing first');
  state[which] = t;
  if (state.a != null && state.b != null && state.b < state.a) {
    const tmp = state.a; state.a = state.b; state.b = tmp;
    toast('Swapped A/B (B was before A)');
  }
  if (state.loopMode !== 'ab') state.loopMode = 'ab';
  renderLoopUI(); savePresetSoon(); updateShareUrl();
}
function clearAB() {
  state.a = null; state.b = null;
  if (state.loopMode === 'ab') state.loopMode = 'off';
  renderLoopUI(); savePresetSoon(); updateShareUrl();
  toast('A–B cleared');
}
function nudge(which, dt) {
  if (state[which] == null) return;
  state[which] = Math.max(0, state[which] + dt);
  if (state.a != null && state.b != null && state.b < state.a) {
    const tmp = state.a; state.a = state.b; state.b = tmp;
  }
  renderLoopUI(); savePresetSoon();
}
function now() { try { return eng().time(); } catch (e) { return 0; } }

const savePresetSoon = debounce(() => {
  if (!state.currentId) return;
  LS.set(K.preset(state.currentId), { a: state.a, b: state.b, loopMode: state.loopMode, speed: state.speed, updated: Date.now() });
  renderLoops();
}, 500);

/* ---------- speed / pitch / volume ---------- */
const pitchOf = s => 12 * Math.log2(s);
function fmtSt(st) {
  const r = Math.round(st * 10) / 10;
  if (r === 0) return '±0 st';
  return (r > 0 ? '+' : '−') + Math.abs(r).toFixed(1) + ' st';
}
function syncSpeedSlider() {
  let i = SPEEDS.indexOf(state.speed);
  if (i < 0) i = SPEEDS.reduce((best, s, idx) => Math.abs(s - state.speed) < Math.abs(SPEEDS[best] - state.speed) ? idx : best, 0);
  el.speedSlider.value = i;
}
function updatePitch() {
  el.pitchVal.textContent = fmtSt(pitchOf(state.speed));
  el.pitchVal.title = 'Tape/vinyl-style: playing at ' + state.speed + '× shifts pitch by ' + fmtSt(pitchOf(state.speed))
    + ' — true key-shift is not possible on YouTube embeds';
}
function applySpeed() {
  eng().rate(state.speed);
  // honest readback — some videos round unsupported rates to a standard one (YT engine only)
  if (!state.offlineActive) setTimeout(() => {
    try {
      const actual = player.getPlaybackRate ? player.getPlaybackRate() : null;
      if (actual && Math.abs(actual - state.speed) > 0.01) {
        state.speed = actual;
        el.speedVal.textContent = fmtRate(actual);
        syncSpeedSlider(); updatePitch();
        LS.set(K.prefs, prefs); prefs.speed = actual;
        toast('YouTube only allows ' + fmtRate(actual) + ' for this embed — speed adjusted');
      }
    } catch (e) {}
  }, 400);
  el.speedVal.textContent = fmtRate(state.speed);
  syncSpeedSlider();
  updatePitch();
  prefs.speed = state.speed; LS.set(K.prefs, prefs);
  updateBadges();
}
function speedStep(dir) {
  let i = SPEEDS.indexOf(state.speed);
  if (i < 0) i = SPEEDS.reduce((best, s, idx) => Math.abs(s - state.speed) < Math.abs(SPEEDS[best] - state.speed) ? idx : best, 0);
  i = clamp(i + dir, 0, SPEEDS.length - 1);
  state.speed = SPEEDS[i];
  applySpeed(); savePresetSoon(); updateShareUrl();
}
function applyVolume() {
  eng().vol();
  el.vol.value = prefs.vol; el.volVal.textContent = prefs.vol;
  el.btnMute.textContent = prefs.muted ? '🔇' : '🔊';
}
function setVol(v) {
  prefs.vol = clamp(Math.round(v), 0, 100);
  if (prefs.vol > 0 && prefs.muted) prefs.muted = false;
  applyVolume(); LS.set(K.prefs, prefs);
}

/* ---------- metadata (oEmbed, cached) ---------- */
function metaOf(id) { return LS.get(K.meta(id), {}); }
async function fetchMeta(id) {
  const cached = metaOf(id);
  if (cached.title) return cached;
  try {
    const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}&format=json`);
    if (!r.ok) throw new Error('oembed ' + r.status);
    const j = await r.json();
    const m = { title: j.title, author: j.author_name };
    LS.set(K.meta(id), m);
    const qi = state.queue.findIndex(x => x.id === id);
    if (qi >= 0) { state.queue[qi].title = m.title; state.queue[qi].author = m.author; persistQueue(); }
    return m;
  } catch (e) {
    return { title: 'YouTube · ' + id, author: '' };
  }
}

/* ---------- rendering ---------- */
function updatePlayBtn() {
  el.btnPlay.textContent = state.expectPlaying ? '⏸' : '▶';
}
function updateBadges() {
  if (state.loopMode === 'ab' && state.a != null && state.b != null) {
    el.badgeLoop.hidden = false;
    el.badgeLoop.textContent = `🔁 ${fmt(state.a)}–${fmt(state.b)}`;
  } else if (state.loopMode === 'whole') {
    el.badgeLoop.hidden = false; el.badgeLoop.textContent = '🔁 whole song';
  } else el.badgeLoop.hidden = true;
  if (state.speed !== 1) { el.badgeSpeed.hidden = false; el.badgeSpeed.textContent = state.speed + '×'; }
  else el.badgeSpeed.hidden = true;
}
function renderLoopUI() {
  document.querySelectorAll('.seg-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.mode === state.loopMode));
  el.abControls.hidden = state.loopMode !== 'ab';
  el.abA.textContent = state.a != null ? fmt(state.a) : '–';
  el.abB.textContent = state.b != null ? fmt(state.b) : '–';
  const d = (() => { try { return eng().dur(); } catch (e) { return 0; } })();
  const showA = state.a != null && d > 0, showB = state.b != null && d > 0;
  el.abMarkA.hidden = !showA; el.abMarkB.hidden = !showB;
  if (showA) el.abMarkA.style.left = (state.a / d * 100) + '%';
  if (showB) el.abMarkB.style.left = (state.b / d * 100) + '%';
  if (state.a != null && state.b != null && d > 0) {
    el.seekAb.hidden = false;
    el.seekAb.style.left = (state.a / d * 100) + '%';
    el.seekAb.style.width = (Math.max(0, state.b - state.a) / d * 100) + '%';
    el.tA.hidden = false; el.tB.hidden = false;
    el.tA.textContent = 'A ' + fmt(state.a); el.tB.textContent = 'B ' + fmt(state.b);
  } else {
    el.seekAb.hidden = true; el.tA.hidden = true; el.tB.hidden = true;
  }
  updateBadges();
}

function persistQueue() {
  LS.set(K.queue, state.queue);
  LS.set(K.queue + '.i', state.qi);
}

function renderQueue() {
  el.qCount.textContent = state.queue.length;
  el.qList.innerHTML = '';
  if (!state.queue.length) {
    el.qList.innerHTML = '<li class="q-empty">Queue is empty — paste links above ⤴</li>';
    return;
  }
  state.queue.forEach((item, i) => {
    const li = document.createElement('li');
    li.className = 'q-item' + (i === state.qi ? ' current' : '');
    const img = document.createElement('img');
    img.src = `https://i.ytimg.com/vi/${item.id}/mqdefault.jpg`; img.alt = ''; img.loading = 'lazy';
    const meta = document.createElement('div'); meta.className = 'q-meta';
    const t = document.createElement('div'); t.className = 'q-title';
    t.textContent = item.title || metaOf(item.id).title || item.id;
    const s = document.createElement('div'); s.className = 'q-sub';
    s.textContent = item.author || metaOf(item.id).author || '';
    meta.append(t, s);
    const btns = document.createElement('div'); btns.className = 'q-btns';
    const mk = (txt, title, fn) => {
      const b = document.createElement('button');
      b.className = 'btn'; b.textContent = txt; b.title = title;
      b.addEventListener('click', e => { e.stopPropagation(); fn(); });
      return b;
    };
    btns.append(
      mk('⬆', 'Move up', () => { if (i > 0) { [state.queue[i - 1], state.queue[i]] = [state.queue[i], state.queue[i - 1]]; if (state.qi === i) state.qi--; else if (state.qi === i - 1) state.qi++; persistQueue(); renderQueue(); } }),
      mk('⬇', 'Move down', () => { if (i < state.queue.length - 1) { [state.queue[i + 1], state.queue[i]] = [state.queue[i], state.queue[i + 1]]; if (state.qi === i) state.qi++; else if (state.qi === i + 1) state.qi--; persistQueue(); renderQueue(); } }),
      mk('✕', 'Remove', () => {
        state.queue.splice(i, 1);
        if (state.qi >= state.queue.length) state.qi = state.queue.length - 1;
        persistQueue(); renderQueue();
      })
    );
    li.append(img, meta, btns);
    li.addEventListener('click', () => playIndex(i));
    el.qList.appendChild(li);
  });
}

function renderLoops() {
  el.loopList.innerHTML = '';
  const rows = LS.keys('lt.preset.')
    .map(k => ({ id: k.slice('lt.preset.'.length), p: LS.get(k, null) }))
    .filter(r => r.p && (r.p.loopMode === 'whole' || (r.p.a != null && r.p.b != null)))
    .sort((x, y) => (y.p.updated || 0) - (x.p.updated || 0));
  if (!rows.length) {
    el.loopList.innerHTML = '<li class="loop-empty">No saved loops yet — set A/B on any song and it lands here.</li>';
    return;
  }
  rows.forEach(({ id, p }) => {
    const m = metaOf(id);
    const li = document.createElement('li');
    li.className = 'loop-item';
    li.innerHTML = `<img src="https://i.ytimg.com/vi/${id}/mqdefault.jpg" alt="" loading="lazy"
        style="width:64px;height:36px;object-fit:cover;border-radius:6px">`;
    const meta = document.createElement('div'); meta.className = 'q-meta';
    const t = document.createElement('div'); t.className = 'q-title'; t.textContent = m.title || id;
    const s = document.createElement('div'); s.className = 'q-sub';
    s.textContent = p.loopMode === 'whole' ? 'whole song' + (p.speed && p.speed !== 1 ? ' · ' + p.speed + '×' : '')
      : `${fmt(p.a)} – ${fmt(p.b)}` + (p.speed && p.speed !== 1 ? ' · ' + p.speed + '×' : '');
    meta.append(t, s);
    const del = document.createElement('button');
    del.className = 'btn'; del.textContent = '✕'; del.title = 'Forget this loop';
    del.addEventListener('click', e => { e.stopPropagation(); LS.del(K.preset(id)); renderLoops(); toast('Loop removed'); });
    li.append(meta, del);
    li.addEventListener('click', () => {
      if (!state.queue.some(x => x.id === id)) { state.queue.push({ id, title: m.title || '', author: m.author || '' }); persistQueue(); }
      playIndex(state.queue.findIndex(x => x.id === id));
    });
    el.loopList.appendChild(li);
  });
}

/* ---------- notes ---------- */
const saveNotesSoon = debounce(() => {
  if (!state.currentId) return;
  LS.set(K.note(state.currentId), el.notes.value);
  el.noteStatus.textContent = 'saved ✓';
  setTimeout(() => { el.noteStatus.textContent = ''; }, 1500);
}, 400);
function loadNotesUI() {
  el.notes.value = state.currentId ? (LS.get(K.note(state.currentId), '') || '') : '';
}

/* ---------- share url ---------- */
const updateShareUrl = debounce(() => {
  if (!state.currentId) return;
  const u = new URL(location.href);
  u.search = '';
  u.searchParams.set('v', state.currentId);
  if (state.loopMode !== 'off') u.searchParams.set('lp', state.loopMode);
  if (state.a != null) u.searchParams.set('a', Math.round(state.a));
  if (state.b != null) u.searchParams.set('b', Math.round(state.b));
  if (state.speed !== 1) u.searchParams.set('sp', state.speed);
  history.replaceState(null, '', u);
}, 600);

async function copyLink() {
  if (!state.currentId) return toast('Nothing playing yet');
  updateShareUrl();
  const url = location.href;
  try { await navigator.clipboard.writeText(url); toast('🔗 Link copied — song + loop points included'); }
  catch (e) {
    const ta = document.createElement('textarea');
    ta.value = url; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('🔗 Link copied'); } catch (er) { toast(url, 6000); }
    ta.remove();
  }
}

/* ---------- export / import ---------- */
function exportData() {
  const dump = { app: 'looptube-music', version: 1, exported: new Date().toISOString(), prefs, queue: state.queue, qi: state.qi, presets: {}, notes: {}, meta: {} };
  LS.keys('lt.preset.').forEach(k => { dump.presets[k.slice(10)] = LS.get(k); });
  LS.keys('lt.note.').forEach(k => { dump.notes[k.slice(8)] = LS.get(k); });
  LS.keys('lt.meta.').forEach(k => { dump.meta[k.slice(8)] = LS.get(k); });
  const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'looptube-music-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  a.click(); URL.revokeObjectURL(a.href);
  toast('⬇ Backup downloaded');
}
function importData(file) {
  const r = new FileReader();
  r.onload = () => {
    try {
      const d = JSON.parse(r.result);
      if (d.app !== 'looptube-music') throw new Error('not a looptube backup');
      Object.assign(prefs, d.prefs || {}); LS.set(K.prefs, prefs);
      state.queue = d.queue || []; state.qi = d.qi || -1; persistQueue();
      Object.entries(d.presets || {}).forEach(([id, v]) => LS.set(K.preset(id), v));
      Object.entries(d.notes || {}).forEach(([id, v]) => LS.set(K.note(id), v));
      Object.entries(d.meta || {}).forEach(([id, v]) => LS.set(K.meta(id), v));
      applyVolume(); renderQueue(); renderLoops(); loadNotesUI();
      toast('⬆ Backup restored (' + state.queue.length + ' songs)');
    } catch (e) { toast('⚠️ Not a valid backup file'); }
  };
  r.readAsText(file);
}

/* ---------- seek bar dragging ---------- */
function seekFromEvent(e) {
  const rect = el.seekbar.querySelector('.seek-track').getBoundingClientRect();
  const frac = clamp((e.clientX - rect.left) / rect.width, 0, 1);
  let d = 0; try { d = eng().dur(); } catch (er) {}
  el.seekFill.style.width = (frac * 100) + '%';
  el.seekMarker.style.left = (frac * 100) + '%';
  if (d > 0) el.tCur.textContent = fmt(frac * d);
  return frac * d;
}
el.seekbar.addEventListener('pointerdown', e => {
  if (!state.currentId) return;
  state.seeking = true;
  el.seekbar.setPointerCapture(e.pointerId);
  seekFromEvent(e);
});
el.seekbar.addEventListener('pointermove', e => { if (state.seeking) seekFromEvent(e); });
['pointerup', 'pointercancel'].forEach(ev =>
  el.seekbar.addEventListener(ev, e => {
    if (!state.seeking) return;
    state.seeking = false;
    doSeek(seekFromEvent(e));
  }));

/* ============================================================
   UI WIRING
   ============================================================ */
el.urlForm.addEventListener('submit', e => {
  e.preventDefault();
  const id = parseVideoId(el.urlInput.value);
  if (!id) return toast('⚠️ Could not find a video ID in that text');
  const t = parseTimeParam((() => { try { return new URL(el.urlInput.value.trim()).searchParams.get('t'); } catch (er) { return null; } })());
  if (t > 0) state.pendingSeek = t;
  el.urlInput.value = '';
  loadTrack(id, { autoplay: true });
});

$('btn-q-add').addEventListener('click', () => {
  const ids = extractVideoIds(el.qInput.value);
  if (!ids.length) return toast('⚠️ No YouTube links found');
  const fresh = ids.filter(id => !state.queue.some(x => x.id === id));
  if (!fresh.length) return toast('Those are already in the queue');
  fresh.forEach(id => state.queue.push({ id, title: '', author: '' }));
  el.qInput.value = '';
  persistQueue(); renderQueue();
  toast('＋ Added ' + fresh.length + ' song' + (fresh.length > 1 ? 's' : ''));
  fresh.forEach(id => fetchMeta(id).then(() => renderQueue()));
});
$('btn-q-play').addEventListener('click', () => {
  if (!state.queue.length) return toast('Queue is empty');
  playIndex(state.qi >= 0 ? state.qi : 0);
});
$('btn-q-clear').addEventListener('click', () => {
  state.queue = []; state.qi = -1; persistQueue(); renderQueue(); toast('Queue cleared');
});
el.btnShuffle.addEventListener('click', () => {
  state.shuffle = !state.shuffle;
  el.btnShuffle.classList.toggle('active', state.shuffle);
  prefs.shuffle = state.shuffle; LS.set(K.prefs, prefs);
  toast(state.shuffle ? '🔀 Shuffle on' : 'Shuffle off');
});
$('btn-repeat').addEventListener('click', () => {
  const order = ['off', 'all', 'one'];
  state.repeat = order[(order.indexOf(state.repeat) + 1) % 3];
  el.btnRepeat.textContent = '🔁 repeat: ' + (state.repeat === 'off' ? 'off' : state.repeat === 'all' ? 'queue' : 'one');
  el.btnRepeat.classList.toggle('active', state.repeat !== 'off');
  prefs.repeat = state.repeat; LS.set(K.prefs, prefs);
  toast(state.repeat === 'all' ? '🔁 Repeat whole queue' : state.repeat === 'one' ? '🔂 Repeat this song' : 'Repeat off');
});

document.querySelectorAll('.seg-btn').forEach(b =>
  b.addEventListener('click', () => setLoopMode(b.dataset.mode)));
$('btn-set-a').addEventListener('click', () => setPoint('a'));
$('btn-set-b').addEventListener('click', () => setPoint('b'));
$('btn-a-minus').addEventListener('click', () => nudge('a', -1));
$('btn-a-plus').addEventListener('click', () => nudge('a', +1));
$('btn-b-minus').addEventListener('click', () => nudge('b', -1));
$('btn-b-plus').addEventListener('click', () => nudge('b', +1));
$('btn-ab-clear').addEventListener('click', clearAB);

el.btnPlay.addEventListener('click', togglePlay);
$('btn-back').addEventListener('click', () => seekBy(-10));
$('btn-fwd').addEventListener('click', () => seekBy(10));
el.btnNext.addEventListener('click', () => nextTrack());
el.btnPrev.addEventListener('click', () => prevTrack());
$('tap-overlay').addEventListener('click', togglePlay);
el.btnFs.addEventListener('click', toggleFullscreen);

$('btn-speed-down').addEventListener('click', () => speedStep(-1));
$('btn-speed-up').addEventListener('click', () => speedStep(1));
el.speedSlider.addEventListener('input', () => {
  const r = SPEEDS[+el.speedSlider.value];
  if (r && Math.abs(r - state.speed) > 0.001) { state.speed = r; applySpeed(); savePresetSoon(); updateShareUrl(); }
});
$('btn-speed-reset').addEventListener('click', () => { state.speed = 1; applySpeed(); savePresetSoon(); updateShareUrl(); });
el.vol.addEventListener('input', () => setVol(+el.vol.value));
el.btnMute.addEventListener('click', () => { prefs.muted = !prefs.muted; applyVolume(); LS.set(K.prefs, prefs); });

el.sleepMin.addEventListener('change', () => {
  let v = el.sleepMin.value;
  if (v === 'x') {
    const c = prompt('Sleep after how many minutes?', '30');
    if (c == null) { el.sleepMin.value = '0'; return; }
    v = parseFloat(c);
    if (!v || v <= 0) { el.sleepMin.value = '0'; return; }
    const opt = el.sleepMin.querySelector('option[value=x]');
    opt.textContent = v + ' min';
  }
  v = +v;
  if (v > 0) { state.sleepAt = Date.now() + v * 60000; toast('💤 Sleep timer: ' + v + ' min'); }
  else { state.sleepAt = 0; el.sleepLeft.hidden = true; }
});
el.chkBg.addEventListener('change', () => {
  prefs.bg = el.chkBg.checked; LS.set(K.prefs, prefs);
  if (!prefs.bg) bgStop();
  toast(prefs.bg ? '📲 Background playback on' : 'Background playback off');
});

$('btn-audio-mode').addEventListener('click', () => {
  prefs.audioMode = !prefs.audioMode;
  document.body.classList.toggle('audio-mode', prefs.audioMode);
  el.videoArt.hidden = !prefs.audioMode;
  $('btn-audio-mode').classList.toggle('active', prefs.audioMode);
  LS.set(K.prefs, prefs);
  toast(prefs.audioMode ? '🎧 Audio mode — video hidden, sound keeps playing' : 'Video back on');
});
$('btn-share').addEventListener('click', copyLink);
$('btn-export').addEventListener('click', exportData);
$('btn-import').addEventListener('click', () => $('file-import').click());
$('file-import').addEventListener('change', e => { if (e.target.files[0]) importData(e.target.files[0]); e.target.value = ''; });

el.notes.addEventListener('input', saveNotesSoon);
$('btn-note-ts').addEventListener('click', () => {
  const stamp = '[' + fmt(now()) + '] ';
  const pos = el.notes.selectionStart != null ? el.notes.selectionStart : el.notes.value.length;
  el.notes.value = el.notes.value.slice(0, pos) + stamp + el.notes.value.slice(pos);
  el.notes.focus();
  el.notes.selectionStart = el.notes.selectionEnd = pos + stamp.length;
  saveNotesSoon();
});

/* tabs */
document.querySelectorAll('.tab-btn').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('.tab-btn').forEach(x => x.classList.toggle('active', x === b));
  document.querySelectorAll('.tab-page').forEach(p => p.classList.toggle('active', p.id === 'tab-' + b.dataset.tab));
}));

/* help modal */
$('btn-help').addEventListener('click', () => { el.helpModal.hidden = false; });
$('help-close').addEventListener('click', () => { el.helpModal.hidden = true; });
el.helpModal.addEventListener('click', e => { if (e.target === el.helpModal) el.helpModal.hidden = true; });

/* fullscreen */
function toggleFullscreen() {
  const target = el.playerShell;
  if (!document.fullscreenElement && !document.webkitFullscreenElement) {
    (target.requestFullscreen || target.webkitRequestFullscreen || function () {}).call(target);
  } else {
    (document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document);
  }
}

/* ---------- keyboard shortcuts ---------- */
document.addEventListener('keydown', e => {
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  if (e.key === 'Escape' && !el.helpModal.hidden) { el.helpModal.hidden = true; return; }
  const k = e.key.toLowerCase();

  if (e.ctrlKey || e.metaKey) {
    switch (k) {
      case 'b': seekBy(-10); break;
      case 'l': cycleLoop(); break;
      case 'p': togglePlay(); break;
      case 'u': speedStep(1); break;
      case 'j': speedStep(-1); break;
      default: return;
    }
    e.preventDefault(); return;
  }
  switch (k) {
    case ' ': togglePlay(); break;
    case 'arrowleft': seekBy(-5); break;
    case 'arrowright': seekBy(5); break;
    case 'arrowup': setVol(prefs.vol + 5); break;
    case 'arrowdown': setVol(prefs.vol - 5); break;
    case 'a': setPoint('a'); break;
    case 'b': setPoint('b'); break;
    case 'x': clearAB(); break;
    case 'l': cycleLoop(); break;
    case 'm': prefs.muted = !prefs.muted; applyVolume(); LS.set(K.prefs, prefs); break;
    case 'n': e.shiftKey ? prevTrack() : nextTrack(); break;
    case 's': el.btnShuffle.click(); break;
    case 'r': $('btn-repeat').click(); break;
    case 'f': toggleFullscreen(); break;
    case '?': el.helpModal.hidden = !el.helpModal.hidden; break;
    default: return;
  }
  e.preventDefault();
});

/* ============================================================
   BOOT
   ============================================================ */
const bootParams = (() => {
  const out = { v: null, lp: null, a: null, b: null, sp: null, t: 0 };
  try {
    const u = new URL(location.href);
    const vid = u.searchParams.get('v') || u.searchParams.get('video');
    if (vid && ID_RE.test(vid)) out.v = vid;
    out.lp = u.searchParams.get('lp');
    out.a = parseFloat(u.searchParams.get('a')); if (isNaN(out.a)) out.a = null;
    out.b = parseFloat(u.searchParams.get('b')); if (isNaN(out.b)) out.b = null;
    out.sp = parseFloat(u.searchParams.get('sp')); if (isNaN(out.sp)) out.sp = null;
    out.t = parseTimeParam(u.searchParams.get('t') || u.searchParams.get('start'));
  } catch (e) {}
  return out;
})();

function applyBootParams() {
  if (bootParams.sp) {
    state.speed = SPEEDS.includes(bootParams.sp)
      ? bootParams.sp
      : SPEEDS.reduce((a, b) => Math.abs(b - bootParams.sp) < Math.abs(a - bootParams.sp) ? b : a);
  } else state.speed = prefs.speed || 1;
  if (!SPEEDS.includes(state.speed)) state.speed = SPEEDS.reduce((a, b) => Math.abs(b - state.speed) < Math.abs(a - state.speed) ? b : a);
  state.shuffle = !!prefs.shuffle; state.repeat = prefs.repeat || 'off';
  el.btnShuffle.classList.toggle('active', state.shuffle);
  if (state.repeat !== 'off') { el.btnRepeat.textContent = '🔁 repeat: ' + (state.repeat === 'all' ? 'queue' : 'one'); el.btnRepeat.classList.add('active'); }
  el.chkBg.checked = !!prefs.bg;
  document.body.classList.toggle('audio-mode', !!prefs.audioMode);
  el.videoArt.hidden = !prefs.audioMode;
  $('btn-audio-mode').classList.toggle('active', !!prefs.audioMode);
  if (bootParams.v) {
    // shared-loop URL: restore a/b/loop from the link itself
    if (bootParams.lp === 'ab' && bootParams.a != null && bootParams.b != null) {
      state.a = bootParams.a; state.b = Math.max(bootParams.a, bootParams.b); state.loopMode = 'ab';
      LS.set(K.preset(bootParams.v), { a: state.a, b: state.b, loopMode: 'ab', speed: state.speed, updated: Date.now() });
    } else if (bootParams.lp === 'whole') { state.loopMode = 'whole'; }
    if (bootParams.t > 0) state.pendingSeek = bootParams.t;
  }
}

applyBootParams();
applySpeedInit();
function applySpeedInit() { el.speedVal.textContent = fmtRate(state.speed); syncSpeedSlider(); updatePitch(); updateBadges(); }
/* ---------- offline / phone storage ---------- */
function fmtMB(n) { return (n / 1048576).toFixed(1) + ' MB'; }

function renderOfflineTab() {
  const items = Offline.list();
  el.offCount.textContent = items.length;
  el.offList.innerHTML = '';
  if (!items.length) {
    el.offList.innerHTML = '<li class="q-empty">Nothing saved yet — tap ⬇ offline on a song, or paste links above.</li>';
  } else {
    items.forEach(m => {
      const li = document.createElement('li');
      li.className = 'q-item' + (m.id === state.currentId && state.offlineActive ? ' current' : '');
      const img = document.createElement('img');
      img.src = `https://i.ytimg.com/vi/${m.id}/mqdefault.jpg`; img.alt = ''; img.loading = 'lazy';
      const metaEl = document.createElement('div'); metaEl.className = 'q-meta';
      const t = document.createElement('div'); t.className = 'q-title'; t.textContent = m.title || m.id;
      const s = document.createElement('div'); s.className = 'q-sub';
      s.textContent = fmtMB(m.size || 0) + ' · saved ' + new Date(m.date).toLocaleDateString() + ' · via ' + (m.tier || '?');
      metaEl.append(t, s);
      const btns = document.createElement('div'); btns.className = 'q-btns';
      const play = document.createElement('button'); play.className = 'btn'; play.textContent = '▶'; play.title = 'Play from phone storage';
      play.addEventListener('click', e => {
        e.stopPropagation();
        if (!state.queue.some(x => x.id === m.id)) { state.queue.push({ id: m.id, title: m.title || '', author: m.author || '' }); persistQueue(); }
        state.offlineActive = true;
        playIndex(state.queue.findIndex(x => x.id === m.id));
      });
      const del = document.createElement('button'); del.className = 'btn'; del.textContent = '✕'; del.title = 'Delete from phone';
      del.addEventListener('click', e => { e.stopPropagation(); Offline.del(m.id).then(renderOfflineTab); toast('Removed from phone'); });
      btns.append(play, del);
      li.append(img, metaEl, btns);
      li.addEventListener('click', () => { play.click(); });
      el.offList.appendChild(li);
    });
  }
  Offline.usage().then(u => {
    el.offStorageLine.textContent = `storage (${Offline.mode()}): ${fmtMB(u.usage)} used` + (u.quota ? ` · ${fmtMB(u.quota)} quota` : '');
  });
  const running = [...Offline.jobs().values()].filter(j => j.phase === 'resolving').length;
  el.offStatus.textContent = running ? '⬇ ' + running + ' download' + (running > 1 ? 's' : '') + ' running…' : '';
}

el.btnOffline.addEventListener('click', () => {
  const id = state.currentId;
  if (!id) return toast('Load a song first');
  if (state.offlineActive) return useOffline(false);
  if (Offline.meta(id)) return useOffline(true);
  const j = Offline.jobs().get(id);
  if (j && j.phase !== 'error') return toast('Download already ' + j.phase + ' (' + (j.percent || 0) + '%)');
  toast('⬇ Downloading to phone…');
  Offline.save(id, job => {
    if (state.currentId === id) updateOfflineBtn();
    renderOfflineTab();
    if (job.phase === 'ready') {
      toast('✅ Saved to phone — will keep playing on lock screen', 4000);
      if (state.currentId === id && state.expectPlaying) useOffline(true);
    }
    if (job.phase === 'error') toast('⚠️ ' + job.error, 6000);
  });
});

el.btnOffDownload.addEventListener('click', async () => {
  const ids = extractVideoIds(el.offInput.value);
  if (!ids.length) return toast('No YouTube links found');
  el.offInput.value = '';
  await Offline.init();
  for (const id of ids) {
    await new Promise(resolve => {
      Offline.save(id, job => { if (job.phase !== 'resolving' && job.phase !== 'working') resolve(); else renderOfflineTab(); });
    });
  }
  renderOfflineTab();
  toast('⬇ Saved ' + ids.length + ' song' + (ids.length > 1 ? 's' : '') + ' to phone');
});

el.btnOffPersist.addEventListener('click', async () => {
  const ok = await Offline.requestPersist();
  toast(ok ? '📌 Browser will keep your saved songs' : 'Browser declined persistent storage (files may be evicted under pressure)');
});
el.btnOffRefresh.addEventListener('click', renderOfflineTab);

el.offEndpointInput.value = LS.get('lt.extractor', '');
el.offTokenInput.value = LS.get('lt.extractor.token', '');
function refreshEndpointHint() {
  const ep = Offline.endpoint();
  const st = ep.base ? (ep.token ? 'token ✓' : 'no token — public instances only') : '(none)';
  el.offEndpointHint.textContent = 'active resolver: ' + (ep.base || '(none)') + ' · ' + st;
}
el.btnOffEndpoint.addEventListener('click', () => {
  const v = el.offEndpointInput.value.trim().replace(/\/+$/, '');
  LS.set('lt.extractor', v);
  refreshEndpointHint();
  toast(v ? 'Resolver saved: ' + v : 'Resolver cleared — public instances only');
});
el.btnOffToken.addEventListener('click', () => {
  const v = el.offTokenInput.value.trim();
  LS.set('lt.extractor.token', v);
  refreshEndpointHint();
  toast(v ? 'Token saved (stored only in this browser)' : 'Token cleared');
});
el.btnOffTokenClear.addEventListener('click', () => {
  LS.set('lt.extractor.token', '');
  el.offTokenInput.value = '';
  refreshEndpointHint();
  toast('Token removed from this browser');
});
refreshEndpointHint();

msBind();
renderQueue(); renderLoops(); loadNotesUI();
if (state.queue.length && state.qi < 0) state.qi = 0;

whenApiReady(createPlayer);
