// Jugger Arena — bootstrap: renderer, squads, HUD wiring, main loop, and
// the P1 netcode modes: PRACTICE (P0 solo), HOST (authoritative + Trystero
// room), CLIENT (join by code, snapshot rendering + local prediction).
import * as THREE from 'three';
import { CFG } from './config.js';
import { buildArena, makeSkull } from './arena.js';
import { makeAvatar, makeLabel, makePlayerRing } from './avatars.js';
import { SFX } from './audio.js';
import { Game } from './game.js';
import { PlayerController } from './player.js';
import { BotAI } from './bots.js';
import { ClientGame } from './client-game.js';
import { NetHost, NetClient } from './net.js';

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
  lobbyOv: $('lobbyOv'), lobbyCode: $('lobbyCode'), lobbyStatus: $('lobbyStatus'),
  netMsg: $('netMsg'), joinCode: $('joinCode'),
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
const playerCtl = new PlayerController(camera, renderer.domElement);

// ---- entities (host/practice roster; the client builds its own mirrors) --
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
    team, role, eIdx: idx, label,
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    yaw: 0, speed: 0, walkPhase: 0,
    stunT: 0, swingCd: 0, swingRequest: false,
    avatar,
  };
  if (!isPlayer) e.ai = new BotAI(e);
  return e;
}

// ---- mode state ---------------------------------------------------------
let game = null;        // host/practice: authoritative Game
let clientGame = null;  // client: snapshot renderer
let netHost = null;
let netClient = null;
let mode = 'title';
window.__MODE = mode;

function relabel(idx, text, color) {
  const e = game?.entities[idx];
  if (!e) return;
  const spr = makeLabel(text, color);
  spr.position.y = 2.75;
  e.avatar.group.remove(e.label);
  e.avatar.group.add(spr);
  e.label = spr;
}

// ---- P0: practice (unchanged behavior; host reuses it without autostart) -
function startPractice(autoStart = true) {
  const player = makeEntity('A', 'qwik', 0, true);
  const entities = [player];
  for (let i = 0; i < 3; i++) entities.push(makeEntity('A', 'enf', i, false));
  entities.push(makeEntity('A', 'chain', 0, false));
  entities.push(makeEntity('B', 'qwik', 0, false));
  for (let i = 0; i < 3; i++) entities.push(makeEntity('B', 'enf', i, false));
  entities.push(makeEntity('B', 'chain', 0, false));

  game = new Game(scene, sfx, hud, arena, playerCtl, player);
  window.__GAME = game;
  game.entities = entities;
  const skullMesh = makeSkull();
  scene.add(skullMesh);
  game.setSkull(skullMesh);
  game.resetRound();
  mode = 'practice';
  window.__MODE = mode;
  hud.titleOv.classList.add('hidden');
  if (autoStart) game.startMatch();
}

// ---- P1: host -----------------------------------------------------------
async function startHost() {
  sfx.ensure();
  startPractice(false); // the host plays the same sim (entity 0 = their qwik); match starts from the lobby
  mode = 'host';
  window.__MODE = mode;

  const hooks = {
    onBanner: (text, sub, cls) => netHost?.sendMeta({ k: 'banner', text, sub, cls }),
    onStatus: (text) => netHost?.sendMeta({ k: 'status', text }),
    onEvent: (kind, payload) => {
      if (kind === 'over') netHost?.sendMeta({ k: 'over', ...payload });
    },
    onRemoteSwap: (idx, on) => relabel(idx, on ? 'P2' : 'QWIK', on ? '#a8cdf0' : '#ffb28a'),
  };
  // re-attach the P1 hooks to the just-created game
  game.hooks = hooks;

  netHost = new NetHost(game, sfx, {
    onLobby: (code, peers) => {
      hud.lobbyCode.textContent = code;
      hud.lobbyOv.classList.remove('hidden');
      hud.lobbyStatus.textContent = 'waiting for a player to join…';
    },
    onPeers: (n, errCode) => {
      hud.lobbyStatus.textContent =
        n > 0 ? 'player connected — they take the enemy QWIK' :
        errCode === 'room-full' ? 'room already has 2 players' :
        'waiting for a player to join…';
      $('lobbyStart').textContent = '▶ START MATCH';
    },
  });
  window.__NET = netHost;
  try {
    await netHost.start();
  } catch (err) {
    showErr('✖ host: ' + (err?.message || err));
  }

  $('lobbyStart').addEventListener('click', () => {
    sfx.ensure();
    hud.lobbyOv.classList.add('hidden');
    game.startMatch();
    netHost.sendMeta({ k: 'banner', text: 'MATCH START', sub: 'host started the match', cls: '' });
  });
}

// ---- P1: client ---------------------------------------------------------
async function startClient(code) {
  sfx.ensure();
  code = (code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4,6}$/.test(code)) {
    hud.netMsg.textContent = 'enter the 5-letter code from the host';
    return;
  }
  hud.netMsg.textContent = 'connecting…';
  hud.titleOv.classList.add('hidden');
  hud.status.textContent = 'connecting to ' + code + '…';

  clientGame = new ClientGame(scene, sfx, hud, arena, playerCtl);
  window.__CLIENT = clientGame;
  const skullMesh = makeSkull();
  scene.add(skullMesh);
  clientGame.setSkull(skullMesh);

  netClient = new NetClient(clientGame, {
    onStatus: (s) => { hud.status.textContent = s; },
    onWelcome: () => {
      hud.netMsg.textContent = '';
      hud.status.textContent = 'connected — waiting for the host to start';
    },
    onHostLeft: () => {
      hud.status.textContent = 'HOST LEFT';
      hud.banner && clientGame.banner('HOST LEFT', 'waiting…', '');
    },
  });
  window.__NET = netClient;
  mode = 'client';
  window.__MODE = mode;

  try {
    await netClient.join(code);
    hud.status.textContent = 'connected — waiting for the host to start';
  } catch (err) {
    hud.netMsg.textContent = '✖ could not join: ' + (err?.message || 'timeout');
    hud.titleOv.classList.remove('hidden');
    showErr('✖ join: ' + (err?.message || err));
  }

  // client restart from the over screen → stay joined, just reset visuals
  $('againBtn').addEventListener('click', () => {
    hud.overOv.classList.add('hidden');
    clientGame.snaps = [];
    clientGame.prev = null;
    clientGame.everSynced = false;
  });
}

// ---- menu wiring --------------------------------------------------------
$('practiceBtn').addEventListener('click', () => { sfx.ensure(); startPractice(); });
$('hostBtn').addEventListener('click', () => { startHost(); });
$('joinBtn').addEventListener('click', () => { startClient(hud.joinCode.value); });
hud.joinCode.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') startClient(hud.joinCode.value);
  e.stopPropagation(); // don't feed the game's WASD while typing
});

// ---- main loop ---------------------------------------------------------
addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

let last = performance.now();
window.__BOOTED = false;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (mode === 'title') {
    playerCtl.updateTitleCamera(now / 1000);
  } else if (mode === 'client') {
    if (clientGame) {
      clientGame.update(dt, now);
      const d = playerCtl.getInputDir();
      netClient?.setInput(d.mx, d.mz, d.sprint);
    }
  } else {
    if (game) game.update(dt);
    if (netHost) netHost.update(dt);
  }
  renderer.render(scene, camera);
  if (!window.__BOOTED) window.__BOOTED = true;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
console.log('jugger-arena booted — P1 build (practice / host / client)');
