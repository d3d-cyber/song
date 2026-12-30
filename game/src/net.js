// Jugger Arena P1 — serverless P2P multiplayer over Trystero (vendored, MIT).
//
//   joinRoom({appId, maxUsers: 2}, matchCode)   ← no servers of ours:
//   discovery/signaling rides on public Nostr relays, gameplay flows over
//   direct, end-to-end-encrypted WebRTC data channels.
//
// Topology: HOST-AUTHORITATIVE. The host browser runs the full match sim
// (src/game.js, exactly as P0). Clients:
//   · send input packets (20 Hz, world-space dir + sprint)
//   · render host snapshots (15 Hz) with interpolation
//   · predict their own qwik locally and reconcile against snapshots
//
// Trust model (documented in README): the host is authoritative and could
// cheat; fine for friendly matches. P2 adds SIWE-signed peer identities and
// multi-signed results before anything touches a chain.
//
// Slots: P1 = 1 human per team. The host IS team A's qwik (entity 0);
// one joining client takes over team B's qwik (entity 5) — even mid-match.
// If the client leaves, bot AI resumes that slot.
import { joinRoom } from 'trystero';
import { encodeSnapshot, encodeInput, genMatchCode, decodeJson, decodeSnapshot, REMOTE_ENTITY } from './protocol.js';

export const APP_ID = 'jugger-arena.d3d-cyber.github.io';
const SNAP_HZ = 15;
const INPUT_HZ = 20;

const asUserId = (peer) => (typeof peer === 'string' ? peer : peer?.userId);

// ---------------------------------------------------------------------------
// HOST
// ---------------------------------------------------------------------------
export class NetHost {
  constructor(game, sfx, ui) {
    this.game = game;         // authoritative Game (already constructed)
    this.sfx = sfx;
    this.ui = ui;             // {onLobby(code, peers), onPeers(n), onClientSwap(idx, on)}
    this.code = genMatchCode();
    this.room = null;
    this.clientId = null;     // userId of the joined client (or null)
    this.tick = 0;
    this.snapT = 0;
    this.dbg = { sent: 0, sendErr: '', inputs: 0 };
  }

  async start() {
    this.room = joinRoom({ appId: APP_ID, maxUsers: 2 }, this.code);
    const { userId } = await this.room.getSelf();
    this.selfId = userId;

    this.room.onUserJoin(({ userId }) => {
      if (this.clientId && userId !== this.clientId) return; // (maxUsers caps anyway)
      this.clientId = userId;
      this.game.setRemoteControl(REMOTE_ENTITY, true);
      this.ui.onClientSwap?.(REMOTE_ENTITY, true);
      this.welcome.send(JSON.stringify({ k: 'welcome', entity: REMOTE_ENTITY, host: this.selfId }), { target: userId });
      this.ui.onPeers?.(1);
      this.sfx.pickup();
    });
    this.room.onUserLeave(({ userId }) => {
      if (userId !== this.clientId) return;
      this.clientId = null;
      this.game.setRemoteControl(REMOTE_ENTITY, false);
      this.ui.onClientSwap?.(REMOTE_ENTITY, false);
      this.ui.onPeers?.(0);
    });
    this.room.onError((err) => this.ui.onPeers?.(this.clientId ? 1 : 0, err?.code || ''));

    this.input = this.room.makeAction('input');
    this.snap = this.room.makeAction('snap');
    this.meta = this.room.makeAction('meta');
    this.welcome = this.room.makeAction('hello');

    this.input.onMessage((data, { userId }) => {
      if (userId !== this.clientId) return; // authority: only our client's input counts
      const m = decodeJson(data);
      this.dbg.inputs++;
      this.dbg.lastInputType = data && data.constructor ? data.constructor.name : typeof data;
      if (m && this.game.entities[REMOTE_ENTITY]?.remote) {
        Object.assign(this.game.entities[REMOTE_ENTITY].remote, {
          mx: m.mx || 0, mz: m.mz || 0, sprint: !!m.sp, t: performance.now(),
        });
      }
    });

    this.ui.onLobby?.(this.code, 0);
    return this.code;
  }

