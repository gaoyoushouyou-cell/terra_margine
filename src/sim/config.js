// World geometry, in world units ("歩"). The trail grid covers exactly [0, W] x [0, H].
export const WORLD = {
  W: 1600,
  H: 1000,
  CELL: 4,
  PAD: 340, // terrain is generated beyond the edges so panning never shows a cut-off
};

// Simulation tunables. Times are in simulated seconds (= seconds of focus).
// Grade is rise per 歩 in map elevation units; plains sit below ~1.4, mountainsides run 3-6.
export const SIM = {
  agentSpeed: 14,
  senseDist: 12,
  trailWeight: 0.95, // how strongly walkers prefer worn ground
  trailDeposit: 0.09, // wear added per second spent in a cell
  trailHalfLife: 5400, // unused paths fade by half in 90 minutes of focus
  roadBoost: 0.35, // walking on a well-worn road is up to this much faster
  waterSlow: 0.45,

  // terrain
  climb: 0.22, // speed lost per unit of grade walked uphill (downhill costs a third of that)
  climbAvoid: 0.13, // how hard walkers steer around a climb instead of over it
  slopeCost: 0.28, // extra building material per unit of grade at the site
  fieldMaxGrade: 1.4, // paddies need level ground
  houseMaxGrade: 3.4, // nobody builds a house on a cliff
  riverNear: 110, // fields this close to the river are irrigated

  foodPerPop: 0.004,
  fieldRegrow: 0.03,
  irrigatedBonus: 0.5, // fields near the river regrow this much faster
  millBonus: 1, // and this much more again within reach of a mill
  millReach: 170,
  forestRegrow: 0.004,

  baseCap: 6,
  baseStore: 30, // stone or wood a town will keep before people stop gathering it
  storeBonus: 15, // per 倉
  baseReach: 230, // how far a town's people will go for resources
  birthCooldown: 240,
  plazaBirth: 0.75, // each 辻 shortens the wait between births by this factor
  planCooldown: 600,
  maxStructuresPer: 8,

  migratePop: 14,
  migrateCooldown: 2400, // per town
  migrateGap: 2700, // between any two departures, country-wide
  haulers: 2, // people carrying to one building site at a time
  maxSettlements: 12,
  maxAgents: 360,

  wear: 1 / 6000, // structure condition lost per second
  shrineWear: 0.5, // a 社 halves wear on its town's buildings
  repairBelow: 0.55,
  bridgeTrail: 1.6, // wear on a river cell that makes people want a bridge
  cutTrail: 3.2, // wear on a steep cell that makes people want to cut the slope
  cutGrade: 3.0,
  cutEase: 0.7, // share of the climb a finished 切通し takes away
  cutRadius: 20,
  clearCooldown: 420, // how often a hungry town may open a new field
  tradeReach: 750,

  // people. One year of the country's calendar passes in `year` seconds of focus,
  // so a 25-minute session is ten years and a life spans a few days of study.
  year: 150,
  adultAge: 14, // old enough to work
  retireAge: 64, // stops working, still eats
  marryMin: 17,
  marryMax: 45,
  birthMax: 44,
  marryRate: 0.8, // chance per year that a town's eligible singles pair up
  matchReach: 750, // how far people look for a partner when home has none

  // decline
  hungerGrace: 40, // seconds of empty stores before anyone starves
  starveRate: 0.0006, // chance per second of starving, per person, at full famine
  famineFlee: 240, // seconds of famine after which households leave

  // disasters (checked once a minute of focus, never in a country's first twenty minutes)
  hazardEvery: 60,
  hazardGrace: 1200,
  hazardRest: 900, // at least this long between two disasters of the same kind
  floodChance: 0.022,
  slideChance: 0.035,
  droughtChance: 0.015,
  floodTime: 110, // how long flood water lies
  floodReach: 90, // how far from the banks a flood can spread
  slideGrade: 3.4,

  // realm: who holds which ground, and how towns get on (see territory.js and realm.js)
  realmEvery: 10, // seconds between surveys of the ground and of who is on what terms
  coreHold: 46, // ground this far beyond a town's houses is always its own
  watchHold: 64, // ...and this far around a 見張り台, and around a 関所
  gateHold: 40,
  watchClaim: 150, // how far a 見張り台 pushes its town's claim
  gateClaim: 80,
  borderMargin: 1.4, // a neighbour must press this much harder than the holder to wear its hold away
  holdErode: 0.012, // hold lost per survey while pressed (about ten minutes of focus to lose a cell)
  holdGain: 0.02,
  holdFade: 0.05, // per survey, on an abandoned town's ground
  lapseTime: 600, // ground broken loose lies unclaimed this long
  relHalfLife: 600, // remembered deeds (trade, raids, gifts) fade by half in four years
  actEvery: 90, // how often a town weighs what to do about its neighbours
  borderEvery: 450, // ...and whether to put up a 見張り台 or 関所
  raidCooldown: 900, // per town, between raids
  raidParty: 4,
  tollEvery: 0.5, // food a 関所 takes from each passing stranger
  gateBar: 16, // a 関所 keeps out its town's enemies within this distance
  aidFood: 10, // food one party carries to a starving friend
  settleQuarrel: 0.35, // chance a town founded on a neighbour's ground falls out with it (scaled by tempers)
  revoltAt: 70, // unrest from which a town may rise up
  revoltRest: 1500, // at least this long between two risings in one town
};
