// Jugger Arena — the referee: rules, state machine, stone clock, scoring.
// P0: single-browser sim (player + bots). P1 will move this exact loop
// behind a host-authoritative P2P sync (see src/net.js).
import * as THREE from 'three';
import { CFG } from './config.js';
import { makeSkullRing } from './avatars.js';
import { stepEntityMovement } from './player.js';

const TEAM_NAME = { A: 'RUST', B: 'STEEL' };

export class Game {
  constructor(scene, sfx, hud, arena, playerCtl, playerEntity, hooks = {}) {
    this.scene = scene;
    this.sfx = sfx;
    this.hud = hud;               // DOM refs
    this.malA = arena.malA;       // team A defends this; team B scores here
    this.malB = arena.malB;
    this.playerCtl = playerCtl;
    this.player = playerEntity;
    this.entities = [playerEntity];
    this.hooks = hooks;           // P1: {onBanner, onStatus, onEvent, onRemoteSwap}

    this.state = 'title';         // title | countdown | live | point | roundend | over
    this.stateT = 0;
    this.score = { A: 0, B: 0 };
    this.round = 1;
    this.stones = 0;              // stones elapsed this round
    this.stoneT = 0;
    this.lastStatus = '';
    this.time = 0;

    // the skull
    this.skullMesh = null;        // set by main.js via setSkull()
    this.skullRing = makeSkullRing();
    scene.add(this.skullRing);
    this.skull = {
      pos: new THREE.Vector3(0, 0.28, 0),
      carrier: null,
      immunityT: 0,
    };
  }

  setSkull(mesh) { this.skullMesh = mesh; }

  // ------------------------------------------------------------------
  startMatch() {
    this.score.A = 0; this.score.B = 0;
    this.round = 1;
    this.hud.titleOv.classList.add('hidden');
    this.hud.overOv.classList.add('hidden');
    this.resetRound();
    this.setState('countdown', 3.0);
  }

  resetRound() {
    // starting formations: everyone at their own end, qwiks behind the line
    const spots = {
      A: { qwik: [-16.5, 0], enf: [[-13, -4.5], [-13, 4.5], [-11.5, 0]], chain: [-16, 2.2] },
      B: { qwik: [16.5, 0], enf: [[13, -4.5], [13, 4.5], [11.5, 0]], chain: [16, -2.2] },
    };
    for (const e of this.entities) {
      const s = spots[e.team][e.role];
      const p = e.role === 'enf' ? s[e.eIdx % s.length] : s;
      e.pos.set(p[0], 0, p[1]);
      e.vel.set(0, 0, 0);
      e.yaw = e.team === 'A' ? Math.PI / 2 : -Math.PI / 2;
      e.stunT = 0; e.swingCd = 0; e.swingRequest = false; e.speed = 0;
      e.walkPhase = 0;
      e.avatar.setStunned(false);
      e.avatar.group.position.set(e.pos.x, 0, e.pos.z);
      e.avatar.group.rotation.y = e.yaw;
    }
    if (this.playerCtl.vel) { this.playerCtl.vel.x = 0; this.playerCtl.vel.z = 0; }
    this.skull.pos.set(0, 0.28, 0);
    this.skull.carrier = null;
    this.skull.immunityT = 0;
    this.stones = 0; this.stoneT = 0;
  }

  setState(s, t) {
    this.state = s; this.stateT = t;
    if (s === 'countdown') this.hud.countdown.classList.remove('hidden');
    else this.hud.countdown.classList.add('hidden');
  }

  // ------------------------------------------------------------------
  update(dt) {
    this.time += dt;

    switch (this.state) {
      case 'title':
        break;
      case 'countdown': {
        this.stateT -= dt;
        const n = Math.max(1, Math.ceil(this.stateT));
        if (this.hud.cdNum.textContent !== String(n)) this.hud.cdNum.textContent = String(n);
        if (this.stateT <= 0) {
          this.setState('live', 0);
          this.sfx.horn();
          this.status(`ROUND ${this.round} — LIVE`);
        }
        break;
      }
      case 'live':
        this.liveTick(dt);
        break;
      case 'point':
      case 'roundend':
        this.stateT -= dt;
        if (this.stateT <= 0) {
          if (this.score.A >= CFG.match.points || this.score.B >= CFG.match.points) {
            this.matchOver();
          } else {
            this.round++;
            this.resetRound();
            this.setState('countdown', 3.0);
          }
        }
        break;
      case 'over':
        break;
    }
    this.postUpdate(dt);
  }

