// Jugger Arena — bot AI (team B full squad + team A enforcers/chain).
// Deliberately simple steering + FSM: enough for a lively match, cheap
// enough for P1 where the host browser simulates everyone.
import * as THREE from 'three';
import { CFG } from './config.js';
import { clampToField } from './arena.js';

const _v = new THREE.Vector3();

export class BotAI {
  constructor(entity) {
    this.e = entity;
    this.repathT = 0;
    this.wander = Math.random() * Math.PI * 2;
  }

  update(dt, game) {
    const e = this.e;
    if (e.stunT > 0) { e.vel.set(0, 0, 0); return; }

    const skull = game.skull;
    let tx, tz; // steering target
    let wantSwing = false;

    if (e.role === 'qwik') {
      // enemy qwik: unarmed skull-runner
      if (skull.carrier === e) {
        // carry to the enemy mal (team A mal at -x)
        tx = game.malA.x; tz = 0;
        // dodge the nearest defender
        let threat = null, td = 1e9;
        for (const o of game.entities) {
          if (o.team === e.team || o.role === 'qwik') continue;
          const d = o.pos.distanceTo(e.pos);
          if (d < td) { td = d; threat = o; }
        }
        if (threat && td < 5) {
          const ax = e.pos.x - threat.pos.x, az = e.pos.z - threat.pos.z;
          const n = Math.hypot(ax, az) || 1;
          tx += (ax / n) * 6; tz += (az / n) * 6;
        }
      } else if (!skull.carrier) {
        tx = skull.pos.x; tz = skull.pos.z; // grab the free skull
      } else {
        // shadow the carrier, wait for a drop
        tx = skull.carrier.pos.x; tz = skull.carrier.pos.z;
      }
    } else if (e.role === 'chain') {
      // goalie: locked to own defensive triangle (|x| ≥ zone, own side)
      const side = e.team === 'B' ? 1 : -1;
      const zoneX = side * (CFG.field.halfL - 3.4);
      // intercept enemy qwik entering the zone
      let prey = null, pd = 1e9;
      for (const o of game.entities) {
        if (o.team === e.team) continue;
        if (Math.sign(o.pos.x || side) !== side) continue;
        const d = o.pos.distanceTo(e.pos);
        if (d < pd) { pd = d; prey = o; }
      }
      if (prey && Math.abs(prey.pos.x) > CFG.chain.zone - 1) {
        tx = prey.pos.x; tz = prey.pos.z; wantSwing = true;
      } else {
        this.wander += dt * 0.6;
        tx = zoneX; tz = Math.sin(this.wander) * 3.5;
      }
      // hard clamp to the zone
      if (side * tx < CFG.chain.zone) tx = side * CFG.chain.zone;
    } else {
      // enforcer
      let target = null, best = -1;
      for (const o of game.entities) {
        if (o.team === e.team) continue;
        let w = 10 - o.pos.distanceTo(e.pos);
        if (o.role === 'qwik' && game.skull.carrier === o) w += 8; // hunt the carrier
        if (o.stunT > 0) w -= 9;                                    // skip kneeling prey
        if (w > best) { best = w; target = o; }
      }
      if (target) {
        tx = target.pos.x; tz = target.pos.z;
        const d = target.pos.distanceTo(e.pos);
        if (d < (e.role === 'chain' ? CFG.chain.range : CFG.hit.range)) wantSwing = true;
      } else { tx = e.pos.x; tz = e.pos.z; }
    }

    // ---- steering -----------------------------------------------------
    const maxSpd = e.role === 'qwik' ? CFG.bot.qwikSpeed : CFG.bot.speed;
    let dx = tx - e.pos.x, dz = tz - e.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.35) { dx /= dist; dz /= dist; } else { dx = 0; dz = 0; }

    // separation from other entities (avoid stacking)
    for (const o of game.entities) {
      if (o === e) continue;
      const sx = e.pos.x - o.pos.x, sz = e.pos.z - o.pos.z;
      const sd = Math.hypot(sx, sz);
      if (sd < 1.1 && sd > 0.001) {
        const push = (1.1 - sd) * 2.2;
        dx += (sx / sd) * push; dz += (sz / sd) * push;
      }
    }

    const n = Math.hypot(dx, dz) || 1;
    const desiredX = (dx / n) * maxSpd * Math.min(1, dist / 1.2);
    const desiredZ = (dz / n) * maxSpd * Math.min(1, dist / 1.2);
    const k = Math.min(1, dt * CFG.bot.accel / 5);
    e.vel.x += (desiredX - e.vel.x) * k;
    e.vel.z += (desiredZ - e.vel.z) * k;

    e.pos.x += e.vel.x * dt;
    e.pos.z += e.vel.z * dt;
    clampToField(e.pos);
    if (e.role === 'chain') {
      const side = e.team === 'B' ? 1 : -1;
      if (side * e.pos.x < CFG.chain.zone) e.pos.x = side * CFG.chain.zone;
    }

    // face movement / target
    const faceX = wantSwing && e.role !== 'qwik' && dist > 0.35 ? dx : e.vel.x;
    const faceZ = wantSwing && e.role !== 'qwik' && dist > 0.35 ? dz : e.vel.z;
    if (Math.hypot(faceX, faceZ) > 0.3) {
      const want = Math.atan2(faceX, faceZ);
      let d = want - e.yaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      e.yaw += d * Math.min(1, dt * 9);
    }
    e.speed = Math.hypot(e.vel.x, e.vel.z);

    // swing request (game validates range/arc and applies the hit)
    if (wantSwing && e.swingCd <= 0 && e.role !== 'qwik') {
      e.swingRequest = true;
    }
  }
}
