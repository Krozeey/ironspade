export const MAP_X = 224;
export const MAP_Y = 40;
export const MAP_Z = 192;
export const CHUNK_SIZE = 16;
export const CHUNKS_X = MAP_X / CHUNK_SIZE;
export const CHUNKS_Z = MAP_Z / CHUNK_SIZE;
export const WATER_Y = 2;

export const MAX_PLAYERS_PER_SERVER = 32;
export const SCORE_LIMIT_CTF = 5;
export const SCORE_LIMIT_TC = 10;
export const ROUND_DURATION_SEC = 15 * 60;
export const RESPAWN_TIME_SEC = 5;
export const INTEL_RETURN_SEC = 45;
export const ROUND_RESET_SEC = 10;
export const TENT_RADIUS = 4.2;
export const INTEL_PICKUP_RADIUS = 2.1;

// Player physics & capsule dimensions (in voxel blocks)
export const PLAYER_HALF_WIDTH = 0.38;
export const PLAYER_HEIGHT_STAND = 2.75;
export const PLAYER_HEIGHT_CROUCH = 1.85;
export const EYE_HEIGHT_STAND = 2.32;
export const EYE_HEIGHT_CROUCH = 1.42;

export const MOVE_SPEED_WALK = 7.4;
export const MOVE_SPEED_SPRINT = 10.6;
export const MOVE_SPEED_CROUCH = 4.1;
export const MOVE_SPEED_WATER = 4.8;
export const GRAVITY = 28.0;
export const JUMP_SPEED = 11.8;

// Cash & weapon shop economy
export const STARTING_CASH = 500;
export const CASH_PER_KILL = 250;
export const CASH_HEADSHOT_BONUS = 100;
export const CASH_INTEL_STEAL = 100;
export const CASH_INTEL_RETURN = 200;
export const CASH_INTEL_CAPTURE = 500;
export const CASH_STREAK_DESTROY = 300;

// Killstreaks
export const STREAK_UAV_KILLS = 3;
export const STREAK_AIRSTRIKE_KILLS = 5;
export const STREAK_HELI_KILLS = 9;
export const STREAK_NUKE_KILLS = 20;
export const MULTIKILL_WINDOW_MS = 4800;
export const UAV_DURATION_MS = 32000;
export const UAV_MAX_HP = 120;
export const AIRSTRIKE_RADIUS = 10.5;
export const HELI_DURATION_MS = 42000;
export const HELI_MAX_HP = 260;
export const NUKE_COUNTDOWN_MS = 6500;

export const DIG_REACH = 5.2;
export const BUILD_REACH = 6.2;
export const MAX_LINE_BUILD = 10;
export const STARTING_BLOCKS = 50;
export const MAX_BLOCKS = 50;
export const STARTING_GRENADES = 3;
export const MAX_GRENADES = 3;
export const GRENADE_FUSE_SEC = 3.0;
export const GRENADE_BLAST_RADIUS = 3.4;

export const TEAM_COLORS = {
  blue: 0x2563eb,
  green: 0xdc2626,
  neutral: 0x9aa5b1,
} as const;

export const TEAM_HEX = {
  blue: '#3b82f6',
  green: '#ef4444',
  neutral: '#9aa5b1',
} as const;

export type WeaponKey = 'pistol' | 'smg' | 'shotgun' | 'rifle' | 'sniper';

export const WEAPON_ORDER: WeaponKey[] = ['pistol', 'shotgun', 'smg', 'rifle', 'sniper'];

export interface WeaponSpec {
  id: WeaponKey;
  name: string;
  shortName: string;
  price: number;
  magSize: number;
  reserveAmmo: number;
  fireDelay: number; // seconds between shots
  reloadTime: number; // seconds for full reload
  damageHead: number;
  damageTorso: number;
  damageLimbs: number;
  pellets: number;
  spreadHip: number; // radians
  spreadAds: number; // radians
  recoilPitch: number; // radians
  recoilYaw: number; // radians
  blockDamage: number;
  blockHitsToBreak: number;
  maxRange: number;
  adsFov: number;
  automatic: boolean;
}

