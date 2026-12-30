// Jugger Arena — bootstrap: renderer, squads, HUD wiring, main loop.
import * as THREE from 'three';
import { CFG } from './config.js';
import { buildArena, makeSkull } from './arena.js';
import { makeAvatar, makeLabel, makePlayerRing } from './avatars.js';
import { SFX } from './audio.js';
import { Game } from './game.js';
import { PlayerController } from './player.js';
import { BotAI } from './bots.js';

// ---- crash bar (so failures are visible, not a black screen) ----------
const errbar = document.getElementById('errbar');
function showErr(msg) {
  errbar.style.display = 'block';
  errbar.textContent = (errbar.textContent ? errbar.textContent + '\n' : '') + msg;
}
window.addEventListener('error', (e) => showErr(`✖ ${e.message}  @${(e.filename || '').split('/').pop()}:${e.lineno}`));
window.addEventListener('unhandledrejection', (e) =>
  showErr(`✖ promise: ${(e.reason && e.reason.message) || e.reason}`));

// ---- HUD refs ---------------------------------------------------------
const $ = (id) => document.getElementById(id);
const hud = {
  scoreA: $('scoreA'), scoreB: $('scoreB'), roundNo: $('roundNo'), stones: $('stones'),
  status: $('status'), vignette: $('vignette'), stunTxt: $('stunTxt'), carryTag: $('carryTag'),
  countdown: $('countdown'), cdNum: $('cdNum'),
  banner: $('banner'), bannerText: $('bannerText'), bannerSub: $('bannerSub'),
  titleOv: $('titleOv'), overOv: $('overOv'), winnerTxt: $('winnerTxt'), finalScore: $('finalScore'),
};

// ---- renderer & scene --------------------------------------------------
const app = $('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 400);

const arena = buildArena(scene);
const sfx = new SFX();

// ---- squads ------------------------------------------------------------
const playerCtl = new PlayerController(camera, renderer.domElement);

function makeEntity(team, role, idx, isPlayer) {
  const avatar = makeAvatar(team, role);
  scene.add(avatar.group);
  const label =
    isPlayer ? makeLabel('YOU', '#ffd23c') :
    role === 'qwik' ? makeLabel('QWIK', team === 'A' ? '#ffb28a' : '#a8cdf0') :
    role === 'chain' ? makeLabel('CHAIN', team === 'A' ? '#ffb28a' : '#a8cdf0') :
    makeLabel('ENF', '#b9ad9c');
  label.position.y = 2.75;
  avatar.group.add(label);
  if (isPlayer) avatar.group.add(makePlayerRing());

  const e = {
    kind: isPlayer ? 'player' : 'bot',
    team, role, eIdx: idx,
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    yaw: 0, speed: 0, walkPhase: 0,
    stunT: 0, swingCd: 0, swingRequest: false,
    avatar,
  };
  if (!isPlayer) e.ai = new BotAI(e);
  return e;
}

// team A: player qwik + 3 enforcers + 1 chain
const player = makeEntity('A', 'qwik', 0, true);
const entities = [player];
for (let i = 0; i < 3; i++) entities.push(makeEntity('A', 'enf', i, false));
entities.push(makeEntity('A', 'chain', 0, false));
// team B: full bot squad
entities.push(makeEntity('B', 'qwik', 0, false));
for (let i = 0; i < 3; i++) entities.push(makeEntity('B', 'enf', i, false));
entities.push(makeEntity('B', 'chain', 0, false));

// ---- the game ----------------------------------------------------------
const game = new Game(scene, sfx, hud, arena, playerCtl, player);
window.__GAME = game; // debug/testing handle (headless harness reads state from here)
game.entities = entities;
const skullMesh = makeSkull();
scene.add(skullMesh);
game.setSkull(skullMesh);
game.resetRound();

// ---- buttons -----------------------------------------------------------
$('startBtn').addEventListener('click', () => { sfx.ensure(); game.startMatch(); });
$('againBtn').addEventListener('click', () => { sfx.ensure(); game.startMatch(); });

// ---- main loop ---------------------------------------------------------
addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// render one frame immediately (also helps headless-test harnesses), then loop
renderer.render(scene, camera);
let last = performance.now();
window.__BOOTED = false;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (game.state === 'title') playerCtl.updateTitleCamera(now / 1000);
  game.update(dt);
  renderer.render(scene, camera);
  if (!window.__BOOTED) window.__BOOTED = true;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
console.log('jugger-arena booted — P0 build');
