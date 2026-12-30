# The serverless web3 stack — research notes

*Verified live against the GitHub API on 2026-12-30 (stars/activity/licenses as returned that day).*

## The "no server" contract

Nothing in this project is a server we own, pay for, or operate:

| Concern | Serverless answer |
|---|---|
| Hosting | GitHub Pages / Cloudflare Pages (static files) |
| Realtime multiplayer | P2P WebRTC via **Trystero** — signaling rides on public BitTorrent trackers / Nostr / MQTT / IPFS; game data never touches any server |
| Identity | Trystero's built-in crypto identity (P1) or wallet signature verified in-browser (P2) |
| Persistence | L2 smart contract (lobby, leaderboard) via public RPCs |
| Assets | in-repo static files (P0) → IPFS pinning for UGC (P3) |
| Trading | Seaport protocol (fully on-chain order matching) |

Honest caveats: public signaling and public RPC nodes are third-party infrastructure —
no game server of ours, but no SLA either. WebRTC hole-punching fails for ~10–15% of
peer pairs (hard NAT); mitigations: strategy switching, LAN-friendly design, optional
TURN (paid) as a last resort. A host-authoritative P2P match trusts the host's browser —
acceptable for friendly matches; mitigation: host rotation + multi-signed results.

## Core stack (recommended)

| Repo | ⭐ | License | Role |
|---|---|---|---|
| [threejs](https://github.com/mrdoob/three.js) | 123k | MIT | 3D engine — vendored in this repo |
| [rapier](https://github.com/dimforge/rapier) | 6.6k | Apache-2.0 | Rust→WASM physics (P1) |
| [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) | 3.7k | MIT | fast hit raycasts vs custom geometry |
| [trystero](https://github.com/dmotz/trystero) | 2.9k | MIT | **serverless P2P multiplayer** — rooms, state sync, identity, RPC, voice |
| [blockbench](https://github.com/JannisX11/blockbench) | 6.4k | GPL-3.0 | blocky avatar/prop editor (tool; assets you make are yours) |
| [howler.js](https://github.com/goldfire/howler.js) | 25k | MIT | audio (we synth our own in P0) |
| [nipplejs](https://github.com/yoannmoinet/nipplejs) | 2k | MIT | touch joystick (P4) |

## Web3 layer (optional, P2/P3)

| Repo | ⭐ | License | Role |
|---|---|---|---|
| [siwe](https://github.com/spruceid/siwe) | 1.1k | Apache-2.0 | Sign-In with Ethereum — wallet login without an auth server |
| [viem](https://github.com/wevm/viem) | 3.6k | — | TS Ethereum lib (verify peer signatures in-browser) |
| [rainbowkit](https://github.com/rainbow-me/rainbowkit) | 2.8k | MIT | wallet connect UI |
| [WalletConnect](https://github.com/WalletConnect/walletconnect-monorepo) | 1.7k | — | mobile wallet deep links |
| [openzeppelin-contracts](https://github.com/OpenZeppelin/openzeppelin-contracts) | 27k | MIT | ERC-20/721/1155 bases |
| [foundry](https://github.com/foundry-rs/foundry) | 11k | Apache-2.0 | compile/test/deploy + Anvil local chain |
| [seaport](https://github.com/ProjectOpenSea/seaport) | 2.3k | MIT | on-chain NFT marketplace protocol (serverless skin trading) |
| [helia](https://github.com/ipfs/helia) | 1.4k | Apache-2.0 | IPFS in TypeScript (UGC assets) |
| [account-abstraction](https://github.com/eth-infinitism/account-abstraction) | 1.9k | GPL-3.0 | ERC-4337 gasless onboarding (optional) |

Chains: any cheap L2 (Base / Polygon / Arbitrum / Ronin). Real-time gameplay stays
off-chain — the chain carries identity, lobbies, scores and economy only.

### Fully-on-chain frameworks (only if the game ever goes turn-based)
[MUD](https://github.com/latticexyz/mud) (875⭐, MIT) — "autonomous worlds" framework,
lineage of the zk on-chain RTS Dark Forest; [Dojo](https://github.com/dojoengine/dojo)
(492⭐, Starknet/Cairo).

## Reference projects to study

| Repo | ⭐ | License | Learn |
|---|---|---|---|
| [pikachu-volleyball-p2p-online](https://github.com/gorisanson/pikachu-volleyball-p2p-online) | 346 | — | a *working* browser P2P game: netcode, rooms, rollback |
| [hyperfy](https://github.com/hyperfy-xyz/hyperfy) | 318 | GPL-3.0 | open-source web3 "world building" platform — closest thing to a web3 Roblox (reference only, GPL) |
| [chitchatter](https://github.com/jeremyckahn/chitchatter) | 2.4k | GPL-2.0 | serverless P2P chat — Trystero patterns at scale |
| [wave-share](https://github.com/ggerganov/wave-share) | 2.3k | MIT | serverless WebRTC radio — signaling fallback ideas |
| [p2pcf](https://github.com/gfodor/p2pcf) | 1.1k | MIT | WebRTC signaling on free Cloudflare Workers (NAT fallback) |

## Engineering skills the project needs

1. **TypeScript + ES modules** (import maps, zero-build static sites)
2. **three.js** — scene graph, instancing, glTF, procedural animation, WebGPU path
3. **Game loop design** — fixed timestep, state machines, tunable configs
4. **Netcode** — host-authoritative snapshots, client prediction, interpolation, binary packing
5. **WebRTC/P2P trust models** — what P2P can and cannot guarantee, SIWE-signed peers
6. **Solidity + Foundry** — lobby/leaderboard/NFT contracts, Anvil testing, L2 deploys
7. **Asset pipeline** — Blockbench → glTF → Draco/KTX2 compression
8. **Audio** — WebAudio synthesis, synced clocks across peers
9. **Performance** — draw-call budgets, mobile GPUs
10. **Security** — never ship secrets in a public repo; wallet UX that can't be phished

## The sport (sources)

Rules summarized from the Wikipedia article **"Jugger"** — teams of 5 (1 qwik + 4 pompfers,
max 1 chain), skull to the mal, stone-counted time, kneel on hit. The California Jugger
Association even keeps its charter on GitHub: [california-jugger/charter](https://github.com/california-jugger/charter).
