// Jugger Arena — P2P multiplayer stub (roadmap P1).
//
// The whole game already runs without any server. The next step is
// serverless WebRTC multiplayer with Trystero (MIT, github.com/dmotz/trystero):
//
//   import { joinRoom } from 'https://esm.run/trystero'
//
// Trystero gives us rooms, peer discovery, binary data channels, synced
// state and even voice — with zero servers of our own (signaling rides on
// public BitTorrent trackers / Nostr / MQTT / IPFS).
//
// Planned topology (host-authoritative):
//   1. `joinRoom({appId: 'jugger-arena.example'}, matchCode)` — one player
//      creates a match (becomes HOST), others join with the code.
//   2. HOST browser runs the full sim (src/game.js, exactly as P0 does).
//   3. Clients send only input packets (~20 Hz, ~12 bytes):
//        [seq, buttons, moveX, moveZ, camYaw]
//   4. Host broadcasts entity snapshots (~15 Hz, packed in an ArrayBuffer):
//        [tick, for each entity: x, z, yaw, flags(stunned/carrier/score)]
//      + skull pos, score, stones, state.
//   5. Clients interpolate snapshots and predict their own qwik locally
//      (client prediction + reconciliation on authoritative ticks).
//   6. Wallet identity (P2): each peer signs a SIWE-style message with their
//      wallet key; host verifies in-browser with viem — no auth server.
//
// Deliberate limits of the P2P trust model (documented in README):
//   the host browser is authoritative and could cheat; acceptable for
//   friendly matches. Mitigations: rotate host per match; final scores
//   co-signed by every participant's wallet key before the on-chain
//   leaderboard (P3) accepts them.

export const NET_READY = false;

export async function joinMatch(_matchCode, _onState) {
  throw new Error('P2P multiplayer lands in P1 — see src/net.js for the design');
}
