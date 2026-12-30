// Jugger Arena — post-apocalyptic arena construction (all geometry is
// procedural: zero asset downloads, the whole game ships as code).
import * as THREE from 'three';
import { CFG } from './config.js';

const F = CFG.field;

// deterministic RNG so the arena always looks the same
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const mat = (color, opts = {}) =>
  new THREE.MeshLambertMaterial({ color, ...opts });

function box(w, h, d, color, x, y, z, ry = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
  m.position.set(x, y, z); m.rotation.y = ry;
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

// ---- octagon boundary math (also used by entities) -------------------
export const HALF_L = F.halfL, HALF_W = F.halfW, CLIP = F.cornerClip;

export function clampToField(p) {
  // rectangle clamp first
  if (p.x > HALF_L) p.x = HALF_L; else if (p.x < -HALF_L) p.x = -HALF_L;
  if (p.z > HALF_W) p.z = HALF_W; else if (p.z < -HALF_W) p.z = -HALF_W;
  // then fold corners back along the 45° cut
  const ax = Math.abs(p.x), az = Math.abs(p.z);
  const cx = HALF_L - CLIP, cz = HALF_W - CLIP;
  if (ax > cx && az > cz) {
    const over = (ax - cx) + (az - cz) - CLIP;
    if (over > 0) {
      p.x -= Math.sign(p.x) * over / 2;
      p.z -= Math.sign(p.z) * over / 2;
    }
  }
  return p;
}

// ---- the field -------------------------------------------------------
export function buildArena(scene) {
  const rng = mulberry32(1337);

  // dusk sky + dust fog
  scene.background = new THREE.Color(0x1c1610);
  scene.fog = new THREE.FogExp2(0x2b2118, 0.013);

  // lights
  const hemi = new THREE.HemisphereLight(0x8a7a68, 0x241c12, 1.7);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffd9a0, 2.4);
  sun.position.set(18, 30, 12);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -26; sun.shadow.camera.right = 26;
  sun.shadow.camera.top = 26; sun.shadow.camera.bottom = -26;
  sun.shadow.camera.far = 80;
  sun.shadow.bias = -0.0004;
  scene.add(sun);
  scene.add(new THREE.AmbientLight(0x38302a, 0.6));

  // wasteland ground (extends beyond the fence)
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(140, 100),
    mat(0x5c5040)
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  ground.receiveShadow = true;
  scene.add(ground);

  // the play field: sand rectangle + clipped corners painted dark
  const field = new THREE.Mesh(
    new THREE.PlaneGeometry(HALF_L * 2, HALF_W * 2),
    mat(0x77664e)
  );
  field.rotation.x = -Math.PI / 2;
  field.position.y = 0;
  field.receiveShadow = true;
  scene.add(field);
  // corner cut patches (wasteland color over the field corners)
  const cornerGeo = new THREE.PlaneGeometry(CLIP * Math.SQRT2 + 0.1, CLIP * Math.SQRT2 + 0.1);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const c = new THREE.Mesh(cornerGeo, mat(0x5c5040));
    c.rotation.x = -Math.PI / 2;
    c.rotation.z = 0;
    c.position.set(sx * (HALF_L - CLIP / 2), 0.005, sz * (HALF_W - CLIP / 2));
    c.rotation.z = -sx * Math.PI / 4;
    c.receiveShadow = true;
    scene.add(c);
  }

  // field markings
  const lineMat = mat(0xcfc4ae, { transparent: true, opacity: 0.75 });
  const addFlat = (geo, x, z, ry = 0) => {
    const m = new THREE.Mesh(geo, lineMat);
    m.rotation.x = -Math.PI / 2; m.rotation.z = ry;
    m.position.set(x, 0.015, z);
    scene.add(m);
    return m;
  };
  addFlat(new THREE.RingGeometry(1.8, 2.05, 40), 0, 0);                 // center circle
  addFlat(new THREE.PlaneGeometry(0.18, HALF_W * 2), 0, 0);             // center line
  // chain zones (triangles at each end, faint)
  for (const s of [-1, 1]) {
    const zoneMat = mat(s < 0 ? CFG.colors.teamA : CFG.colors.teamB, { transparent: true, opacity: 0.12 });
    const tri = new THREE.Mesh(new THREE.CircleGeometry(6.5, 3, 0, Math.PI / 3 * 2), zoneMat);
    tri.rotation.x = -Math.PI / 2;
    tri.position.set(s * (HALF_L - 3.2), 0.012, 0);
    tri.scale.set(0.8, 1, 1);
    scene.add(tri);
  }

  // ---- scrap barrier fence around the octagon -------------------------
  const fenceMat = mat(0x4a3d2e);
  const postMat = mat(0x3a2f22);
  const segs = [
    // 8 segments of the octagon: [x1,z1,x2,z2]
    [-HALF_L + CLIP, -HALF_W, -HALF_L + CLIP, HALF_W],       // west
    [HALF_L - CLIP, -HALF_W, HALF_L - CLIP, HALF_W],         // east
    [-HALF_L + CLIP, -HALF_W, HALF_L - CLIP, -HALF_W],       // north side
    [-HALF_L + CLIP, HALF_W, HALF_L - CLIP, HALF_W],         // south side
    [-HALF_L, -HALF_W + CLIP, -HALF_L + CLIP, -HALF_W],      // 4 corners
    [-HALF_L, HALF_W - CLIP, -HALF_L + CLIP, HALF_W],
    [HALF_L, -HALF_W + CLIP, HALF_L - CLIP, -HALF_W],
    [HALF_L, HALF_W - CLIP, HALF_L - CLIP, HALF_W],
  ];
  for (const [x1, z1, x2, z2] of segs) {
    const dx = x2 - x1, dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const mid = new THREE.Mesh(new THREE.BoxGeometry(len, 0.85, 0.3), fenceMat);
    mid.position.set((x1 + x2) / 2, 0.42, (z1 + z2) / 2);
    mid.rotation.y = -Math.atan2(dz, dx);
    mid.castShadow = true; mid.receiveShadow = true;
    scene.add(mid);
    // top rail, slightly askew (scrap look)
    const rail = new THREE.Mesh(new THREE.BoxGeometry(len, 0.12, 0.18), postMat);
    rail.position.set((x1 + x2) / 2, 0.92 + rng() * 0.08, (z1 + z2) / 2);
    rail.rotation.y = -Math.atan2(dz, dx);
    rail.rotation.z = (rng() - 0.5) * 0.04;
    scene.add(rail);
    // posts
    const n = Math.max(2, Math.round(len / 4));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 1.25, 6), postMat);
      post.position.set(x1 + dx * t, 0.62, z1 + dz * t);
      post.castShadow = true;
      scene.add(post);
    }
  }

  // ---- mals (goal mounds) at ±x --------------------------------------
  for (const s of [-1, 1]) {
    const teamColor = s < 0 ? CFG.colors.teamA : CFG.colors.teamB;
    const g = new THREE.Group();
    // scrap mound (frustum)
    const mound = new THREE.Mesh(
      new THREE.CylinderGeometry(0.85, 1.7, 1.15, 8),
      mat(0x3a332a)
    );
    mound.position.y = 0.57;
    mound.castShadow = true; mound.receiveShadow = true;
    g.add(mound);
    // hollow rim ring (team glow)
    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(0.72, 0.1, 10, 24),
      mat(teamColor, { emissive: teamColor, emissiveIntensity: 0.9 })
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 1.12;
    g.add(rim);
    // flag pole + banner
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.4, 6), postMat);
    pole.position.set(0, 1.7, 0.9);
    pole.castShadow = true;
    g.add(pole);
    const flag = new THREE.Mesh(
      new THREE.PlaneGeometry(1.3, 0.8),
      new THREE.MeshBasicMaterial({ color: teamColor, side: THREE.DoubleSide })
    );
    flag.position.set(0.68, 2.9, 0.9);
    g.add(flag);
    g.position.set(s * CFG.mal.x, 0, 0);
    scene.add(g);
  }

  // ---- center pedestal for the skull ----------------------------------
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.8, 0.35, 8), mat(0x44403a));
  ped.position.set(0, 0.17, 0);
  ped.castShadow = true; ped.receiveShadow = true;
  scene.add(ped);

  // ---- wasteland props (outside the fence + far scatter) --------------
  const propColors = [0x6b5a3f, 0x74513a, 0x55534c, 0x5e4a33];
  const addProp = (x, z) => {
    const r = rng();
    if (r < 0.45) { // crate
      const s = 0.7 + rng() * 0.8;
      const m = box(s, s, s, propColors[(rng() * 4) | 0], x, s / 2, z, rng() * Math.PI);
      scene.add(m);
      if (rng() < 0.5) scene.add(box(s * 0.8, s * 0.8, s * 0.8, 0x5a4a33, x + (rng() - .5), s + s * 0.4, z + (rng() - .5), rng() * Math.PI));
    } else if (r < 0.75) { // barrel
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.38, 0.95, 10), mat(0x74513a));
      m.position.set(x, 0.47, z); m.rotation.y = rng() * Math.PI;
      m.castShadow = true; m.receiveShadow = true;
      scene.add(m);
    } else { // tire
      const m = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.16, 8, 16), mat(0x232019));
      m.rotation.x = Math.PI / 2 + (rng() - 0.5) * 0.3;
      m.position.set(x, 0.16, z);
      m.castShadow = true; m.receiveShadow = true;
      scene.add(m);
    }
  };
  // ring of props just outside the fence
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + rng() * 0.2;
    const R = 26 + rng() * 6;
    addProp(Math.cos(a) * R, Math.sin(a) * R * 0.65);
  }
  // far wasteland silhouettes (dead trees / poles)
  for (let i = 0; i < 14; i++) {
    const a = rng() * Math.PI * 2;
    const R = 42 + rng() * 22;
    const x = Math.cos(a) * R, z = Math.sin(a) * R * 0.7;
    const h = 2.5 + rng() * 3;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.16, h, 5), mat(0x2c251c));
    pole.position.set(x, h / 2, z);
    pole.rotation.z = (rng() - 0.5) * 0.35;
    scene.add(pole);
    if (rng() < 0.6) { // crossbar → gallows/telegraph look
      scene.add(box(1.4 + rng(), 0.08, 0.08, 0x2c251c, x, h - rng() * 0.8, z, rng() * Math.PI));
    }
  }
  // distant ridge line
  const ridge = new THREE.Mesh(
    new THREE.CylinderGeometry(60, 60, 2.4, 12, 1, true),
    mat(0x241d15)
  );
  ridge.position.y = 1.2;
  scene.add(ridge);

  // returns points of interest
  return {
    malA: new THREE.Vector3(-CFG.mal.x, 0, 0),
    malB: new THREE.Vector3(CFG.mal.x, 0, 0),
  };
}

// ---- the skull (the "jugg": foam dog-skull ball) ----------------------
export function makeSkull() {
  const g = new THREE.Group();
  const bone = mat(CFG.colors.bone);
  // cranium
  const cr = new THREE.Mesh(new THREE.SphereGeometry(0.34, 14, 12), bone);
  cr.scale.set(1, 0.85, 1.1);
  cr.position.y = 0.34;
  g.add(cr);
  // snout
  const sn = box(0.34, 0.22, 0.34, CFG.colors.bone, 0, 0.2, 0.34);
  sn.castShadow = true;
  g.add(sn);
  // eye sockets
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.085, 8, 8), new THREE.MeshBasicMaterial({ color: 0x120d09 }));
    eye.position.set(s * 0.14, 0.38, 0.22);
    g.add(eye);
  }
  // fangs
  for (const s of [-1, 1]) {
    const f = box(0.05, 0.1, 0.05, CFG.colors.bone, s * 0.09, 0.08, 0.42);
    g.add(f);
  }
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}
