// Jugger Arena — tunable game parameters (1 unit = 1 meter)
// Rules follow the real sport (IJRF-style): see docs/STACK.md
export const CFG = {
  field: {
    halfL: 20,     // octagon half-length (x): field 40m
    halfW: 10,     // half-width (z): field 20m
    cornerClip: 5, // octagon corner cut
  },
  mal: { x: 17.5, scoreDist: 1.6 },       // goal mounds at ±x
  match: { points: 5, stonesPerRound: 60 },
  stone: { seconds: 1.5 },                 // 1 stone = 1.5s (drumbeat)

  player: { walk: 5.4, sprint: 7.8, accel: 26, radius: 0.5 },
  bot:    { speed: 4.1, qwikSpeed: 6.4, accel: 14, radius: 0.5 },

  hit: {
    range: 2.3,        // spar reach
    arc: Math.PI * 0.5,
    cooldown: 1.5,
    stun: 5,           // seconds kneel
  },
  chain: {
    range: 3.6,        // chain reach (real: 320cm)
    arc: Math.PI * 0.4,
    cooldown: 2.0,
    stun: 6,
    zone: 12,          // |x| beyond this = own goalie triangle
  },
  skull: {
    pickup: 1.5,
    carryHeight: 2.95,
    dropImmunity: 0.9, // nobody may grab instantly after a drop
    bobAmp: 0.12,
  },
  cam: { dist: 8, minDist: 4.5, maxDist: 14, pitch: 0.38, sensitivity: 0.005 },

  colors: {
    teamA: 0xc25a2e,  // rust
    teamB: 0x3f7fae,  // steel
    teamADark: 0x7c3a1e,
    teamBDark: 0x27506f,
    accent: 0xffd23c,
    bone: 0xd8cfc0,
  },
};
