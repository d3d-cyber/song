// Jugger Arena P1 — CLIENT world: no simulation runs here. The host is
// authoritative; we render its snapshots with interpolation, predict our own
// qwik locally (reconciling against the host), play local SFX from state
// deltas, and ship input to the host at 20 Hz (src/net.js pumps it).
import * as THREE from 'three';
import { CFG } from './config.js';
import { makeAvatar, makeLabel, makePlayerRing, makeSkullRing } from './avatars.js';
import { stepEntityMovement } from './player.js';
import { N_ENTITIES, REMOTE_ENTITY } from './protocol.js';

const INTERP_DELAY = 110;    // ms behind the newest snapshot
const HARD_SYNC_ERR = 2.5;   // m — teleport own avatar if further off than this

export class ClientGame {
  constructor(scene, sfx, hud, arena, ctl) {
    this.scene = scene;
    this.sfx = sfx;
    this.hud = hud;
    this.malA = arena.malA;
    this.malB = arena.malB;
    this.ctl = ctl;            // PlayerController (input capture + camera only)
    this.ownEntity = REMOTE_ENTITY;

    this.snaps = [];           // [{t, snap}] ring buffer
    this.last = null;          // newest snapshot (header state)
    this.prev = null;          // previous header (for SFX deltas)
    this.everSynced = false;   // first snapshot / round resets teleport visuals
    this.state = 'title';

    // visual entities mirroring the host roster
    this.entities = [];
    for (let i = 0; i < N_ENTITIES; i++) {
      const team = i < 5 ? 'A' : 'B';
      const role = i % 5 === 0 ? 'qwik' : i % 5 === 4 ? 'chain' : 'enf';
      const avatar = makeAvatar(team, role);
      scene.add(avatar.group);
      const isOwn = i === this.ownEntity;
      const label = isOwn
        ? makeLabel('YOU', '#ffd23c')
        : i === 0 ? makeLabel('HOST', '#ffb28a')
        : role === 'qwik' ? makeLabel('QWIK', '#a8cdf0')
        : role === 'chain' ? makeLabel('CHAIN', '#a8cdf0')
        : makeLabel('ENF', '#b9ad9c');
      label.position.y = 2.75;
      avatar.group.add(label);
      if (isOwn) avatar.group.add(makePlayerRing());
      this.entities.push({
        pos: new THREE.Vector3(team === 'A' ? -14 : 14, 0, 0),
        vel: new THREE.Vector3(),
        yaw: team === 'A' ? Math.PI / 2 : -Math.PI / 2,
        speed: 0, walkPhase: 0, stunT: 0,
        avatar, label,
      });
    }

    this.skullMesh = null;     // set by main.js via setSkull()
    this.skullRing = makeSkullRing();
    scene.add(this.skullRing);
    this.time = 0;
    this.stones = 0;
    this.carrierIdx = -1;
    this.score = { A: 0, B: 0 };
  }

  setSkull(mesh) { this.skullMesh = mesh; }

  setOwnEntity(idx) {
    // P1 always assigns the team B qwik slot; kept for P2 multi-slot play
    this.ownEntity = idx;
  }

  // ---- inbound -----------------------------------------------------------
  pushSnapshot(snap, t) {
    const first = !this.everSynced;
    const reset = this.prev && (
      snap.stones < this.prev.stones ||                                  // round reset
      (snap.state === 'countdown' && this.prev.state !== 'countdown') ||
      (snap.state === 'over' && this.prev.state !== 'over')
    );

    this.snaps.push({ t, snap });
    if (this.snaps.length > 24) this.snaps.shift();

    if (first || reset) {
      this.everSynced = true;
      this.applySnapshot(snap);          // teleport all visuals to authority
      this.snaps = [{ t, snap }];        // fresh interpolation window
    }

    // reconcile own prediction against authority
    const me = this.entities[this.ownEntity];
    const auth = snap.ents[this.ownEntity];
    if (auth) {
      const dx = me.pos.x - auth.x, dz = me.pos.z - auth.z;
      const err = Math.hypot(dx, dz);
      if (err > HARD_SYNC_ERR || this.state !== 'live') {
        me.pos.set(auth.x, 0, auth.z);
        me.vel.set(0, 0, 0);
      } else if (err > 0.05) {
        me.pos.x += (auth.x - me.pos.x) * 0.2;
        me.pos.z += (auth.z - me.pos.z) * 0.2;
      }
    }
  }