export const WEAPONS: Record<WeaponKey, WeaponSpec> = {
  pistol: {
    id: 'pistol',
    name: 'Viper-9 Sidearm',
    shortName: 'Viper-9',
    price: 0,
    magSize: 12,
    reserveAmmo: 72,
    fireDelay: 0.22,
    reloadTime: 1.4,
    damageHead: 65,
    damageTorso: 28,
    damageLimbs: 18,
    pellets: 1,
    spreadHip: 0.018,
    spreadAds: 0.005,
    recoilPitch: 0.02,
    recoilYaw: 0.006,
    blockDamage: 1,
    blockHitsToBreak: 3,
    maxRange: 85,
    adsFov: 60,
    automatic: false,
  },
  shotgun: {
    id: 'shotgun',
    name: 'Breacher-12',
    shortName: 'Breacher-12',
    price: 350,
    magSize: 6,
    reserveAmmo: 48,
    fireDelay: 0.92,
    reloadTime: 2.6,
    damageHead: 37,
    damageTorso: 27,
    damageLimbs: 16,
    pellets: 8,
    spreadHip: 0.068,
    spreadAds: 0.048,
    recoilPitch: 0.058,
    recoilYaw: 0.018,
    blockDamage: 1,
    blockHitsToBreak: 1,
    maxRange: 52,
    adsFov: 58,
    automatic: false,
  },
  smg: {
    id: 'smg',
    name: 'Trencher-9 SMG',
    shortName: 'Trencher-9',
    price: 500,
    magSize: 30,
    reserveAmmo: 120,
    fireDelay: 0.105,
    reloadTime: 2.35,
    damageHead: 75,
    damageTorso: 29,
    damageLimbs: 18,
    pellets: 1,
    spreadHip: 0.026,
    spreadAds: 0.0085,
    recoilPitch: 0.015,
    recoilYaw: 0.009,
    blockDamage: 1,
    blockHitsToBreak: 3,
    maxRange: 105,
    adsFov: 52,
    automatic: true,
  },
  rifle: {
    id: 'rifle',
    name: 'Spade-14 Marksman',
    shortName: 'Spade-14',
    price: 800,
    magSize: 10,
    reserveAmmo: 50,
    fireDelay: 0.48,
    reloadTime: 2.2,
    damageHead: 100,
    damageTorso: 49,
    damageLimbs: 33,
    pellets: 1,
    spreadHip: 0.012,
    spreadAds: 0.0012,
    recoilPitch: 0.036,
    recoilYaw: 0.006,
    blockDamage: 1,
    blockHitsToBreak: 2,
    maxRange: 135,
    adsFov: 44,
    automatic: false,
  },
  sniper: {
    id: 'sniper',
    name: 'Longshot .50',
    shortName: 'Longshot .50',
    price: 1400,
    magSize: 5,
    reserveAmmo: 25,
    fireDelay: 1.25,
    reloadTime: 2.75,
    damageHead: 150,
    damageTorso: 90,
    damageLimbs: 60,
    pellets: 1,
    spreadHip: 0.045,
    spreadAds: 0.0003,
    recoilPitch: 0.068,
    recoilYaw: 0.008,
    blockDamage: 1,
    blockHitsToBreak: 1,
    maxRange: 190,
    adsFov: 22,
    automatic: false,
  },
};

// Authentic Ace of Spades 0.75 8x8 block color palette
export const AOS_PALETTE: number[] = [
  // Row 0: Stone / Neutral grays
  0x1e1e1e, 0x3b3b3b, 0x5c5c5c, 0x7c7c7c, 0x9c9c9c, 0xbababa, 0xd8d8d8, 0xf2f2f2,
  // Row 1: Earth / Mud / Wood
  0x3b2615, 0x54381e, 0x6e4a28, 0x8a5e34, 0xa37444, 0xbc8e5d, 0xcfae82, 0xe4ccb0,
  // Row 2: Sand / Tan / Ochre
  0x574824, 0x746233, 0x8f7c43, 0xa99455, 0xc0ab69, 0xd4c183, 0xe2d49f, 0xeee5bd,
  // Row 3: Greens / Foliage / Camo
  0x1f3b1e, 0x2c5727, 0x39702f, 0x4b8738, 0x609b44, 0x76b054, 0x8fc46e, 0xadcf8b,
  // Row 4: Olive / Teal / Slate
  0x243b37, 0x31544d, 0x416e63, 0x50897b, 0x5ca496, 0x75b8ad, 0x93ccc4, 0xb8ded8,
  // Row 5: Blues (Team Blue spectrum)
  0x1a2d54, 0x21427e, 0x2a5ba8, 0x3271d0, 0x468bf0, 0x6ca4f5, 0x95bff7, 0xc1d9fa,
  // Row 6: Reds / Terracotta / Brick
  0x4f1a1a, 0x742622, 0x98362a, 0xb94a36, 0xd16448, 0xdf8466, 0xeba78c, 0xf2c9b7,
  // Row 7: Warning / Accent / Amber / Purple
  0x544010, 0x866715, 0xb88f1d, 0xe0b731, 0xf2d45a, 0x6e3a7a, 0x9454a1, 0xc38cd0,
];

export const DEFAULT_BLOCK_COLOR_INDEX = 10; // Earth brown / wood

export interface MapMeta {
  id: 'babel' | 'hallway' | 'arena';
  name: string;
  serverName: string;
  mode: 'CTF' | 'TC';
  description: string;
  region: string;
  skyTop: number;
  skyHorizon: number;
  fogColor: number;
  fogNear: number;
  fogFar: number;
  waterColor: number;
}

export const MAP_CONFIGS: MapMeta[] = [
  {
    id: 'babel',
    name: 'Babel Crossing',
    serverName: 'Ironspade · Babel 24/7',
    mode: 'CTF',
    description: 'Twin stone fortresses separated by a wide valley, central citadel, and timber bridges.',
    region: 'EU-West',
    skyTop: 0x5898dc,
    skyHorizon: 0xb7d9f0,
    fogColor: 0xb7d9f0,
    fogNear: 50,
    fogFar: 126,
    waterColor: 0x347cb8,
  },
  {
    id: 'hallway',
    name: 'Hallway Fortress',
    serverName: 'Ironspade · Hallway CTF',
    mode: 'CTF',
    description: 'Terraced limestone mesas flanking a fortified corridor with bunkers, catwalks, and tunnels.',
    region: 'US-East',
    skyTop: 0x6aa3db,
    skyHorizon: 0xcbe0ee,
    fogColor: 0xcbe0ee,
    fogNear: 48,
    fogFar: 120,
    waterColor: 0x3a82b5,
  },
  {
    id: 'arena',
    name: 'Arena Pit',
    serverName: 'Ironspade · Arena TC',
    mode: 'TC',
    description: 'Symmetrical ochre trench network built for Territory Control across 3 sectors.',
    region: 'EU-Central',
    skyTop: 0x70a2ce,
    skyHorizon: 0xdccfae,
    fogColor: 0xdccfae,
    fogNear: 46,
    fogFar: 118,
    waterColor: 0x4b7f8c,
  },
];

export const getMapConfig = (id: 'babel' | 'hallway' | 'arena'): MapMeta => {
  return MAP_CONFIGS.find((m) => m.id === id) ?? MAP_CONFIGS[0];
};
