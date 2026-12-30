// Jugger Arena — blocky R6-style avatars, built 100% from boxes.
// Roblox-like look without any downloaded assets.
import * as THREE from 'three';
import { CFG } from './config.js';

const mat = (color) => new THREE.MeshLambertMaterial({ color });

// text label sprite above the head
export function makeLabel(text, color = '#ffd23c') {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.font = 'bold 34px "Arial Black", Impact, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.strokeText(text, 128, 34);
  ctx.fillStyle = color;
  ctx.fillText(text, 128, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  spr.scale.set(2.0, 0.5, 1);
  return spr;
}

function limb(w, h, d, color) {
  // geometry hangs downward from its pivot (top at y=0)
  const g = new THREE.Group();
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(0, -h / 2, 0);
  const m = new THREE.Mesh(geo, mat(color));
  m.castShadow = true;
  g.add(m);
  return g;
}

/**
 * Build one avatar.
 * team: 'A' | 'B'; role: 'qwik' | 'enf' | 'chain'
 * Returns { group, update(dt), setWalk(phase, mag), triggerSwing(),
 *           setStunned(b), parts, weapon }
 */
export function makeAvatar(team, role) {
  const C = CFG.colors;
  const main = team === 'A' ? C.teamA : C.teamB;
  const dark = team === 'A' ? C.teamADark : C.teamBDark;
  const skin = 0xd8c0a0;
  const metal = 0x555a60;

  const group = new THREE.Group();       // origin at feet, faces +Z
  const body = new THREE.Group();        // sinks when kneeling
  group.add(body);

  const parts = {};

  // torso (welded-plate armor look: main + darker chest plate)
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.0, 0.5), mat(main));
  torso.position.y = 1.45;
  torso.castShadow = true;
  body.add(torso);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.5, 0.55), mat(dark));
  plate.position.y = 1.58;
  body.add(plate);
  parts.torso = torso;

  // head
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.5, 0.52), mat(skin));
  head.position.y = 2.18;
  head.castShadow = true;
  body.add(head);
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.16, 0.1), mat(0x1c1713));
  visor.position.set(0, 2.22, 0.24);
  body.add(visor);
  if (role === 'chain') { // chain gets a scrap helmet
    const helm = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.22, 0.6), mat(metal));
    helm.position.y = 2.48;
    body.add(helm);
  }
  if (role === 'qwik') { // qwik gets a bright scarf tail
    const scarf = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.6, 0.1), mat(C.accent));
    scarf.position.set(0, 1.3, -0.32);
    scarf.rotation.x = 0.5;
    body.add(scarf);
  }

  // limbs (pivot at shoulder / hip)
  const armL = limb(0.26, 0.9, 0.3, main);
  armL.position.set(-0.56, 1.92, 0);
  const armR = limb(0.26, 0.9, 0.3, main);
  armR.position.set(0.56, 1.92, 0);
  const legL = limb(0.34, 0.95, 0.36, dark);
  legL.position.set(-0.22, 0.95, 0);
  const legR = limb(0.34, 0.95, 0.36, dark);
  legR.position.set(0.22, 0.95, 0);
  body.add(armL, armR, legL, legR);
  parts.armL = armL; parts.armR = armR; parts.legL = legL; parts.legR = legR;

  // shoulder pads for enforcers
  if (role !== 'qwik') {
    for (const s of [-1, 1]) {
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.14, 0.42), mat(dark));
      pad.position.set(s * 0.56, 2.02, 0);
      body.add(pad);
    }
  }

  // ---- weapons --------------------------------------------------------
  let weapon = null;
  if (role === 'enf') {
    // spar (Langpompfe): padded pole ~2.2m
    weapon = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 2.3), mat(0x6e5a3c));
    shaft.position.z = 1.0;
    weapon.add(shaft);
    for (const z of [0.4, 1.55, 2.05]) { // padding rings
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.28), mat(0xc9b58e));
      pad.position.z = z;
      weapon.add(pad);
    }
    weapon.position.set(0, -0.82, 0.1);
    armR.add(weapon);
  } else if (role === 'chain') {
    // chain: pole + links + ball (320cm in the sport, shortened here)
    weapon = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 1.5), mat(metal));
    pole.position.z = 0.65;
    weapon.add(pole);
    for (let i = 0; i < 3; i++) {
      const link = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), mat(0x3c4046));
      link.position.set(0, -0.05 - i * 0.16, 1.5 + i * 0.35);
      weapon.add(link);
    }
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 10), mat(0x8a4a2e));
    ball.position.set(0, -0.25, 2.55);
    ball.castShadow = true;
    weapon.add(ball);
    weapon.position.set(0, -0.82, 0.1);
    armR.add(weapon);
  }
  parts.weapon = weapon;

  // ---- animation state -------------------------------------------------
  const anim = { phase: 0, mag: 0, swingT: 0, kneel: 0, kneelTarget: 0, stunTintT: 0 };

  function setWalk(phase, mag) {
    anim.phase = phase; anim.mag = mag;
  }
  function triggerSwing() {
    anim.swingT = 0.42; // seconds of swing animation
  }
  function setStunned(b) {
    anim.kneelTarget = b ? 1 : 0;
    // red tint flash handled via emissive on the torso
    parts.torso.material.emissive = new THREE.Color(b ? 0x7a1408 : 0x000000);
  }

  function update(dt) {
    // kneel lerp
    anim.kneel += (anim.kneelTarget - anim.kneel) * Math.min(1, dt * 10);
    const k = anim.kneel;
    body.position.y = -0.42 * k;
    // walk cycle (suppressed while kneeling)
    const m = anim.mag * (1 - k * 0.9);
    const s = Math.sin(anim.phase);
    legL.rotation.x = s * 0.75 * m + 1.35 * k;
    legR.rotation.x = -s * 0.75 * m + 1.35 * k;
    armL.rotation.x = -s * 0.55 * m - 0.25 * k;
    // right arm: swing animation overrides walk
    if (anim.swingT > 0) {
      anim.swingT -= dt;
      const t = 1 - Math.max(0, anim.swingT) / 0.42;      // 0→1
      const arc = Math.sin(t * Math.PI);                   // rise & fall
      armR.rotation.x = -0.15 - 2.1 * arc;
      armR.rotation.z = 0.25 * arc;
    } else {
      armR.rotation.x = s * 0.55 * m - 0.15 - 0.25 * k;
      armR.rotation.z = 0;
    }
    torso.rotation.x = 0.32 * k;
  }

  return { group, parts, setWalk, triggerSwing, setStunned, update, anim };
}

// glowing ring under the player (Roblox-style selection marker)
export function makePlayerRing() {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.55, 0.8, 28),
    new THREE.MeshBasicMaterial({ color: CFG.colors.accent, transparent: true, opacity: 0.55, side: THREE.DoubleSide })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  return ring;
}

// pulsing white ring under a dropped skull, so it's easy to find
export function makeSkullRing() {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.4, 0.65, 24),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.4, side: THREE.DoubleSide })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.02;
  return ring;
}
