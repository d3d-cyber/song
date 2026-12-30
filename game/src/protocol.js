// Jugger Arena P1 — wire protocol (host-authoritative P2P over Trystero).
//
// Design goals: small packets, no JSON on the hot path, version-proof.
//   input  (client → host, 20 Hz):  JSON string  {s, mx, mz, sp}
//   snap   (host → clients, 15 Hz): Float32Array (204 bytes)
//   meta   (host → clients, rare):  JSON string  {k, ...}   banners/over/welcome
//
// Snapshot layout (50 floats):
//   header (10): tick, stateCode, stateT, round, scoreA, scoreB, stones,
//                skullX, skullZ, carrierIdx (-1 = free)
//   entities (10 × 4): x, z, yaw, stunT
export const N_ENTITIES = 10;
export const SNAP_FLOATS = 10 + N_ENTITIES * 4;

export const STATE_CODE = { title: 0, countdown: 1, live: 2, point: 3, roundend: 4, over: 5 };
const STATE_NAME = ['title', 'countdown', 'live', 'point', 'roundend', 'over'];

export function encodeSnapshot(tick, game) {
  const a = new Float32Array(SNAP_FLOATS);
  const sk = game.skull;
  const carrierIdx = sk.carrier ? game.entities.indexOf(sk.carrier) : -1;
  a[0] = tick;
  a[1] = STATE_CODE[game.state] ?? 0;
  a[2] = game.state === 'countdown' ? Math.max(0, game.stateT) : 0;
  a[3] = game.round;
  a[4] = game.score.A;
  a[5] = game.score.B;
  a[6] = game.stones;
  a[7] = sk.pos.x;
  a[8] = sk.pos.z;
  a[9] = carrierIdx;
  for (let i = 0; i < N_ENTITIES; i++) {
    const e = game.entities[i];
    const o = 10 + i * 4;
    a[o] = e.pos.x;
    a[o + 1] = e.pos.z;
    a[o + 2] = e.yaw;
    a[o + 3] = e.stunT;
  }
  return a;
}

// accepts Float32Array or the Uint8Array Trystero may deliver (copied to a
// fresh, 4-byte-aligned buffer — a view into a larger buffer can be unaligned)
export function decodeSnapshot(data) {
  if (data instanceof Float32Array && data.length >= SNAP_FLOATS) return data;
  let bytes = null;
  if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
  else if (ArrayBuffer.isView(data)) {
    bytes = new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  } else if (Array.isArray(data)) return null;
  else return null;
  if (bytes.byteLength < SNAP_FLOATS * 4) return null;
  const f = new Float32Array(bytes.buffer);
  if (f.length < SNAP_FLOATS) return null;
  return {
    tick: f[0],
    state: STATE_NAME[f[1] | 0] || 'title',
    stateT: f[2],
    round: f[3] | 0,
    scoreA: f[4] | 0,
    scoreB: f[5] | 0,
    stones: f[6] | 0,
    skull: { x: f[7], z: f[8] },
    carrierIdx: f[9] | 0,
    ents: Array.from({ length: N_ENTITIES }, (_, i) => ({
      x: f[10 + i * 4],
      z: f[11 + i * 4],
      yaw: f[12 + i * 4],
      stunT: f[13 + i * 4],
    })),
  };
}

// a received action payload that should be JSON: strings arrive as strings,
// bytes are decoded defensively
export function decodeJson(data) {
  if (typeof data === 'string') { try { return JSON.parse(data); } catch { return null; } }
  if (data instanceof ArrayBuffer) { try { return JSON.parse(new TextDecoder().decode(data)); } catch { return null; } }
  if (data && typeof data === 'object') return data; // already an object
  return null;
}

export function encodeInput(seq, mx, mz, sprint) {
  return JSON.stringify({ s: seq, mx: +mx.toFixed(3), mz: +mz.toFixed(3), sp: sprint ? 1 : 0 });
}

// unambiguous 5-char match codes (no 0/O/1/I/L)
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function genMatchCode() {
  let s = '';
  for (let i = 0; i < 5; i++) s += CODE_CHARS[(Math.random() * CODE_CHARS.length) | 0];
  return s;
}

// entity slot of the remote human player (team B qwik) in P1
export const REMOTE_ENTITY = 5;