  onMeta(m) {
    if (m.k === 'banner') this.banner(m.text, m.sub, m.cls);
    else if (m.k === 'status') this.hud.status.textContent = m.text;
    else if (m.k === 'over') {
      const w = m.winner === 'A' ? 'RUST' : 'STEEL';
      this.hud.winnerTxt.textContent = `${w} WINS`;
      this.hud.winnerTxt.style.color = m.winner === 'A' ? '#ff9a63' : '#7fb6e8';
      this.hud.finalScore.textContent = `${m.scoreA} — ${m.scoreB} · ${m.rounds || ''} rounds`;
      this.hud.overOv.classList.remove('hidden');
      this.sfx.fanfare(m.winner === 'A');
    }
  }

  // ---- local SFX from state deltas ---------------------------------------
  soundDeltas(snap) {
    const p = this.prev;
    if (!p) return;
    if (snap.state === 'live' && p.state !== 'live') this.sfx.horn();
    if (snap.stones > p.stones) this.sfx.tick(snap.stones % 10 === 0);
    if (snap.scoreA > p.scoreA || snap.scoreB > p.scoreB) this.sfx.score();
    if (snap.carrierIdx !== -1 && p.carrierIdx === -1) this.sfx.pickup();
    const me = snap.ents[this.ownEntity];
    const mePrev = p.ents?.[this.ownEntity];
    if (me && mePrev && me.stunT > 0 && mePrev.stunT <= 0) this.sfx.hit();
  }

  // ---- per frame ---------------------------------------------------------
  update(dt, now) {
    this.time += dt;

    // newest header + SFX deltas
    const newest = this.snaps[this.snaps.length - 1];
    if (newest && newest.snap !== this.prev) {
      this.prev = newest.snap;
      this.last = newest.snap;
      this.soundDeltas(newest.snap);
      this.state = newest.snap.state;
      this.applyHeader(newest.snap);
    }

    // interpolate everyone EXCEPT own avatar at INTERP_DELAY behind newest
    const rt = now - INTERP_DELAY;
    let s0 = null, s1 = null;
    for (let i = this.snaps.length - 1; i >= 0; i--) {
      if (this.snaps[i].t <= rt) { s0 = this.snaps[i]; s1 = this.snaps[i + 1] || null; break; }
    }
    if (!s0) s0 = this.snaps[0] || null;
    if (s0) {
      const a = s1 ? Math.min(1, Math.max(0, (rt - s0.t) / Math.max(1, s1.t - s0.t))) : 1;
      const A = s0.snap, B = s1 ? s1.snap : s0.snap;
      for (let i = 0; i < N_ENTITIES; i++) {
        if (i === this.ownEntity && this.state === 'live') continue; // predicted below
        const e = this.entities[i], ea = A.ents[i], eb = B.ents[i];
        e.pos.set(ea.x + (eb.x - ea.x) * a, 0, ea.z + (eb.z - ea.z) * a);
        let dy = eb.yaw - ea.yaw;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        e.yaw = ea.yaw + dy * a;
        e.stunT = eb.stunT;
      }
      // skull (free = interpolated; carried = above carrier head)
      if (A.carrierIdx === -1 && B.carrierIdx === -1) {
        this.skullPos = { x: A.skull.x + (B.skull.x - A.skull.x) * a, z: A.skull.z + (B.skull.z - A.skull.z) * a };
      }
      this.carrierIdx = B.carrierIdx;
    }

    // own prediction: local input drives our qwik (only while live, not stunned)
    const me = this.entities[this.ownEntity];
    if (this.state === 'live') {
      const { mx, mz, sprint } = this.ctl.getInputDir();
      const stunned = me.stunT > 0;
      stepEntityMovement(me, stunned ? 0 : mx, stunned ? 0 : mz, !stunned && sprint, dt, CFG.player.walk, CFG.player.sprint);
    }

    // visuals
    for (let i = 0; i < N_ENTITIES; i++) {
      const e = this.entities[i];
      const av = e.avatar;
      av.group.position.set(e.pos.x, 0, e.pos.z);
      av.group.rotation.y = e.yaw;
      av.setStunned(e.stunT > 0);
      e.walkPhase += dt * (2.2 + e.speed * 1.8);
      av.setWalk(e.walkPhase, this.state === 'live' ? Math.min(1, e.speed / 4.5) : 0);
      av.update(dt);
    }
    // carried skull bobbs above the carrier
    if (this.skullMesh) {
      if (this.carrierIdx >= 0 && this.carrierIdx < N_ENTITIES) {
        const c = this.entities[this.carrierIdx];
        this.skullMesh.position.set(c.pos.x, CFG.skull.carryHeight + Math.sin(this.time * 3) * CFG.skull.bobAmp, c.pos.z);
        this.skullMesh.rotation.y = this.time * 1.2;
      } else if (this.skullPos) {
        this.skullMesh.position.set(this.skullPos.x, 0.28, this.skullPos.z);
        this.skullMesh.rotation.y = Math.sin(this.time * 0.8) * 0.3;
      }
    }
    this.skullRing.visible = this.carrierIdx === -1 && this.state !== 'title';
    if (this.skullPos) {
      this.skullRing.position.set(this.skullPos.x, 0.02, this.skullPos.z);
      this.skullRing.material.opacity = 0.22 + 0.25 * (0.5 + 0.5 * Math.sin(this.time * 5));
    }

    // own-player HUD
    const stunned = me.stunT > 0;
    this.hud.vignette.style.opacity = stunned ? '1' : '0';
    this.hud.stunTxt.style.opacity = stunned ? '1' : '0';
    if (stunned) this.hud.stunTxt.textContent = `STUNNED ${Math.max(0, me.stunT).toFixed(1)}s`;
    this.hud.carryTag.style.opacity = this.carrierIdx === this.ownEntity ? '1' : '0';

    this.ctl.updateCamera(dt, me);
  }