  // called from the main loop every frame
  update(dt) {
    if (!this.room) return;
    this.snapT += dt;
    if (this.snapT >= 1 / SNAP_HZ) {
      this.snapT = 0;
      this.tick++;
      const buf = encodeSnapshot(this.tick, this.game);
      if (this.clientId) {
        this.snap.send(buf, { target: this.clientId })
          .then(() => { this.dbg.sent++; })
          .catch((e) => { this.dbg.sendErr = String(e && e.message || e).slice(0, 200); });
      }
    }
  }

  // game hooks (wired in main.js): banners, status, match-over → clients
  sendMeta(obj) {
    if (this.room && this.clientId) {
      this.meta.send(JSON.stringify(obj), { target: this.clientId }).catch(() => {});
    }
  }

  leave() { try { this.room?.leave(); } catch { /* noop */ } this.room = null; }
}

// ---------------------------------------------------------------------------
// CLIENT
// ---------------------------------------------------------------------------
export class NetClient {
  constructor(clientGame, ui) {
    this.cg = clientGame;   // ClientGame (render + prediction)
    this.ui = ui;           // {onStatus(s), onHostLeft(), onWelcome(entity)}
    this.room = null;
    this.hostId = null;
    this.ownEntity = REMOTE_ENTITY;
    this.input = { mx: 0, mz: 0, sprint: false };
    this.seq = 0;
    this.dbg = { received: 0, err: '', firstPayload: '' };
  }

  async join(code) {
    this.room = joinRoom({ appId: APP_ID, maxUsers: 2 }, code);
    const { userId } = await this.room.getSelf();
    this.selfId = userId;

    const hello = this.room.makeAction('hello');
    const input = this.room.makeAction('input');
    const snap = this.room.makeAction('snap');
    const meta = this.room.makeAction('meta');

    // who is the host? peers present at join, or the next one to arrive.
    // NOTE: getPeers() is keyed by *peerId* — the userId lives in the value!
    this.room.onUserJoin(({ userId }) => { if (!this.hostId) this.hostId = userId; });
    const peers = this.room.getPeers();
    const first = Object.values(peers)[0];
    if (first?.userId) this.hostId = first.userId;

    hello.onMessage((data, { userId }) => {
      const m = decodeJson(data);
      if (m && m.k === 'welcome') {
        this.hostId = m.host || userId;
        this.ownEntity = m.entity ?? REMOTE_ENTITY;
        this.cg.setOwnEntity(this.ownEntity);
        this.ui.onWelcome?.(this.ownEntity);
      }
    });
    snap.onMessage((data, { userId }) => {
      if (this.hostId && userId && userId !== this.hostId) return;
      let s = null;
      try { s = decodeSnapshot(data); } catch (e) { this.dbg.err = String(e && e.message || e).slice(0, 200); }
      if (s) { this.dbg.received++; this.cg.pushSnapshot(s, performance.now()); }
      else if (this.dbg.received === 0) { this.dbg.firstPayload = data && data.constructor ? data.constructor.name : typeof data; }
    });
    meta.onMessage((data, { userId }) => {
      if (this.hostId && userId && userId !== this.hostId) return;
      const m = decodeJson(data);
      if (m) this.cg.onMeta(m);
    });
    this.room.onUserLeave(({ userId }) => {
      if (userId === this.hostId) this.ui.onHostLeft?.();
    });

    // input pump (only meaningful while the match is live — cheap otherwise).
    // Targeted sends accept userId or peerId; hostId is a userId.
    this.timer = setInterval(() => {
      if (!this.room) return;
      this.seq++;
      input.send(encodeInput(this.seq, this.input.mx, this.input.mz, this.input.sprint), {
        target: this.hostId,
      }).catch(() => {});
    }, 1000 / INPUT_HZ);

    return true;
  }

  setInput(mx, mz, sprint) { this.input.mx = mx; this.input.mz = mz; this.input.sprint = sprint; }

  leave() {
    clearInterval(this.timer);
    try { this.room?.leave(); } catch { /* noop */ }
    this.room = null;
  }
}
