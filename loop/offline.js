/* ============================================================
   offline.js — LoopTube Music "works with the screen locked"
   Downloads real audio files into the PHONE (OPFS — Origin
   Private File System, with IndexedDB fallback) and plays them
   through a plain <audio> element. iOS keeps <audio> playing
   on the lock screen (podcast behaviour) — unlike the YouTube
   iframe, which iOS suspends.

   Resolver chain (get bytes for a video id):
     1. configured resolver server  (POST /api/download → poll → /audio/<id>.m4a)
     2. public instances, tried from the PHONE (residential IP passes bot walls):
        Invidious /latest_version?local=true · Piped audioStreams
     3. manual: open cobalt.new (top-level navigation is always allowed)
   ============================================================ */
'use strict';

const Offline = (() => {
  const DEFAULT_ENDPOINT = 'https://writers-clinics-reliance-mounting.trycloudflare.com';
  // NOTE: no token baked in — paste your resolver token in the Offline tab (stored only in this browser's localStorage)
  const META_PREFIX = 'lt.offline.';

  let dir = null;               // OPFS directory handle
  let idb = null;               // IndexedDB handle (fallback)
  let mode = 'none';            // opfs | idb | none
  const jobs = new Map();       // id -> {phase, percent, error}
  const listeners = new Set();  // progress callbacks

  /* ---------- tiny LS meta helpers ---------- */
  const meta = id => LS.get(META_PREFIX + id, null);
  const setMeta = (id, m) => LS.set(META_PREFIX + id, m);
  const delMeta = id => LS.del(META_PREFIX + id);
  const has = id => !!(meta(id) || jobs.get(id));
  const list = () => LS.keys(META_PREFIX).map(k => LS.get(k)).filter(Boolean).sort((a, b) => (b.date || 0) - (a.date || 0));

  function endpoint() {
    const base = (LS.get('lt.extractor', '') || DEFAULT_ENDPOINT).replace(/\/+$/, '');
    return { base, token: LS.get('lt.extractor.token', '') || '' };
  }

  /* ---------- storage init ---------- */
  async function init() {
    try {
      if (navigator.storage && navigator.storage.getDirectory) {
        const root = await navigator.storage.getDirectory();
        dir = await root.getDirectoryHandle('audio', { create: true });
        mode = 'opfs';
        return mode;
      }
    } catch (e) {}
    try {
      idb = await new Promise((resolve, reject) => {
        const rq = indexedDB.open('looptube-offline', 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore('files');
        rq.onsuccess = () => resolve(rq.result);
        rq.onerror = () => reject(rq.error);
      });
      mode = 'idb';
    } catch (e) { mode = 'none'; }
    return mode;
  }

  function idbTx(mode_, fn) {
    return new Promise((resolve, reject) => {
      const tx = idb.transaction('files', mode_);
      const rq = fn(tx.objectStore('files'));
      rq.onsuccess = () => resolve(rq.result);
      rq.onerror = () => reject(rq.error);
    });
  }

  async function put(id, blob) {
    if (mode === 'opfs') {
      const fh = await dir.getFileHandle(id + '.m4a', { create: true });
      const w = await fh.createWritable();
      await w.write(blob);
      await w.close();
    } else if (mode === 'idb') {
      await idbTx('readwrite', s => s.put(blob, id));
    } else throw new Error('no storage available on this browser');
  }

  async function getBlob(id) {
    if (mode === 'opfs') {
      const fh = await dir.getFileHandle(id + '.m4a');
      return await fh.getFile();                       // File — Safari plays it directly
    }
    if (mode === 'idb') return await idbTx('readonly', s => s.get(id));
    return null;
  }

  async function del(id) {
    if (mode === 'opfs') { try { await dir.removeEntry(id + '.m4a'); } catch (e) {} }
    else if (mode === 'idb') { await idbTx('readwrite', s => s.delete(id)); }
    delMeta(id);
  }

  const urls = new Map();                              // id -> objectURL cache
  async function url(id) {
    if (urls.has(id)) return urls.get(id);
    const blob = await getBlob(id);
    if (!blob) return null;
    const u = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: 'audio/mp4' }));
    urls.set(id, u);
    return u;
  }

  async function usage() {
    try {
      const e = await navigator.storage.estimate();
      return { usage: e.usage || 0, quota: e.quota || 0 };
    } catch (e) { return { usage: 0, quota: 0 }; }
  }

  async function requestPersist() {
    try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch (e) {}
    return false;
  }

  /* ---------- progress plumbing ---------- */
  function onChange(fn) { listeners.add(fn); }
  function emit() { const snap = {}; jobs.forEach((v, k) => { snap[k] = v; }); listeners.forEach(fn => { try { fn(snap); } catch (e) {} }); }

  /* ---------- resolver tier 1: our server ---------- */
  async function serverSave(id, onPct) {
    const { base, token } = endpoint();
    if (!base || !token) throw new Error('no resolver URL/token configured');
    const H = { 'x-token': token, 'Content-Type': 'application/json' };   // token in header, never in URLs/logs
    const r = await fetch(`${base}/api/download`, {
      method: 'POST', headers: H,
      body: JSON.stringify({ url: 'https://www.youtube.com/watch?v=' + id })
    });
    if (r.status === 401) throw new Error('resolver rejected the token — check Offline settings');
    if (r.status === 429) throw new Error('resolver rate limit hit — try later');
    if (!r.ok) throw new Error('resolver ' + r.status);
    let last = -1;
    for (let i = 0; i < 320; i++) {                    // up to ~8 min
      await new Promise(res => setTimeout(res, 1500));
      let st;
      try { st = await (await fetch(`${base}/api/status/${id}`, { headers: { 'x-token': token } })).json(); } catch (e) { continue; }
      if (st.percent !== last) { last = st.percent; onPct && onPct(Math.min(60, (st.percent || 0) * 0.6)); }
      if (st.state === 'ready') break;
      if (st.state === 'error') throw new Error(st.error || 'resolver failed');
      if (i === 319) throw new Error('resolver timeout');
    }
    // fetch bytes → OPFS with progress (60→100%)
    const audio = await fetch(`${base}/audio/${id}.m4a`, { headers: { 'x-token': token } });
    if (!audio.ok) throw new Error('audio fetch ' + audio.status);
    const total = +(audio.headers.get('content-length') || 0);
    let blob;
    if (audio.body && total) {
      const reader = audio.body.getReader();
      const chunks = []; let seen = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); seen += value.length;
        onPct && onPct(60 + Math.round(seen / total * 40));
      }
      blob = new Blob(chunks, { type: 'audio/mp4' });
    } else {
      blob = await audio.blob();
      onPct && onPct(100);
    }
    return { blob, title: null, author: null };
  }

  /* ---------- resolver tier 2: public instances (tried from the phone) ---------- */
  const INV_INSTANCES = ['inv.nadeko.net', 'invidious.tiekoetter.com', 'yt.chocolatemoo53.com', 'invidious.nerdvpn.de'];
  const PIPED_INSTANCES = ['api.piped.private.coffee', 'pipedapi.kavin.rocks'];

  async function instanceSave(id, onPct) {
    // a) Invidious local proxy: /latest_version?id=..&itag=140&local=true → proxied m4a w/ CORS
    for (const inst of INV_INSTANCES) {
      try {
        onPct && onPct(8);
        const u = `https://${inst}/latest_version?id=${id}&itag=140&local=true`;
        const r = await fetch(u, { signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined });
        if (!r.ok) continue;
        const ct = r.headers.get('content-type') || '';
        if (!/audio|octet/.test(ct)) continue;
        onPct && onPct(20);
        const buf = await readAll(r, onPct, 20);
        if (buf.byteLength < 20000) continue;          // junk guard
        return { blob: new Blob([buf], { type: 'audio/mp4' }), title: null, author: null };
      } catch (e) {}
    }
    // b) Piped: audioStreams[0..] — googlevideo URLs usually work from residential IPs
    for (const inst of PIPED_INSTANCES) {
      try {
        onPct && onPct(8);
        const r = await fetch(`https://${inst}/streams/${id}`, { signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined });
        if (!r.ok) continue;
        const j = await r.json();
        const auds = (j.audioStreams || []).filter(a => (a.mimeType || '').includes('mp4') || (a.codec || '').includes('mp4a'));
        const pick = auds.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0] || (j.audioStreams || [])[0];
        if (!pick || !pick.url) continue;
        const ar = await fetch(pick.url, { signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined });
        if (!ar.ok) continue;
        onPct && onPct(20);
        const buf = await readAll(ar, onPct, 20);
        if (buf.byteLength < 20000) continue;
        const type = (pick.mimeType || 'audio/mp4').split(';')[0];
        return { blob: new Blob([buf], { type }), title: j.title || null, author: j.author || null };
      } catch (e) {}
    }
    throw new Error('no public instance reachable');
  }

  async function readAll(r, onPct, startPct) {
    if (!r.body) return await r.arrayBuffer();
    const total = +(r.headers.get('content-length') || 0);
    const reader = r.body.getReader();
    const chunks = []; let seen = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); seen += value.length;
      if (total) onPct && onPct(startPct + Math.min(78, Math.round(seen / total * 78)));
    }
    return concat(chunks);
  }
  function concat(chunks) {
    const total = chunks.reduce((a, c) => a + c.length, 0);
    const out = new Uint8Array(total); let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out.buffer;
  }

  /* ---------- public API ---------- */
  async function save(id, onPct) {
    if (jobs.get(id) && jobs.get(id).phase !== 'error') return;   // already running/done
    const job = { phase: 'resolving', percent: 2, error: '' };
    jobs.set(id, job); emit();
    onPct && onPct(job);
    const report = p => { job.percent = p; emit(); onPct && onPct(job); };
    try {
      let out = null, tier = '';
      const ep = endpoint();
      if (ep.base && ep.token) {
        try { job.phase = 'resolving (server)'; emit(); out = await serverSave(id, report); tier = 'server'; }
        catch (e) { log3('server tier failed: ' + e.message); }
      }
      if (!out) {
        try { job.phase = 'resolving (public instances)'; emit(); out = await instanceSave(id, report); tier = 'instances'; }
        catch (e) { log3('instances tier failed: ' + e.message); }
      }
      if (!out) throw new Error('all resolvers failed — try the manual link in the Offline tab');
      report(98);
      await put(id, out.blob);
      const m = meta(id) || {};
      setMeta(id, {
        id, title: out.title || m.title || ('YouTube · ' + id),
        author: out.author || m.author || '',
        size: out.blob.size, mime: out.blob.type || 'audio/mp4',
        date: Date.now(), tier
      });
      job.phase = 'ready'; job.percent = 100; emit();
      requestPersist();
    } catch (e) {
      job.phase = 'error'; job.error = e.message || String(e); emit();
    }
  }

  function log3(m) { try { console.info('[offline]', m); } catch (e) {} }

  return {
    init, save, del, url, has, meta, list, usage, requestPersist,
    endpoint, onChange, jobs: () => jobs, mode: () => mode
  };
})();