  applyHeader(s) {
    if (s.state !== this._lastHudState) {
      this._lastHudState = s.state;
      if (s.state === 'countdown') this.hud.status.textContent = `ROUND ${s.round} — GET READY`;
      else if (s.state === 'live') this.hud.status.textContent = `ROUND ${s.round} — LIVE`;
      else if (s.state === 'over') this.hud.status.textContent = 'match over';
    }
    this.hud.scoreA.textContent = s.scoreA;
    this.hud.scoreB.textContent = s.scoreB;
    this.hud.roundNo.textContent = 'R' + s.round;
    const left = Math.max(0, CFG.match.stonesPerRound - s.stones);
    if (this.hud.stones.textContent !== String(left)) {
      this.hud.stones.textContent = left;
      this.hud.stones.classList.toggle('low', left <= 10);
    }
    if (s.state === 'countdown') {
      this.hud.countdown.classList.remove('hidden');
      const n = Math.max(1, Math.ceil(s.stateT));
      if (this.hud.cdNum.textContent !== String(n)) this.hud.cdNum.textContent = String(n);
    } else {
      this.hud.countdown.classList.add('hidden');
    }
  }

  applySnapshot(s) {
    for (let i = 0; i < N_ENTITIES; i++) {
      const e = this.entities[i];
      e.pos.set(s.ents[i].x, 0, s.ents[i].z);
      e.yaw = s.ents[i].yaw;
      e.stunT = s.ents[i].stunT;
      e.vel.set(0, 0, 0);
      e.speed = 0;
    }
    this.skullPos = { x: s.skull.x, z: s.skull.z };
    this.carrierIdx = s.carrierIdx;
  }

  banner(text, sub, cls) {
    this.hud.bannerText.textContent = text;
    this.hud.bannerText.className = cls || '';
    this.hud.bannerSub.textContent = sub || '';
    this.hud.banner.classList.add('show');
    clearTimeout(this._bt);
    this._bt = setTimeout(() => this.hud.banner.classList.remove('show'), 2200);
  }
}
