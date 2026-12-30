# ⚔️ JUGGER ARENA

**A serverless HTML5 arena sport — Roblox-style blocky 5v5 skull-ball, zero servers, web3-ready.**

> Play the real post-apocalyptic sport **Jugger** (from the 1989 cult film *The Salute of
> the Jugger*): two teams of five fight for a dog-skull and slam it into the enemy's goal
> mound while a drum beats out the clock.

- **100% client-side** — no game server, no backend, no database, no accounts, no trackers.
  Everything ships as static files (HTML + JS + one vendored library).
- **Zero downloaded assets** — the whole arena, every avatar, the skull and all sound
  effects are generated procedurally in code.
- **Roadmap: P2P multiplayer over WebRTC (no server) + optional web3 wallet identity,
  on-chain lobbies/leaderboard and NFT skins.**

## ▶ Play

| Where | How |
|---|---|
| **GitHub Pages (live)** | **https://d3d-cyber.github.io/song/game/** |
| Local | `python3 -m http.server 8080` in this folder → open `http://localhost:8080` |

No build step, no npm — it's a plain static site (ES modules + import map).

*Deployed as `game/` inside the musicapp GitHub repo (`d3d-cyber/song`, same repo as the
encrypted music player — same deploy-key flow, zero new credentials). Development
source of truth: this folder + the `jugger-arena` DriveHub mirror.*

### Deploying updates

The live copy is `game/` in `d3d-cyber/song` (pushed from server C, whose
`~/.ssh/id_ed25519_musicapp` deploy key has write access). To ship a change:

```bash
# on D: stage the public files and copy to C
rsync -a index.html README.md LICENSE ~/jugger-stage/ && rsync -a src vendor docs ~/jugger-stage/
scp -r ~/jugger-stage browsebox-c:~/jugger-stage
# on C: update the deployed copy and let the auto-sync push it
ssh browsebox-c 'rm -rf ~/musicapp/site/game && cp -r ~/jugger-stage ~/musicapp/site/game && bash ~/musicapp/curator/sync.sh'
```

(Pre-push secret scan on the staged diff is mandatory — see the fleet's
public-deploy-security skill. Never commit `RESEARCH.md` — it stays private.)

![title screen](docs/screenshot-title.png)

![live match — you are the qwik carrying the skull](docs/screenshot-live.png)

*P0 build, verified end-to-end in a real browser: boot → countdown → live match →
bot melee → skull pickup → stun & drop → scoring → match flow.*

![P1 online match — live over P2P on GitHub Pages](docs/screenshot-p1-online.png)

*P1: an online host-vs-client match running from the public GitHub Pages URL —
two browsers, zero servers, Trystero WebRTC + Nostr signaling.*

## 🏟 The rules (Jugger, simplified for the arena)

- Two teams of **5**: one **QWIK** (unarmed runner — the only player allowed to touch the
  skull with her hands) + 4 **enforcers** with padded weapons, one of whom is the **chain**
  (a long ball-and-chain goalie locked to the defensive triangle).
- Pick up the skull at center, carry it into the enemy **mal** (the glowing mound) = **1 point**.
- Get tagged by a weapon → you **kneel** (5s, 6s for the chain) and drop the skull if carrying.
- The clock is counted in **stones** (1 stone = 1.5s drumbeats). Round = 60 stones.
- **First to 5 points** wins the match.

## 🎮 You are the QWIK

| Input | Action |
|---|---|
| `WASD` / arrows | move (camera-relative) |
| `Shift` | sprint |
| mouse drag | orbit camera |
| wheel | zoom |

You're unarmed but fastest. Your 4 bot enforcers clear the path — enemy enforcers
will hunt you the moment you pick up the skull. Juke, sprint, score.

## 🧱 Stack

