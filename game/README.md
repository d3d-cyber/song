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

![title screen](docs/screenshot-title.png)

![live match — you are the qwik carrying the skull](docs/screenshot-live.png)

*P0 build, verified end-to-end in a real browser: boot → countdown → live match →
bot melee → skull pickup → stun & drop → scoring → match flow.*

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
| Physics | custom kinematics in P0 → Rapier WASM in P1 | [dimforge/rapier](https://github.com/dimforge/rapier) |
| Multiplayer (P1) | Trystero — serverless P2P WebRTC | [dmotz/trystero](https://github.com/dmotz/trystero) |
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

- **P0 (this build)** — solo match vs bots: full rules, stone clock, 5v5 blocky mayhem.
- **P1** — Trystero P2P: join by match code, host-authoritative netcode, voice chat
  (`src/net.js` has the full design).
- **P2** — web3 identity: wallet connect, SIWE-signed peer identity, on-chain lobby +
  leaderboard on an L2 testnet.
- **P3** — economy/UGC: ERC-721 avatar skins with IPFS metadata, Seaport trading,
  Blockbench part packs loadable by content hash.
- **P4** — mobile touch controls (nipplejs), gamepad, WebXR spectating.

## 📁 Project layout

```
index.html          entry + HUD + import map (no build step)
src/main.js         bootstrap, squads, loop
src/config.js       every tunable rule parameter
src/arena.js        procedural post-apoc arena + the skull
src/avatars.js      blocky R6-style avatars + procedural animation
src/player.js       input + third-person orbit camera
src/bots.js         bot AI (enforcers, chain goalies, enemy qwik)
src/game.js         rules engine: state machine, stone clock, scoring
src/audio.js        WebAudio synthesis (drum, hits, horn, crowd)
src/net.js          P2P design stub for P1
vendor/             three.js (vendored, MIT)
docs/STACK.md       full research: stack, architecture, risks
```

## 📄 License

MIT — see [LICENSE](LICENSE). three.js is MIT (vendored, unmodified).
Jugger is a real sport played worldwide — this is an homage, not affiliated
with any league.