  // full simulation step (state === 'live')
  liveTick(dt) {
    // stone clock — the drumbeat (1 stone = CFG.stone.seconds)
    this.stoneT += dt;
    while (this.stoneT >= CFG.stone.seconds) {
      this.stoneT -= CFG.stone.seconds;
      this.stones++;
      this.sfx.tick(this.stones % 10 === 0);
    }
    if (this.stones >= CFG.match.stonesPerRound) {
      this.banner('STONEOUT', `${TEAM_NAME.A} ${this.score.A} — ${this.score.B} ${TEAM_NAME.B}`, '');
      this.setState('roundend', 2.4);
      return;
    }

    // entity brains + movement
    for (const e of this.entities) {
      if (e.stunT > 0) {
        e.stunT -= dt;
        e.vel.set(0, 0, 0);
        e.speed = 0;
        if (e.stunT <= 0) e.avatar.setStunned(false);
      } else if (e.kind === 'player') {
        this.playerCtl.update(dt, e, this);
      } else if (e.kind === 'remote') {
        // remote human (P1): world-space input from the client, same kinematics
        const r = e.remote;
        const stale = performance.now() - (r.t || 0) > 3000;
        stepEntityMovement(
          e,
          stale ? 0 : r.mx,
          stale ? 0 : r.mz,
          !stale && r.sprint,
          dt,
          CFG.player.walk,
          CFG.player.sprint
        );
      } else {
        e.ai.update(dt, this);
      }
      if (e.swingCd > 0) e.swingCd -= dt;
    }

    // resolve swings
    for (const e of this.entities) {
      if (e.swingRequest) {
        e.swingRequest = false;
        this.processSwing(e);
      }
    }

    // skull pickup
    const sk = this.skull;
    if (sk.immunityT > 0) sk.immunityT -= dt;
    if (!sk.carrier && sk.immunityT <= 0) {
      for (const e of this.entities) {
        if (e.role !== 'qwik' || e.stunT > 0) continue;
        if (e.pos.distanceTo(sk.pos) < CFG.skull.pickup) {
          sk.carrier = e;
          this.sfx.pickup();
          if (e === this.player) this.status('CARRYING — RUN FOR THE MAL!');
          else this.status('ENEMY QWIK HAS THE SKULL');
          break;
        }
      }
    }

    // scoring
    if (sk.carrier) {
      const mal = sk.carrier.team === 'A' ? this.malB : this.malA;
      if (sk.carrier.pos.distanceTo(mal) < CFG.mal.scoreDist) {
        this.pointFor(sk.carrier.team);
        return;
      }
    }
  }