| Layer | Choice | Repo |
|---|---|---|
| 3D engine | three.js (vendored, MIT) | [mrdoob/three.js](https://github.com/mrdoob/three.js) |
| Multiplayer | **Trystero 0.27 (vendored, MIT — byte-identical rebuild from npm)** | [dmotz/trystero](https://github.com/dmotz/trystero) |
| Physics | custom kinematics in P0 → Rapier WASM later | [dimforge/rapier](https://github.com/dimforge/rapier) |
| Identity (P2) | wallet + Sign-In-with-Ethereum | [spruceid/siwe](https://github.com/spruceid/siwe), [wevm/viem](https://github.com/wevm/viem) |
| Contracts (P2/P3) | Foundry + OpenZeppelin on an L2 | [foundry-rs/foundry](https://github.com/foundry-rs/foundry) |
| Assets (P3) | IPFS (Helia) + Blockbench for UGC | [ipfs/helia](https://github.com/ipfs/helia), [JannisX11/blockbench](https://github.com/JannisX11/blockbench) |
| Audio | WebAudio synthesis (this repo) | — |

Full research + architecture: [`docs/STACK.md`](docs/STACK.md).

## 🏗 Serverless architecture

```
┌────────────────── browser only (static files) ──────────────────┐
│  three.js render loop · procedural arena/avatars · WebAudio     │
│  P0: local sim (bots)                                           │
│  P1: Trystero P2P WebRTC — host-authoritative match sync        │
│      (signaling via public trackers/Nostr — no server of ours)  │
│  P2: wallet identity (SIWE signature, verified in-browser)      │
│  P3: on-chain lobby/leaderboard/NFT skins (L2) + IPFS assets    │
└──────────────────────────────────────────────────────────────────┘
        hosting: any static host (GitHub Pages / Cloudflare Pages)
```

Honest limits (read before betting a tournament on it): P2P WebRTC fails for
~10–15% of peer pairs behind hard NATs; a host-authoritative match trusts the
host's browser; the web3 layers use third-party public infrastructure (RPC nodes,
signaling) — never a server we run, but also no SLA. Details in `docs/STACK.md`.

## 🗺 Roadmap

- **P0** — solo match vs bots: full rules, stone clock, 5v5 blocky mayhem. ✅
- **P1 (this build)** — **online 1v1 over serverless P2P** ✅
  - Host clicks **HOST ONLINE MATCH** → share the 5-letter code → friend clicks **JOIN**
  - Trystero rooms (Nostr signaling, direct end-to-end-encrypted WebRTC — no servers)
  - host-authoritative netcode: 20 Hz inputs ↑, 15 Hz binary snapshots ↓ (204 bytes)
  - client-side prediction + reconciliation for your own qwik, snapshot interpolation
    for everyone else, local SFX from state deltas
  - the joining player takes the enemy QWIK — even mid-match (bot AI resumes if they
    leave). Verified end-to-end in two real browsers: connection, both movement
    directions, scoring, banners, round resets.
- **P2** — web3 identity: wallet connect, SIWE-signed peer identity, on-chain lobby +
  leaderboard on an L2 testnet.
- **P3** — economy/UGC: ERC-721 avatar skins with IPFS metadata, Seaport trading,
  Blockbench part packs loadable by content hash.
- **P4** — mobile touch controls (nipplejs), gamepad, WebXR spectating, voice chat
  (Trystero streams).

### P2P trust model (honest limits)

The host's browser is the authority and *could* cheat (DevTools gives you a million
points). Fine for friendly matches; P2 adds SIWE-signed peer identities and
multi-signed match results. WebRTC hole-punching fails for ~10–15% of peer pairs
behind hard NATs — on a failed join, just re-host (new code, new peer path).

### Testing two players on one machine

Two *different browser profiles* (or a Private window) — same-profile tabs share one
Trystero identity. On this dev box both windows need to be visible or the occluded
one throttles rAF.

## 📁 Project layout

```
index.html            entry + HUD + import map (no build step)
src/main.js           bootstrap, modes (practice / host / client), loop
src/config.js         every tunable rule parameter
src/arena.js          procedural post-apoc arena + the skull
src/avatars.js        blocky R6-style avatars + procedural animation
src/player.js         input, shared movement kinematics, orbit camera
src/bots.js           bot AI (enforcers, chain goalies, enemy qwik)
src/game.js           rules engine: state machine, stone clock, scoring, hooks
src/client-game.js    P1 client: snapshot interp + prediction + local SFX
src/net.js            P1 netcode: Trystero host/client sessions
src/protocol.js       wire format: binary snapshots, inputs, match codes
src/audio.js          WebAudio synthesis (drum, hits, horn, crowd)
vendor/               three.js + trystero (vendored, MIT, provenance-checked)
docs/STACK.md         full research: stack, architecture, risks
```

**Rebuilding the vendored Trystero bundle** (after a version bump):
`mkdir .build && cd .build && npm init -y && npm i trystero@X esbuild && echo "export * from 'trystero'" > entry.mjs && npx esbuild entry.mjs --bundle --format=esm --outfile=../vendor/trystero.mjs`

## 📄 License

MIT — see [LICENSE](LICENSE). three.js is MIT (vendored, unmodified).
Jugger is a real sport played worldwide — this is an homage, not affiliated
with any league.
