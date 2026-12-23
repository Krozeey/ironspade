export type TeamId = 'blue' | 'green';
export type WeaponId = 'pistol' | 'smg' | 'shotgun' | 'rifle' | 'sniper';
export type ToolId = 'spade' | 'block' | 'weapon' | 'grenade';
export type MapId = 'babel' | 'hallway' | 'arena';
export type GameMode = 'CTF' | 'TC';
export type HitZone = 'head' | 'torso' | 'limbs';
export type KillstreakId = 'uav' | 'airstrike' | 'heli' | 'nuke';

export interface AircraftSnapshot {
  id: number;
  kind: KillstreakId;
  ownerId: string;
  team: TeamId;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  targetX?: number;
  targetZ?: number;
  radius?: number;
  dropped?: boolean;
  expiresAt: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface PlayerSnapshot {
  id: string;
  name: string;
  team: TeamId;
  weapon: WeaponId;
  tool: ToolId;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouching: boolean;
  sprinting: boolean;
  aiming: boolean;
  alive: boolean;
  hp: number;
  kills: number;
  deaths: number;
  score: number;
  ping: number;
  blockColor: number;
  carryingIntel: boolean;
  cash: number;
  ownedWeapons: WeaponId[];
  respawnAt: number; // server timestamp ms when alive=false
}

export interface IntelState {
  team: TeamId;
  x: number;
  y: number;
  z: number;
  homeX: number;
  homeY: number;
  homeZ: number;
  carrierId: string | null;
  droppedAt: number | null; // timestamp when dropped on ground
}

export interface TentState {
  id: string;
  label: string;
  x: number;
  y: number;
  z: number;
  team: TeamId | 'neutral';
  progress: number; // -100 (green) to +100 (blue) for TC
}

export interface GrenadeSnapshot {
  id: number;
  ownerId: string;
  team: TeamId;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  explodeAt: number;
}

export interface TargetDummyState {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  alive: boolean;
  respawnAt: number;
}

export interface KillFeedEntry {
  id: number;
  killerId: string | null;
  killerName: string;
  killerTeam: TeamId | null;
  victimName: string;
  victimTeam: TeamId;
  weapon: WeaponId | 'spade' | 'grenade' | 'airstrike' | 'heli' | 'nuke' | 'fall' | 'suicide';
  headshot: boolean;
  timestamp: number;
}

export interface ChatMessage {
  id: number;
  senderName: string;
  senderTeam: TeamId | null;
  teamOnly: boolean;
  text: string;
  system?: boolean;
  timestamp: number;
}

export interface ServerRoomInfo {
  id: MapId;
  serverName: string;
  mapName: string;
  mode: GameMode;
  region: string;
  players: number;
  maxPlayers: number;
  scoreBlue: number;
  scoreGreen: number;
  scoreLimit: number;
  bluePlayers: number;
  greenPlayers: number;
  targetsEnabled: boolean;
  lobbyStartedAt: number;
  roundEndsAt: number;
}

export interface VoxelEdit {
  x: number;
  y: number;
  z: number;
  color: number; // 0 = air (destroy), otherwise 0xRRGGBB
}

export interface MapSnapshotPayload {
  roomId: MapId;
  mode: GameMode;
  serverName: string;
  rle: number[]; // flat array [count, packedColor, count, packedColor, ...]
  scores: { blue: number; green: number; limit: number };
  intel: IntelState[];
  tents: TentState[];
  players: PlayerSnapshot[];
  grenades: GrenadeSnapshot[];
  targets: TargetDummyState[];
  targetsEnabled: boolean;
  aircraft: AircraftSnapshot[];
  nukeState?: { callerName: string; team: TeamId; impactAt: number; targetX: number; targetZ: number } | null;
  roundOverWinner: TeamId | 'draw' | null;
  roundResetAt: number | null;
  roundEndsAt: number;
  lobbyStartedAt: number;
  yourId: string;
}

// Client -> Server messages
export type ClientMessage =
  | { type: 'join'; roomId: MapId; name: string }
  | { type: 'deploy'; team: TeamId; weapon: WeaponId }
  | { type: 'buy_weapon'; weapon: WeaponId }
  | {
      type: 'move';
      x: number;
      y: number;
      z: number;
      yaw: number;
      pitch: number;
      crouching: boolean;
      sprinting: boolean;
      aiming: boolean;
      tool: ToolId;
      blockColor: number;
    }
  | { type: 'voxel_edit'; edits: VoxelEdit[]; action: 'dig' | 'build' | 'spade_triple' }
  | {
      type: 'shoot';
      origin: Vec3;
      dir: Vec3;
      weapon: WeaponId;
      aiming: boolean;
      seed: number;
    }
  | { type: 'melee'; origin: Vec3; dir: Vec3 }
  | { type: 'grenade_throw'; origin: Vec3; vel: Vec3; fuseLeft: number }
  | { type: 'fall_damage'; damage: number }
  | { type: 'chat'; text: string; teamOnly: boolean }
  | { type: 'suicide' }
  | { type: 'toggle_targets'; enabled: boolean }
  | { type: 'toggle_bots'; enabled: boolean }
  | { type: 'reset_map' }
  | { type: 'call_streak'; streak: KillstreakId; targetX?: number; targetZ?: number }
  | { type: 'ping'; t: number };

// Server -> Client messages
export type ServerMessage =
  | { type: 'init'; payload: MapSnapshotPayload }
  | { type: 'player_join'; player: PlayerSnapshot }
  | { type: 'player_leave'; playerId: string }
  | { type: 'player_spawn'; player: PlayerSnapshot }
  | { type: 'player_update'; players: PlayerSnapshot[] }
  | { type: 'voxel_batch'; edits: VoxelEdit[]; collapsed?: boolean }
  | { type: 'voxel_damage'; updates: Array<{ x: number; y: number; z: number; wear: number }> }
  | { type: 'tracer'; from: Vec3; to: Vec3; team: TeamId; weapon: WeaponId; ownerId: string }
  | {
      type: 'hit_confirm';
      targetId: string;
      headshot: boolean;
      killed: boolean;
      damage: number;
      isDummy?: boolean;
    }
  | {
      type: 'damage_taken';
      hp: number;
      attackerX: number;
      attackerZ: number;
      amount: number;
    }
  | { type: 'player_death'; victimId: string; respawnAt: number; kill: KillFeedEntry }
  | { type: 'grenade_spawn'; grenade: GrenadeSnapshot }
  | {
      type: 'grenade_explode';
      id: number;
      x: number;
      y: number;
      z: number;
      edits: VoxelEdit[];
    }
  | {
      type: 'objective_update';
      scores: { blue: number; green: number; limit: number };
      intel: IntelState[];
      tents: TentState[];
      roundEndsAt?: number;
      event?: {
        kind: 'intel_taken' | 'intel_dropped' | 'intel_returned' | 'intel_captured' | 'tc_captured';
        team: TeamId;
        actorName?: string;
        label?: string;
      };
    }
  | { type: 'resupply'; hp: number }
  | { type: 'target_update'; targets: TargetDummyState[]; enabled: boolean }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'round_over'; winner: TeamId | 'draw'; resetAt: number }
  | { type: 'map_reset'; payload: MapSnapshotPayload }
  | { type: 'cash_update'; cash: number; ownedWeapons: WeaponId[]; equippedWeapon: WeaponId; delta?: number; reason?: string }
  | {
      type: 'streak_update';
      streakCount: number;
      unlockedStreaks: KillstreakId[];
      usedStreaks: KillstreakId[];
      multiKill?: { label: string; count: number; id: number };
    }
  | { type: 'aircraft_update'; aircraft: AircraftSnapshot[] }
  | {
      type: 'aircraft_destroy';
      id: number;
      kind: KillstreakId;
      x: number;
      y: number;
      z: number;
      killerName?: string;
      team: TeamId;
    }
  | { type: 'airstrike_bomb'; x: number; y: number; z: number; edits: VoxelEdit[] }
  | { type: 'nuke_incoming'; callerName: string; team: TeamId; impactAt: number; targetX: number; targetZ: number }
  | { type: 'nuke_detonate'; callerName: string; team: TeamId; x: number; y: number; z: number; edits: VoxelEdit[] }
  | { type: 'pong'; t: number; ping: number }
  | { type: 'error'; message: string };
