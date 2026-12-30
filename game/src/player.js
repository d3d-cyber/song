// Jugger Arena — player controller: WASD movement (camera-relative),
// sprint, mouse-drag orbit camera. The player is the team A QWIK: unarmed,
// fastest, the only one who may carry the skull (per the sport's rules).
//
// stepEntityMovement() is the single shared kinematics function used by:
//   · the host's local player (this controller)
//   · the host's remote-controlled entity (client input, src/net.js)
//   · the client's local prediction of its own qwik (src/client-game.js)
import { CFG } from './config.js';
import { clampToField } from './arena.js';

// shared: accelerate an entity toward a world-space direction, clamp to the
// field, face the movement. dirX/dirZ need not be normalized.
export function stepEntityMovement(entity, dirX, dirZ, sprint, dt, walkSpd, sprintSpd) {
  const len = Math.hypot(dirX, dirZ);
  const maxSpd = sprint ? sprintSpd : walkSpd;
  const tx = len > 0 ? (dirX / len) * maxSpd : 0;
  const tz = len > 0 ? (dirZ / len) * maxSpd : 0;

  const k = Math.min(1, dt * 5);
  entity.vel.x += (tx - entity.vel.x) * k;
  entity.vel.z += (tz - entity.vel.z) * k;
  if (len === 0) {
    const damp = Math.max(0, 1 - dt * 8);
    entity.vel.x *= damp; entity.vel.z *= damp;
  }

  entity.pos.x += entity.vel.x * dt;
  entity.pos.z += entity.vel.z * dt;
  clampToField(entity.pos);
  entity.speed = Math.hypot(entity.vel.x, entity.vel.z);

  if (entity.speed > 0.4) {
    const want = Math.atan2(entity.vel.x, entity.vel.z);
    let d = want - entity.yaw;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    entity.yaw += d * Math.min(1, dt * 10);
  }
}

const _fwd = { x: 0, z: 1 };

export class PlayerController {
  constructor(camera, dom) {
    this.camera = camera;
    this.keys = new Set();
    this.yaw = 0;          // avatar facing
    this.camYaw = Math.PI / 2; // start looking downfield (toward +x)
    this.camPitch = CFG.cam.pitch;
    this.camDist = CFG.cam.dist;
    this.dragging = false;

    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());

    dom.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.lastX = e.clientX; this.lastY = e.clientY;
    });
    addEventListener('pointerup', () => { this.dragging = false; });
    addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.camYaw -= (e.clientX - this.lastX) * CFG.cam.sensitivity;
      this.camPitch = Math.min(1.15, Math.max(0.08, this.camPitch + (e.clientY - this.lastY) * CFG.cam.sensitivity));
      this.lastX = e.clientX; this.lastY = e.clientY;
    });
    dom.addEventListener('wheel', (e) => {
      this.camDist = Math.min(CFG.cam.maxDist, Math.max(CFG.cam.minDist, this.camDist + Math.sign(e.deltaY) * 0.8));
      e.preventDefault();
    }, { passive: false });
  }

  // raw key state → world-space direction (camera-relative), + sprint flag
  getInputDir() {
    let ix = 0, iz = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) iz += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) iz -= 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) ix -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) ix += 1;
    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    let mx = 0, mz = 0;
    const len = Math.hypot(ix, iz);
    if (len > 0) {
      _fwd.x = Math.sin(this.camYaw); _fwd.z = Math.cos(this.camYaw);
      const rightX = _fwd.z, rightZ = -_fwd.x;
      mx = (_fwd.x * iz + rightX * ix) / len;
      mz = (_fwd.z * iz + rightZ * ix) / len;
    }
    return { mx, mz, sprint };
  }

  // move the host's local player entity by input (only called while live, not stunned)
  update(dt, entity, game) {
    const { mx, mz, sprint } = this.getInputDir();
    stepEntityMovement(entity, mx, mz, sprint, dt, CFG.player.walk, CFG.player.sprint);
    entity.yaw = entity.yaw; // (already faced by stepEntityMovement)
    this.yaw = entity.yaw;
  }

  // cinematic slow orbit for the title screen (called from main loop)
  updateTitleCamera(t) {
    const r = 24;
    this.camera.position.set(Math.sin(t * 0.08) * r, 9 + Math.sin(t * 0.05) * 1.5, Math.cos(t * 0.08) * r);
    this.camera.lookAt(0, 1.2, 0);
  }

  // smooth third-person follow (called every frame by Game.postUpdate)
  updateCamera(dt, entity) {
    const p = entity.pos;
    const cp = this.camPitch, cy = this.camYaw, d = this.camDist;
    const k = Math.min(1, dt * 8);
    const tx = p.x - Math.sin(cy) * Math.cos(cp) * d;
    const ty = p.y + Math.sin(cp) * d + 1.6;
    const tz = p.z - Math.cos(cy) * Math.cos(cp) * d;
    this.camera.position.x += (tx - this.camera.position.x) * k;
    this.camera.position.y += (ty - this.camera.position.y) * k;
    this.camera.position.z += (tz - this.camera.position.z) * k;
    this.camera.lookAt(p.x, p.y + 1.5, p.z);
  }
}