  processSwing(a) {
    const W = a.role === 'chain' ? CFG.chain : CFG.hit;
    a.swingCd = W.cooldown;
    a.avatar.triggerSwing();
    // best target in reach and in front (small grace on the arc)
    let best = null, bd = 1e9;
    for (const o of this.entities) {
      if (o.team === a.team || o.stunT > 0) continue;
      const dx = o.pos.x - a.pos.x, dz = o.pos.z - a.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > W.range || d >= bd) continue;
      const ang = Math.atan2(dx, dz);
      let diff = ang - a.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      if (Math.abs(diff) > W.arc / 2 + 0.25) continue;
      best = o; bd = d;
    }
    if (best) this.stunEntity(best, W.stun);
  }

  // P1: hand an entity to a remote human (on) or back to bot AI (off)
  setRemoteControl(idx, on) {
    const e = this.entities[idx];
    if (!e) return;
    if (on) {
      e.kind = 'remote';
      e._aiCtor = e.ai ? Object.getPrototypeOf(e.ai).constructor : e._aiCtor;
      e.ai = null;
      e.remote = { mx: 0, mz: 0, sprint: false, t: 0 };
    } else {
      e.kind = 'bot';
      e.remote = null;
      if (!e.ai) e.ai = new e._aiCtor(e);
    }
    this.hooks.onRemoteSwap?.(idx, on);
  }

  stunEntity(t, sec) {
    t.stunT = sec;
    t.avatar.setStunned(true);
    this.sfx.hit();
    if (this.skull.carrier === t) this.dropSkull(t);
    if (t === this.player) this.status('STUNNED — YOU DROPPED IT' + (this.skull.carrier === t ? '' : ''));
  }

  dropSkull(carrier) {
    const sk = this.skull;
    sk.carrier = null;
    sk.pos.set(
      carrier.pos.x + Math.sin(carrier.yaw) * 0.6,
      0.28,
      carrier.pos.z + Math.cos(carrier.yaw) * 0.6
    );
    sk.immunityT = CFG.skull.dropImmunity;
    this.status('SKULL LOOSE AT CENTER');
  }

  pointFor(team) {
    this.score[team]++;
    this.sfx.score();
    this.banner(`POINT — ${TEAM_NAME[team]}`, `score ${this.score.A} — ${this.score.B}`, team.toLowerCase());
    this.setState('point', 2.8);
    this.status(team === 'A' ? 'NICE JUG!' : 'THEY SCORED — RESET AND RUSH');
    this.hooks.onEvent?.('point', { team, scoreA: this.score.A, scoreB: this.score.B });
  }

  matchOver() {
    const winner = this.score.A > this.score.B ? 'A' : 'B';
    this.hud.winnerTxt.textContent = `${TEAM_NAME[winner]} WINS`;
    this.hud.winnerTxt.style.color = winner === 'A' ? '#ff9a63' : '#7fb6e8';
    this.hud.finalScore.textContent = `${this.score.A} — ${this.score.B} · ${this.round} round${this.round > 1 ? 's' : ''}`;
    this.hud.overOv.classList.remove('hidden');
    this.sfx.fanfare(winner === 'A');
    this.setState('over', 0);
    this.status('match over');
    this.hooks.onEvent?.('over', { winner, scoreA: this.score.A, scoreB: this.score.B, rounds: this.round });
  }

  // ------------------------------------------------------------------
  // visuals & HUD, every frame, all states
  postUpdate(dt) {
    const live = this.state === 'live';

    // avatar transforms + procedural walk
    for (const e of this.entities) {
      const av = e.avatar;
      av.group.position.set(e.pos.x, 0, e.pos.z);
      av.group.rotation.y = e.yaw;
      const spd = e.speed || 0;
      e.walkPhase = (e.walkPhase || 0) + dt * (2.2 + spd * 1.8);
      av.setWalk(e.walkPhase, live ? Math.min(1, spd / 4.5) : 0);
      av.update(dt);
    }

    // skull mesh
    const sk = this.skull;
    if (this.skullMesh) {
      if (sk.carrier) {
        this.skullMesh.position.set(
          sk.carrier.pos.x,
          CFG.skull.carryHeight + Math.sin(this.time * 3) * CFG.skull.bobAmp,
          sk.carrier.pos.z
        );
        this.skullMesh.rotation.y = this.time * 1.2;
      } else {
        this.skullMesh.position.copy(sk.pos);
        this.skullMesh.rotation.y = Math.sin(this.time * 0.8) * 0.3;
      }
    }
    this.skullRing.visible = !sk.carrier && this.state !== 'title';
    this.skullRing.position.set(sk.pos.x, 0.02, sk.pos.z);
    this.skullRing.material.opacity = 0.22 + 0.25 * (0.5 + 0.5 * Math.sin(this.time * 5));

    // HUD
    this.hud.scoreA.textContent = this.score.A;
    this.hud.scoreB.textContent = this.score.B;
    this.hud.roundNo.textContent = 'R' + this.round;
    const left = Math.max(0, CFG.match.stonesPerRound - this.stones);
    if (this.hud.stones.textContent !== String(left)) {
      this.hud.stones.textContent = left;
      this.hud.stones.classList.toggle('low', left <= 10);
    }
    // player stun + carry UI
    const stunned = this.player.stunT > 0;
    this.hud.vignette.style.opacity = stunned ? '1' : '0';
    this.hud.stunTxt.style.opacity = stunned ? '1' : '0';
    if (stunned) this.hud.stunTxt.textContent = `STUNNED ${this.player.stunT.toFixed(1)}s`;
    const carrying = this.skull.carrier === this.player;
    this.hud.carryTag.style.opacity = carrying ? '1' : '0';

    // camera follows the player in every state except title
    if (this.state !== 'title') this.playerCtl.updateCamera(dt, this.player);
  }

  status(s) {
    if (s !== this.lastStatus) {
      this.lastStatus = s;
      this.hud.status.textContent = s;
      this.hooks.onStatus?.(s);
    }
  }

  banner(text, sub, teamClass) {
    this.hud.bannerText.textContent = text;
    this.hud.bannerText.className = teamClass || '';
    this.hud.bannerSub.textContent = sub;
    this.hud.banner.classList.add('show');
    clearTimeout(this._bt);
    this._bt = setTimeout(() => this.hud.banner.classList.remove('show'), 2200);
    this.hooks.onBanner?.(text, sub, teamClass);
  }
}
