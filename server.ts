import crypto from 'crypto';
import { execFile } from 'child_process';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  AIRSTRIKE_RADIUS,
  BUILD_REACH,
  CASH_HEADSHOT_BONUS,
  CASH_INTEL_CAPTURE,
  CASH_INTEL_RETURN,
  CASH_INTEL_STEAL,
  CASH_PER_KILL,
  CASH_STREAK_DESTROY,
  DEFAULT_BLOCK_COLOR_INDEX,
  DIG_REACH,
  EYE_HEIGHT_CROUCH,
  EYE_HEIGHT_STAND,
  GRENADE_BLAST_RADIUS,
  HELI_DURATION_MS,
  HELI_MAX_HP,
  INTEL_PICKUP_RADIUS,
  INTEL_RETURN_SEC,
  MAP_CONFIGS,
  MAP_X,
  MAP_Y,
  MAP_Z,
  MAX_PLAYERS_PER_SERVER,
  MULTIKILL_WINDOW_MS,
  NUKE_COUNTDOWN_MS,
  PLAYER_HALF_WIDTH,
  PLAYER_HEIGHT_CROUCH,
  PLAYER_HEIGHT_STAND,
  RESPAWN_TIME_SEC,
  ROUND_DURATION_SEC,
  ROUND_RESET_SEC,
  SCORE_LIMIT_CTF,
  SCORE_LIMIT_TC,
  STARTING_CASH,
  STREAK_AIRSTRIKE_KILLS,
  STREAK_HELI_KILLS,
  STREAK_NUKE_KILLS,
  STREAK_UAV_KILLS,
  TENT_RADIUS,
  UAV_DURATION_MS,
  UAV_MAX_HP,
  WATER_Y,
  WEAPONS,
  AOS_PALETTE,
  type MapMeta,
} from './src/shared/constants.js';
import { generateMap } from './src/shared/mapGenerator.js';
import type {
  AircraftSnapshot,
  ChatMessage,
  ClientMessage,
  GrenadeSnapshot,
  HitZone,
  IntelState,
  KillFeedEntry,
  KillstreakId,
  MapId,
  MapSnapshotPayload,
  PlayerSnapshot,
  ServerMessage,
  ServerRoomInfo,
  TargetDummyState,
  TeamId,
  TentState,
  Vec3,
  VoxelEdit,
  WeaponId,
} from './src/shared/types.js';
import { VoxelWorld } from './src/shared/voxelMap.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const TICK_RATE = 20;
const TICK_MS = 1000 / TICK_RATE;

interface ServerPlayer extends PlayerSnapshot {
  ws: WebSocket | null;
  isBot?: boolean;
  lastShotAt: number;
  lastResupplyAt: number;
  lastMoveAt: number;
  spawnProtectedUntil: number;
  deployed: boolean;
  // AI bot state
  botRole?: 'attacker' | 'defender';
  botMag?: number;
  botReloadUntil?: number;
  botStrafeDir?: number;
  botNextStrafeAt?: number;
  botNextDigAt?: number;
  botNextBuildAt?: number;
  botNextGrenadeAt?: number;
  botTargetPos?: { x: number; z: number };
  botBridgeZ?: number;
  botFlankZ?: number;
  botLastX?: number;
  botLastZ?: number;
  botStuckTicks?: number;
  botAvoidDirX?: number;
  botAvoidDirZ?: number;
  botAvoidUntil?: number;
  botCheckX?: number;
  botCheckZ?: number;
  botCheckAt?: number;
  botStuckLevel?: number;
  botWaypoints?: Array<{ x: number; z: number }>;
  botWaypointIdx?: number;
  botRouteForward?: boolean;
  botVy?: number;
  botOnGround?: boolean;
  botPath?: Array<{ x: number; z: number }>;
  botPathIdx?: number;
  botPathAt?: number;
  botPathGoalKey?: string;
  botLaneSeed?: number;
  // Human-only killstreak & movement tracking
  streakCount?: number;
  unlockedStreaks?: KillstreakId[];
  usedStreaks?: KillstreakId[];
  lastKillAt?: number;
  multiKillCount?: number;
  prevX?: number;
  prevZ?: number;
  moveSpeed?: number;
}

interface ServerAircraft extends AircraftSnapshot {
  angle: number;
  angularSpeed: number;
  centerX: number;
  centerZ: number;
  vx?: number;
  vz?: number;
  startX?: number;
  startZ?: number;
  endX?: number;
  endZ?: number;
  bombsDropped?: number;
  nextBombAt?: number;
  nextShotAt?: number;
}

const BOT_NAMES = [
  'mattk',
  'Callum99',
  'jakes',
  'TobyW',
  'dantheman',
  'SarahB',
  'Benny07',
  'Kieran',
  'oweng',
  'hannah',
  'RyanC',
  'Tyler',
  'NoahT',
  'connorb',
  'AlexJ',
  'Lukas92',
  'HarryS',
  'Ollie',
  'DylanF',
  'Reece',
  'ChloeV',
  'mason',
  'Nolan',
  'SammyD',
  'Jordy',
  'maddie',
  'Ella',
  'Liam98',
  'GhostRider',
  'bricky',
  'Spud',
  'Milo23',
  'charlie',
  'finlay',
  'Biscuit',
  'JoshUK',
  'Zack',
  'tommo',
  'bradley',
  'SniperJoe',
  'kev88',
  'Rory',
  'taz',
  'Paddy',
  'nate42',
  'gazza',
  'Freddie',
  'leo',
  'Alfie',
  'maxwell',
  'Cazza',
  'Davey',
  'robbo',
  'sambam',
  'Bazza',
  'JamieK',
];

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

interface ServerGrenade extends GrenadeSnapshot {
  lastStepAt: number;
}

// Deterministic PRNG matching client shot seed so pellet spread is consistent
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-6) return { x: 0, y: 0, z: -1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function rayAABB(
  origin: Vec3,
  dir: Vec3,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number
): number | null {
  let tmin = -Infinity;
  let tmax = Infinity;

  const checkAxis = (o: number, d: number, mn: number, mx: number): boolean => {
    if (Math.abs(d) < 1e-7) return o >= mn && o <= mx;
    const inv = 1 / d;
    let t1 = (mn - o) * inv;
    let t2 = (mx - o) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    return tmin <= tmax;
  };

  if (!checkAxis(origin.x, dir.x, minX, maxX)) return null;
  if (!checkAxis(origin.y, dir.y, minY, maxY)) return null;
  if (!checkAxis(origin.z, dir.z, minZ, maxZ)) return null;
  if (tmax < 0) return null;
  return tmin >= 0 ? tmin : 0;
}

class GameRoom {
  readonly meta: MapMeta;
  readonly world = new VoxelWorld();
  players = new Map<string, ServerPlayer>();
  grenades = new Map<number, ServerGrenade>();
  aircraft = new Map<number, ServerAircraft>();
  intel: IntelState[] = [];
  tents: TentState[] = [];
  blueSpawns: Array<{ x: number; z: number }> = [];
  greenSpawns: Array<{ x: number; z: number }> = [];
  targets: TargetDummyState[] = [];
  targetsEnabled = false;
  botsEnabled = true;

  scores = { blue: 0, green: 0, limit: SCORE_LIMIT_CTF };
  roundOverWinner: TeamId | 'draw' | null = null;
  roundResetAt: number | null = null;
  lobbyStartedAt = Date.now();
  roundEndsAt = Date.now() + ROUND_DURATION_SEC * 1000;
  readonly targetBotCount: number;

  private nextGrenadeId = 1;
  private nextAircraftId = 1;
  private nextMultiKillId = 1;
  private nextKillId = 1;
  private nextChatId = 1;
  private lastTcScoreAt = Date.now();
  private playerDirty = false;
  private objectiveDirty = false;
  private aircraftDirty = false;
  private activeNuke: {
    callerId: string;
    callerName: string;
    team: TeamId;
    impactAt: number;
    targetX: number;
    targetZ: number;
    detonated: boolean;
  } | null = null;
  private tickCount = 0;
  // Terrain-aware navigation mesh (220x180 walkable columns) & zero-GC A* buffers
  private navWalkY = new Int16Array(MAP_X * MAP_Z);
  private navClearance = new Uint8Array(MAP_X * MAP_Z);
  private navDirty = false;
  private lastNavRebuildAt = 0;
  private astarPathsThisTick = 0;
  private astarG = new Float32Array(MAP_X * MAP_Z);
  private astarClosed = new Uint32Array(MAP_X * MAP_Z);
  private astarParent = new Int32Array(MAP_X * MAP_Z);
  private astarHeapNode = new Int32Array(MAP_X * MAP_Z);
  private astarHeapF = new Float32Array(MAP_X * MAP_Z);
  private astarStamp = 1;

  constructor(
    meta: MapMeta,
    targetBotCount = 18,
    initialUptimeSec = 0,
    initialRoundElapsedSec = 0
  ) {
    this.meta = meta;
    this.targetBotCount = Math.max(6, Math.min(28, targetBotCount));
    this.scores.limit = meta.mode === 'TC' ? SCORE_LIMIT_TC : SCORE_LIMIT_CTF;
    const now = Date.now();
    this.lobbyStartedAt = now - Math.max(0, initialUptimeSec) * 1000;
    this.rebuildMap();
    if (initialRoundElapsedSec > 0) {
      const clampedElapsed = Math.min(ROUND_DURATION_SEC - 120, Math.max(0, initialRoundElapsedSec));
      this.roundEndsAt = now + (ROUND_DURATION_SEC - clampedElapsed) * 1000;
      const ratio = clampedElapsed / ROUND_DURATION_SEC;
      if (meta.mode === 'CTF') {
        const maxSeed = Math.max(1, this.scores.limit - 2);
        this.scores.blue = Math.min(maxSeed, Math.floor(Math.random() * (ratio * 4.2 + 0.9)));
        this.scores.green = Math.min(maxSeed, Math.floor(Math.random() * (ratio * 4.2 + 0.9)));
        if (this.scores.blue === 0 && this.scores.green === 0 && clampedElapsed > 180) {
          if (Math.random() < 0.5) this.scores.blue = 1;
          else this.scores.green = 1;
        }
      } else {
        const maxSeed = Math.max(2, this.scores.limit - 3);
        this.scores.blue = Math.min(maxSeed, Math.floor(ratio * 5 + Math.random() * 2.5));
        this.scores.green = Math.min(maxSeed, Math.floor(ratio * 5 + Math.random() * 2.5));
      }
    }
    this.populateBots(initialRoundElapsedSec > 90);
  }

  populateBots(seedMidRoundStats = false): void {
    // Clear existing bots first
    for (const [id, p] of Array.from(this.players.entries())) {
      if (p.isBot) {
        if (p.carryingIntel) this.dropIntel(p);
        this.players.delete(id);
        this.broadcast({ type: 'player_leave', playerId: id });
      }
    }
    if (!this.botsEnabled) return;

    const weapons: WeaponId[] = ['pistol', 'shotgun', 'smg', 'rifle', 'sniper'];
    const namePool = shuffleArray(BOT_NAMES);
    const totalBots = this.targetBotCount;
    for (let i = 0; i < totalBots; i++) {
      const team: TeamId = i % 2 === 0 ? 'blue' : 'green';
      const idx = Math.floor(i / 2);
      const weapon = weapons[Math.floor(Math.random() * weapons.length)];
      const name = namePool[i % namePool.length];
      const id = `bot_${this.meta.id}_${team}_${idx}`;
      const sp = this.pickSpawn(team);
      const route = this.pickBotRoute(idx);
      const now = Date.now();
      const seedKills = seedMidRoundStats ? Math.floor(Math.random() * 6) : 0;
      const seedDeaths = seedMidRoundStats ? Math.floor(Math.random() * 5) : 0;
      const bot: ServerPlayer = {
        ws: null,
        isBot: true,
        id,
        name,
        team,
        weapon,
        tool: 'weapon',
        x: sp.x,
        y: sp.y,
        z: sp.z,
        yaw: team === 'blue' ? -Math.PI / 2 : Math.PI / 2,
        pitch: 0,
        crouching: false,
        sprinting: false,
        aiming: false,
        alive: true,
        hp: 100,
        kills: seedKills,
        deaths: seedDeaths,
        score: seedKills + (seedMidRoundStats && Math.random() < 0.2 ? 3 : 0),
        ping: 18 + ((i * 7) % 24),
        blockColor: team === 'blue' ? 0x2563eb : 0xb91c1c,
        carryingIntel: false,
        cash: STARTING_CASH + seedKills * CASH_PER_KILL,
        ownedWeapons: [weapon],
        respawnAt: 0,
        lastShotAt: now,
        lastResupplyAt: now,
        lastMoveAt: now,
        spawnProtectedUntil: now + 1500,
        deployed: true,
        botRole: idx % 5 < 3 ? 'attacker' : 'defender',
        botMag: WEAPONS[weapon].magSize,
        botReloadUntil: 0,
        botStrafeDir: i % 2 === 0 ? 1 : -1,
        botNextStrafeAt: now + 1200 + Math.random() * 1400,
        botNextDigAt: 0,
        botNextBuildAt: now + 3000 + Math.random() * 4500,
        botNextGrenadeAt: now + 5000 + Math.random() * 6000,
        botBridgeZ: route.bridgeZ,
        botFlankZ: route.flankZ,
        botLastX: sp.x,
        botLastZ: sp.z,
        botStuckTicks: 0,
        botAvoidDirX: 0,
        botAvoidDirZ: 0,
        botAvoidUntil: 0,
        botCheckX: sp.x,
        botCheckZ: sp.z,
        botCheckAt: now + 1200,
        botStuckLevel: 0,
        botVy: 0,
        botOnGround: true,
        botLaneSeed: (i + 1) * 131,
      };
      this.players.set(id, bot);
      this.broadcast({ type: 'player_join', player: this.toPublicPlayer(bot) });
    }
    this.playerDirty = true;
  }

  rebuildMap(): void {
    const data = generateMap(this.meta.id, this.world);
    this.intel = data.intel;
    this.tents = data.tents;
    this.blueSpawns = data.blueSpawns;
    this.greenSpawns = data.greenSpawns;
    this.targets = data.targets;
    this.grenades.clear();
    this.aircraft.clear();
    this.activeNuke = null;
    this.scores.blue = 0;
    this.scores.green = 0;
    this.roundOverWinner = null;
    this.roundResetAt = null;
    this.lastTcScoreAt = Date.now();
    this.roundEndsAt = Date.now() + ROUND_DURATION_SEC * 1000;
    this.rebuildNavGrid();
  }

  getInfo(): ServerRoomInfo {
    let bluePlayers = 0;
    let greenPlayers = 0;
    for (const p of this.players.values()) {
      if (p.team === 'blue') bluePlayers++;
      else greenPlayers++;
    }
    return {
      id: this.meta.id,
      serverName: this.meta.serverName,
      mapName: this.meta.name,
      mode: this.meta.mode,
      region: this.meta.region,
      players: this.players.size,
      maxPlayers: MAX_PLAYERS_PER_SERVER,
      scoreBlue: this.scores.blue,
      scoreGreen: this.scores.green,
      scoreLimit: this.scores.limit,
      bluePlayers,
      greenPlayers,
      targetsEnabled: this.targetsEnabled,
      lobbyStartedAt: this.lobbyStartedAt,
      roundEndsAt: this.roundEndsAt,
    };
  }

  toPublicPlayer(p: ServerPlayer): PlayerSnapshot {
    return {
      id: p.id,
      name: p.name,
      team: p.team,
      weapon: p.weapon,
      tool: p.tool,
      x: p.x,
      y: p.y,
      z: p.z,
      yaw: p.yaw,
      pitch: p.pitch,
      crouching: p.crouching,
      sprinting: p.sprinting,
      aiming: p.aiming,
      alive: p.alive,
      hp: p.hp,
      kills: p.kills,
      deaths: p.deaths,
      score: p.score,
      ping: p.ping,
      blockColor: p.blockColor,
      carryingIntel: p.carryingIntel,
      cash: p.cash,
      ownedWeapons: [...p.ownedWeapons],
      respawnAt: p.respawnAt,
    };
  }

  createSnapshotPayload(yourId: string): MapSnapshotPayload {
    return {
      roomId: this.meta.id,
      mode: this.meta.mode,
      serverName: this.meta.serverName,
      rle: this.world.encodeRLE(),
      scores: { ...this.scores },
      intel: this.intel.map((i) => ({ ...i })),
      tents: this.tents.map((t) => ({ ...t })),
      players: Array.from(this.players.values()).map((p) => this.toPublicPlayer(p)),
      grenades: Array.from(this.grenades.values()).map((g) => ({
        id: g.id,
        ownerId: g.ownerId,
        team: g.team,
        x: g.x,
        y: g.y,
        z: g.z,
        vx: g.vx,
        vy: g.vy,
        vz: g.vz,
        explodeAt: g.explodeAt,
      })),
      targets: this.targets.map((t) => ({ ...t })),
      targetsEnabled: this.targetsEnabled,
      aircraft: Array.from(this.aircraft.values()).map((a) => this.toPublicAircraft(a)),
      nukeState:
        this.activeNuke && !this.activeNuke.detonated
          ? {
              callerName: this.activeNuke.callerName,
              team: this.activeNuke.team,
              impactAt: this.activeNuke.impactAt,
              targetX: this.activeNuke.targetX,
              targetZ: this.activeNuke.targetZ,
            }
          : null,
      roundOverWinner: this.roundOverWinner,
      roundResetAt: this.roundResetAt,
      roundEndsAt: this.roundEndsAt,
      lobbyStartedAt: this.lobbyStartedAt,
      yourId,
    };
  }

  send(ws: WebSocket | null, msg: ServerMessage): void {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  broadcast(msg: ServerMessage, excludeId?: string): void {
    const raw = JSON.stringify(msg);
    for (const p of this.players.values()) {
      if (excludeId && p.id === excludeId) continue;
      if (p.ws && p.ws.readyState === WebSocket.OPEN) {
        p.ws.send(raw);
      }
    }
  }

  broadcastSystem(text: string): void {
    const message: ChatMessage = {
      id: this.nextChatId++,
      senderName: 'SERVER',
      senderTeam: null,
      teamOnly: false,
      text,
      system: true,
      timestamp: Date.now(),
    };
    this.broadcast({ type: 'chat', message });
  }

  pickSpawn(team: TeamId): Vec3 {
    const list = team === 'blue' ? this.blueSpawns : this.greenSpawns;
    const spot = list[Math.floor(Math.random() * list.length)] ?? { x: team === 'blue' ? 16.5 : MAP_X - 16.5, z: MAP_Z / 2 };
    const ix = Math.max(1, Math.min(MAP_X - 2, Math.floor(spot.x)));
    const iz = Math.max(1, Math.min(MAP_Z - 2, Math.floor(spot.z)));
    const navY = this.navWalkY[iz * MAP_X + ix];
    const y = navY > 0 ? navY : this.findSeedStandingY(ix, iz, 2, 16) || this.world.getSurfaceY(spot.x, spot.z);
    if (!this.botCollides(spot.x, y, spot.z)) {
      return { x: spot.x, y, z: spot.z };
    }
    return this.findNearestOpenSpot(spot.x, y, spot.z, 4);
  }

  autoBalanceTeam(): TeamId {
    let blue = 0;
    let green = 0;
    for (const p of this.players.values()) {
      if (p.team === 'blue') blue++;
      else green++;
    }
    return blue <= green ? 'blue' : 'green';
  }

  addPlayer(ws: WebSocket, id: string, name: string): ServerPlayer {
    const cleanName = name.trim().slice(0, 18) || `Soldier-${id.slice(0, 4)}`;
    const team = this.autoBalanceTeam();
    const spawn = this.pickSpawn(team);
    const now = Date.now();
    const player: ServerPlayer = {
      ws,
      id,
      name: cleanName,
      team,
      weapon: 'pistol',
      tool: 'weapon',
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      yaw: team === 'blue' ? -Math.PI / 2 : Math.PI / 2,
      pitch: 0,
      crouching: false,
      sprinting: false,
      aiming: false,
      alive: false, // wait for deploy click (or spawn right away)
      hp: 100,
      kills: 0,
      deaths: 0,
      score: 0,
      ping: 0,
      blockColor: AOS_PALETTE[DEFAULT_BLOCK_COLOR_INDEX],
      carryingIntel: false,
      cash: STARTING_CASH,
      ownedWeapons: ['pistol'],
      respawnAt: 0,
      lastShotAt: 0,
      lastResupplyAt: now,
      lastMoveAt: now,
      spawnProtectedUntil: 0,
      deployed: false,
      streakCount: 0,
      unlockedStreaks: [],
      usedStreaks: [],
      lastKillAt: 0,
      multiKillCount: 0,
      prevX: spawn.x,
      prevZ: spawn.z,
      moveSpeed: 0,
    };

    this.players.set(id, player);
    this.send(ws, { type: 'init', payload: this.createSnapshotPayload(id) });
    this.broadcast({ type: 'player_join', player: this.toPublicPlayer(player) }, id);
    this.broadcastSystem(`${cleanName} connected`);
    return player;
  }

  removePlayer(id: string): void {
    const p = this.players.get(id);
    if (!p) return;
    if (p.carryingIntel) {
      this.dropIntel(p);
    }
    this.players.delete(id);
    this.broadcast({ type: 'player_leave', playerId: id });
    this.broadcastSystem(`${p.name} disconnected`);
  }

  private toPublicAircraft(a: ServerAircraft): AircraftSnapshot {
    return {
      id: a.id,
      kind: a.kind,
      ownerId: a.ownerId,
      team: a.team,
      x: a.x,
      y: a.y,
      z: a.z,
      yaw: a.yaw,
      hp: a.hp,
      maxHp: a.maxHp,
      targetX: a.targetX,
      targetZ: a.targetZ,
      radius: a.radius,
      dropped: a.dropped,
      expiresAt: a.expiresAt,
    };
  }

  private getMultiKillLabel(count: number): string {
    if (count >= 7) return 'MONSTER KILL';
    if (count === 6) return 'ULTRA KILL';
    if (count === 5) return 'PENTA KILL';
    if (count === 4) return 'QUADRA KILL';
    if (count === 3) return 'TRIPLE KILL';
    return 'DOUBLE KILL';
  }

  private sendStreakUpdate(
    p: ServerPlayer,
    multiKill?: { label: string; count: number; id: number }
  ): void {
    if (p.isBot || !p.ws) return;
    this.send(p.ws, {
      type: 'streak_update',
      streakCount: p.streakCount ?? 0,
      unlockedStreaks: [...(p.unlockedStreaks ?? [])],
      usedStreaks: [...(p.usedStreaks ?? [])],
      multiKill,
    });
  }

  private buildBotWaypoints(team: TeamId, seedIdx?: number): Array<{ x: number; z: number }> {
    const midX = MAP_X / 2;
    const midZ = MAP_Z / 2;
    let route: Array<{ x: number; z: number }>;

    if (this.meta.id === 'babel') {
      const routes: Array<Array<{ x: number; z: number }>> = [
        // Far North Village: hut -> mini-fort -> north bridge -> enemy mini-fort -> hut
        [
          { x: 42, z: 24 },
          { x: 66, z: 38 },
          { x: midX - 24, z: 36 },
          { x: midX + 24, z: 36 },
          { x: MAP_X - 66, z: 38 },
          { x: MAP_X - 42, z: 24 },
        ],
        // Upper-Mid Watchtower & Bridge 62
        [
          { x: 56, z: midZ - 28 },
          { x: midX - 28, z: 48 },
          { x: midX - 22, z: 62 },
          { x: midX + 22, z: 62 },
          { x: MAP_X - 56, z: midZ - 28 },
        ],
        // Outer North Rim crossing
        [
          { x: 46, z: 54 },
          { x: 86, z: 24 },
          { x: midX, z: 26 },
          { x: MAP_X - 86, z: 24 },
          { x: MAP_X - 46, z: 54 },
        ],
        // Lower-Mid Watchtower & Bridge MAP_Z-62
        [
          { x: 56, z: midZ + 28 },
          { x: midX - 22, z: MAP_Z - 62 },
          { x: midX + 22, z: MAP_Z - 62 },
          { x: midX + 28, z: MAP_Z - 48 },
          { x: MAP_X - 56, z: midZ + 28 },
        ],
        // Far South Village: hut -> mini-fort -> south bridge -> enemy mini-fort -> hut
        [
          { x: 42, z: MAP_Z - 24 },
          { x: 66, z: MAP_Z - 38 },
          { x: midX - 24, z: MAP_Z - 36 },
          { x: midX + 24, z: MAP_Z - 36 },
          { x: MAP_X - 66, z: MAP_Z - 38 },
          { x: MAP_X - 42, z: MAP_Z - 24 },
        ],
      ];
      const pick = seedIdx !== undefined ? seedIdx % routes.length : Math.floor(Math.random() * routes.length);
      route = routes[pick];
    } else if (this.meta.id === 'hallway') {
      const routes: Array<Array<{ x: number; z: number }>> = [
        // North Mesa Fort & Hut flank
        [
          { x: 36, z: midZ - 30 },
          { x: 62, z: midZ - 30 },
          { x: midX, z: midZ - 36 },
          { x: MAP_X - 62, z: midZ - 30 },
          { x: MAP_X - 36, z: midZ - 30 },
        ],
        // South Mesa Fort & Hut flank
        [
          { x: 36, z: midZ + 30 },
          { x: midX - 26, z: midZ + 30 },
          { x: midX, z: midZ + 36 },
          { x: MAP_X - 62, z: midZ + 30 },
          { x: MAP_X - 36, z: midZ + 30 },
        ],
        // Upper Corridor (uses open north gatehouse portal, avoids baffle)
        [
          { x: 44, z: midZ - 10 },
          { x: 76, z: midZ - 9 },
          { x: midX - 14, z: midZ - 8.5 },
          { x: midX + 14, z: midZ - 8.5 },
          { x: MAP_X - 76, z: midZ - 9 },
          { x: MAP_X - 44, z: midZ - 10 },
        ],
        // Lower Corridor (uses open south gatehouse portal, avoids baffle)
        [
          { x: 44, z: midZ + 10 },
          { x: 76, z: midZ + 9 },
          { x: midX - 14, z: midZ + 8.5 },
          { x: midX + 14, z: midZ + 8.5 },
          { x: MAP_X - 76, z: midZ + 9 },
          { x: MAP_X - 44, z: midZ + 10 },
        ],
      ];
      const pick = seedIdx !== undefined ? seedIdx % routes.length : Math.floor(Math.random() * routes.length);
      route = routes[pick];
    } else {
      // Arena Pit (TC): outer desert forts, huts, Sector A, Sector C, and ring-edge Sector B approaches
      const routes: Array<Array<{ x: number; z: number }>> = [
        [
          { x: 40, z: midZ - 26 },
          { x: 64, z: midZ - 34 },
          { x: 82, z: 46 },
          { x: midX, z: 30.5 },
          { x: MAP_X - 82, z: 46 },
        ],
        [
          { x: 40, z: midZ + 26 },
          { x: 64, z: midZ + 34 },
          { x: 82, z: MAP_Z - 46 },
          { x: midX, z: MAP_Z - 29.5 },
          { x: MAP_X - 82, z: MAP_Z - 46 },
        ],
        [
          { x: 64, z: midZ - 34 },
          { x: midX - 28, z: midZ },
          { x: midX, z: midZ - 14 },
          { x: midX + 28, z: midZ },
        ],
        [
          { x: 64, z: midZ + 34 },
          { x: midX - 28, z: midZ },
          { x: midX, z: midZ + 14 },
          { x: midX + 28, z: midZ },
        ],
      ];
      const pick = seedIdx !== undefined ? seedIdx % routes.length : Math.floor(Math.random() * routes.length);
      route = routes[pick];
    }

    return team === 'blue' ? route.map((w) => ({ ...w })) : [...route].reverse().map((w) => ({ ...w }));
  }

  pickBotRoute(seedIdx?: number): { bridgeZ: number; flankZ: number } {
    const midZ = MAP_Z / 2;
    const bridges = [36, 62, MAP_Z - 62, MAP_Z - 36];
    const flanks =
      this.meta.id === 'babel'
        ? [28, 48, 62, MAP_Z - 62, MAP_Z - 48, MAP_Z - 28]
        : this.meta.id === 'hallway'
          ? [midZ - 32, midZ - 9, midZ + 9, midZ + 32]
          : [30, 52, MAP_Z - 52, MAP_Z - 30];
    const bi = seedIdx !== undefined ? seedIdx % bridges.length : Math.floor(Math.random() * bridges.length);
    const fi = seedIdx !== undefined ? seedIdx % flanks.length : Math.floor(Math.random() * flanks.length);
    return { bridgeZ: bridges[bi], flankZ: flanks[fi] };
  }

  evictOneBot(): boolean {
    for (const [id, p] of this.players.entries()) {
      if (p.isBot && !p.carryingIntel) {
        this.players.delete(id);
        this.broadcast({ type: 'player_leave', playerId: id });
        this.playerDirty = true;
        return true;
      }
    }
    for (const [id, p] of this.players.entries()) {
      if (p.isBot) {
        if (p.carryingIntel) this.dropIntel(p);
        this.players.delete(id);
        this.broadcast({ type: 'player_leave', playerId: id });
        this.playerDirty = true;
        return true;
      }
    }
    return false;
  }

  isNearTent(x: number, z: number, radius = 8.5): boolean {
    for (const t of this.tents) {
      if (Math.hypot(x - t.x, z - t.z) <= radius) return true;
    }
    return false;
  }

  isInsideCastle(x: number, z: number): boolean {
    const midZ = MAP_Z / 2;
    const inZ = Math.abs(z - midZ) <= 22;
    if (!inZ) return false;
    return x <= 42 || x >= MAP_X - 42;
  }

  isNoBuildZone(x: number, z: number): boolean {
    return this.isNearTent(x, z, 10.5) || this.isInsideCastle(x, z);
  }

  private isNearAnyPlayer(x: number, z: number, radius = 2.4, excludeId?: string): boolean {
    for (const p of this.players.values()) {
      if (!p.alive || p.id === excludeId) continue;
      if (Math.hypot(p.x - x, p.z - z) <= radius) return true;
    }
    return false;
  }

  private findNearestOpenSpot(x: number, y: number, z: number, maxR = 6, preferX?: number, preferZ?: number): Vec3 {
    const baseY = Math.max(1, Math.floor(y));
    let best: Vec3 | null = null;
    let bestScore = Infinity;

    const tryCandidate = (cx: number, cy: number, cz: number): void => {
      if (cx < 1.2 || cx > MAP_X - 1.2 || cz < 1.2 || cz > MAP_Z - 1.2 || cy < 1 || cy > MAP_Y - 3) return;
      if (this.botCollides(cx, cy, cz)) return;
      const dist = Math.hypot(cx - x, cz - z);
      const goalBias =
        preferX !== undefined && preferZ !== undefined ? Math.hypot(preferX - cx, preferZ - cz) * 0.15 : 0;
      const vertPenalty = Math.abs(cy - y) * 0.45;
      const score = dist + goalBias + vertPenalty;
      if (score < bestScore) {
        bestScore = score;
        best = { x: cx, y: cy, z: cz };
      }
    };

    for (let r = 1; r <= maxR; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const cx = Math.floor(x + dx) + 0.5;
          const cz = Math.floor(z + dz) + 0.5;
          // Check same elevation, +/-1 step, and surface
          for (const dy of [0, 1, -1, 2]) {
            const cy = baseY + dy;
            if (cy >= 1 && this.world.isSolid(Math.floor(cx), cy - 1, Math.floor(cz))) {
              tryCandidate(cx, cy, cz);
            }
          }
          const sy = this.world.getSurfaceY(cx, cz);
          if (Math.abs(sy - y) <= 5) {
            tryCandidate(cx, sy, cz);
          }
        }
      }
      if (best && r >= 2) return best;
    }

    const sy = Math.max(1, this.world.getSurfaceY(x, z));
    return best ?? { x: Math.max(1.5, Math.min(MAP_X - 1.5, x)), y: sy, z: Math.max(1.5, Math.min(MAP_Z - 1.5, z)) };
  }

  private probeAvoidDirection(
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirZ: number,
    strafeSign: number
  ): { x: number; z: number } {
    const baseAngle = Math.atan2(dirZ, dirX);
    const s = strafeSign >= 0 ? 1 : -1;
    const offsets = [0.7 * s, -0.7 * s, 1.3 * s, -1.3 * s, 2.0 * s, -2.0 * s, 2.65 * s, -2.65 * s];
    let bestDir = { x: -dirZ * s, z: dirX * s };
    let bestScore = -Infinity;

    for (let i = 0; i < offsets.length; i++) {
      const a = baseAngle + offsets[i];
      const cx = Math.cos(a);
      const cz = Math.sin(a);
      let clearSteps = 0;
      let curY = y;
      let hitWall = false;
      for (const dist of [1.2, 2.4, 3.8, 5.2]) {
        const tx = x + cx * dist;
        const tz = z + cz * dist;
        if (tx < 1.5 || tx > MAP_X - 1.5 || tz < 1.5 || tz > MAP_Z - 1.5) {
          hitWall = true;
          break;
        }
        if (!this.botCollides(tx, curY, tz)) {
          clearSteps++;
        } else if (!this.botCollides(tx, curY + 1.05, tz)) {
          curY += 1.05;
          clearSteps += 0.85;
        } else {
          hitWall = true;
          break;
        }
      }
      // Slight bonus for staying closer to goal heading and preferred strafe side
      const headingBonus = Math.cos(offsets[i]) * 0.45;
      const sideBonus = offsets[i] * s > 0 ? 0.12 : 0;
      const score = clearSteps + headingBonus + sideBonus - (hitWall ? 0.25 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestDir = { x: cx, z: cz };
      }
    }
    return bestDir;
  }

  spawnPlayer(p: ServerPlayer): void {
    const sp = this.pickSpawn(p.team);
    p.x = sp.x;
    p.y = sp.y;
    p.z = sp.z;
    p.yaw = p.team === 'blue' ? -Math.PI / 2 : Math.PI / 2;
    p.pitch = 0;
    p.alive = true;
    p.hp = 100;
    p.carryingIntel = false;
    p.crouching = false;
    p.sprinting = false;
    p.aiming = false;
    p.respawnAt = 0;
    p.spawnProtectedUntil = Date.now() + 1800;
    if (p.isBot) {
      const now = Date.now();
      const route = this.pickBotRoute();
      p.botBridgeZ = route.bridgeZ;
      p.botFlankZ = route.flankZ;
      p.botWaypoints = this.buildBotWaypoints(p.team);
      p.botWaypointIdx = 0;
      p.botRouteForward = true;
      p.botStuckTicks = 0;
      p.botAvoidDirX = 0;
      p.botAvoidDirZ = 0;
      p.botAvoidUntil = 0;
      p.botCheckX = sp.x;
      p.botCheckZ = sp.z;
      p.botCheckAt = now + 1100;
      p.botStuckLevel = 0;
      p.botVy = 0;
      p.botOnGround = true;
      p.botMag = WEAPONS[p.weapon].magSize;
      p.botReloadUntil = 0;
      p.botPath = undefined;
      p.botPathIdx = 0;
      p.botPathAt = 0;
      p.botPathGoalKey = undefined;
      const roles: Array<'attacker' | 'defender'> = ['attacker', 'attacker', 'defender'];
      p.botRole = roles[Math.floor(Math.random() * roles.length)];
    } else {
      p.streakCount = 0;
      p.unlockedStreaks = [];
      p.usedStreaks = [];
      p.multiKillCount = 0;
      p.lastKillAt = 0;
      this.sendStreakUpdate(p);
    }
    p.prevX = sp.x;
    p.prevZ = sp.z;
    p.moveSpeed = 0;
    this.playerDirty = true;
    this.broadcast({ type: 'player_spawn', player: this.toPublicPlayer(p) });
  }

  dropIntel(carrier: ServerPlayer): void {
    const intel = this.intel.find((i) => i.carrierId === carrier.id);
    if (!intel) return;
    intel.carrierId = null;
    intel.x = carrier.x;
    intel.z = carrier.z;
    intel.y = Math.max(2, this.world.getSurfaceY(carrier.x, carrier.z));
    intel.droppedAt = Date.now();
    carrier.carryingIntel = false;
    this.broadcast({
      type: 'objective_update',
      scores: { ...this.scores },
      intel: this.intel.map((i) => ({ ...i })),
      tents: this.tents.map((t) => ({ ...t })),
      event: { kind: 'intel_dropped', team: intel.team, actorName: carrier.name },
    });
  }

  killPlayer(
    victim: ServerPlayer,
    killer: ServerPlayer | null,
    weapon: KillFeedEntry['weapon'],
    headshot = false
  ): void {
    if (!victim.alive) return;
    victim.alive = false;
    victim.hp = 0;
    victim.deaths++;
    victim.respawnAt = Date.now() + RESPAWN_TIME_SEC * 1000;
    if (victim.carryingIntel) {
      this.dropIntel(victim);
    }

    if (killer && killer.id !== victim.id && killer.team !== victim.team) {
      killer.kills++;
      killer.score += headshot ? 2 : 1;
      const earned = CASH_PER_KILL + (headshot ? CASH_HEADSHOT_BONUS : 0);
      this.awardCash(killer, earned, headshot ? 'Headshot kill' : 'Kill');

      // Human-only killstreaks & Unreal Tournament multi-kill popup
      if (!killer.isBot) {
        const now = Date.now();
        killer.streakCount = (killer.streakCount ?? 0) + 1;
        const unlocked = killer.unlockedStreaks ?? [];
        if (killer.streakCount >= STREAK_UAV_KILLS && !unlocked.includes('uav')) {
          unlocked.push('uav');
        }
        if (killer.streakCount >= STREAK_AIRSTRIKE_KILLS && !unlocked.includes('airstrike')) {
          unlocked.push('airstrike');
        }
        if (killer.streakCount >= STREAK_HELI_KILLS && !unlocked.includes('heli')) {
          unlocked.push('heli');
        }
        if (killer.streakCount >= STREAK_NUKE_KILLS && !unlocked.includes('nuke')) {
          unlocked.push('nuke');
        }
        killer.unlockedStreaks = unlocked;

        if (now - (killer.lastKillAt ?? 0) <= MULTIKILL_WINDOW_MS) {
          killer.multiKillCount = (killer.multiKillCount ?? 0) + 1;
        } else {
          killer.multiKillCount = 1;
        }
        killer.lastKillAt = now;
        const multiKill =
          killer.multiKillCount >= 2
            ? {
                label: this.getMultiKillLabel(killer.multiKillCount),
                count: killer.multiKillCount,
                id: this.nextMultiKillId++,
              }
            : undefined;
        this.sendStreakUpdate(killer, multiKill);
      }
    }

    if (!victim.isBot) {
      victim.streakCount = 0;
      victim.unlockedStreaks = [];
      victim.usedStreaks = [];
      victim.multiKillCount = 0;
      victim.lastKillAt = 0;
      this.sendStreakUpdate(victim);
    }

    const kill: KillFeedEntry = {
      id: this.nextKillId++,
      killerId: killer ? killer.id : null,
      killerName: killer ? killer.name : '',
      killerTeam: killer ? killer.team : null,
      victimName: victim.name,
      victimTeam: victim.team,
      weapon,
      headshot,
      timestamp: Date.now(),
    };

    this.broadcast({
      type: 'player_death',
      victimId: victim.id,
      respawnAt: victim.respawnAt,
      kill,
    });
    this.playerDirty = true;
  }

  handleMessage(playerId: string, msg: ClientMessage): void {
    const p = this.players.get(playerId);
    if (!p) return;
    const now = Date.now();

    switch (msg.type) {
      case 'ping': {
        this.send(p.ws, { type: 'pong', t: msg.t, ping: p.ping });
        return;
      }

      case 'deploy': {
        const changedTeam = p.team !== msg.team;
        if (changedTeam && p.carryingIntel) {
          this.dropIntel(p);
        }
        p.team = msg.team;
        const spec = WEAPONS[msg.weapon];
        if (spec) {
          if (p.ownedWeapons.includes(msg.weapon)) {
            p.weapon = msg.weapon;
          } else if (p.cash >= spec.price) {
            p.cash -= spec.price;
            p.ownedWeapons.push(msg.weapon);
            p.weapon = msg.weapon;
            this.send(p.ws, {
              type: 'cash_update',
              cash: p.cash,
              ownedWeapons: [...p.ownedWeapons],
              equippedWeapon: p.weapon,
              delta: -spec.price,
              reason: `Bought ${spec.shortName}`,
            });
          } else if (!p.ownedWeapons.includes(p.weapon)) {
            p.weapon = p.ownedWeapons[0] ?? 'pistol';
          }
        }
        p.deployed = true;
        this.spawnPlayer(p);
        return;
      }

      case 'buy_weapon': {
        const spec = WEAPONS[msg.weapon];
        if (!spec) return;
        if (p.ownedWeapons.includes(msg.weapon)) {
          p.weapon = msg.weapon;
          p.tool = 'weapon';
          this.playerDirty = true;
          this.send(p.ws, {
            type: 'cash_update',
            cash: p.cash,
            ownedWeapons: [...p.ownedWeapons],
            equippedWeapon: p.weapon,
            delta: 0,
            reason: `Equipped ${spec.shortName}`,
          });
          return;
        }
        if (p.cash < spec.price) {
          this.send(p.ws, {
            type: 'error',
            message: `Need $${spec.price} for ${spec.shortName}`,
          });
          return;
        }
        p.cash -= spec.price;
        p.ownedWeapons.push(msg.weapon);
        p.weapon = msg.weapon;
        p.tool = 'weapon';
        this.playerDirty = true;
        this.send(p.ws, {
          type: 'cash_update',
          cash: p.cash,
          ownedWeapons: [...p.ownedWeapons],
          equippedWeapon: p.weapon,
          delta: -spec.price,
          reason: `Bought ${spec.shortName}`,
        });
        return;
      }

      case 'move': {
        if (!p.alive) return;
        const prevX = p.x;
        const prevZ = p.z;
        const dtMove = Math.max(0.02, Math.min(0.25, (now - p.lastMoveAt) / 1000));
        // Clamp position inside world bounds
        p.x = Math.max(0.5, Math.min(MAP_X - 0.5, Number(msg.x) || p.x));
        p.y = Math.max(0.5, Math.min(MAP_Y + 4, Number(msg.y) || p.y));
        p.z = Math.max(0.5, Math.min(MAP_Z - 0.5, Number(msg.z) || p.z));
        p.moveSpeed = Math.hypot(p.x - prevX, p.z - prevZ) / dtMove;
        p.prevX = prevX;
        p.prevZ = prevZ;
        p.yaw = Number(msg.yaw) || 0;
        p.pitch = Math.max(-1.54, Math.min(1.54, Number(msg.pitch) || 0));
        p.crouching = Boolean(msg.crouching);
        p.sprinting = Boolean(msg.sprinting);
        p.aiming = Boolean(msg.aiming);
        p.tool = msg.tool;
        p.blockColor = (msg.blockColor >>> 0) & 0xffffff;
        p.lastMoveAt = now;
        this.playerDirty = true;

        // Carry intel along with player
        if (p.carryingIntel) {
          const carried = this.intel.find((i) => i.carrierId === p.id);
          if (carried) {
            carried.x = p.x;
            carried.y = p.y + 1.5;
            carried.z = p.z;
            this.objectiveDirty = true;
          }
        }
        return;
      }

      case 'voxel_edit': {
        if (!p.alive || this.roundOverWinner) return;
        const maxReach = msg.action === 'build' ? BUILD_REACH + 2.5 : DIG_REACH + 2.5;
        const applied: VoxelEdit[] = [];
        const removedCoords: Vec3[] = [];

        for (const edit of msg.edits.slice(0, 14)) {
          const ix = Math.floor(edit.x);
          const iy = Math.floor(edit.y);
          const iz = Math.floor(edit.z);
          if (!this.world.inBounds(ix, iy, iz)) continue;
          const dist = Math.hypot(ix + 0.5 - p.x, iy + 0.5 - (p.y + 1.4), iz + 0.5 - p.z);
          if (dist > maxReach) continue;

          if (edit.color === 0) {
            if (iy === 0) continue; // bedrock
            if (this.world.set(ix, iy, iz, 0)) {
              applied.push({ x: ix, y: iy, z: iz, color: 0 });
              removedCoords.push({ x: ix, y: iy, z: iz });
            }
          } else {
            // Avoid trapping players inside blocks
            if (this.world.getRaw(ix, iy, iz) !== 0) continue;
            if (this.world.set(ix, iy, iz, edit.color & 0xffffff)) {
              applied.push({ x: ix, y: iy, z: iz, color: edit.color & 0xffffff });
            }
          }
        }

        if (applied.length > 0) {
          this.navDirty = true;
          this.broadcast({ type: 'voxel_batch', edits: applied });
        }

        if (removedCoords.length > 0) {
          const collapsed = this.world.findFloatingCollapses(removedCoords, 220);
          if (collapsed.length > 0) {
            this.navDirty = true;
            this.broadcast({ type: 'voxel_batch', edits: collapsed, collapsed: true });
          }
        }
        return;
      }

      case 'shoot': {
        if (!p.alive || this.roundOverWinner) return;
        const spec = WEAPONS[msg.weapon];
        if (!spec || !p.ownedWeapons.includes(msg.weapon)) return;
        if (now - p.lastShotAt < spec.fireDelay * 780) return;
        p.lastShotAt = now;

        const baseDir = normalize(msg.dir);
        const origin: Vec3 = {
          x: p.x,
          y: p.y + (p.crouching ? EYE_HEIGHT_CROUCH : EYE_HEIGHT_STAND),
          z: p.z,
        };
        // Allow generous positional tolerance for client camera origin / latency
        if (Math.hypot(msg.origin.x - origin.x, msg.origin.y - origin.y, msg.origin.z - origin.z) < 3.2) {
          origin.x = msg.origin.x;
          origin.y = msg.origin.y;
          origin.z = msg.origin.z;
        }

        const rand = mulberry32(msg.seed || now);
        const spread = msg.aiming ? spec.spreadAds : spec.spreadHip;
        const brokenEdits: VoxelEdit[] = [];
        const removedCoords: Vec3[] = [];
        // Aggregate pellet hits per target so shotguns report crisp summed damage
        const playerHitAgg = new Map<
          string,
          { target: ServerPlayer; damage: number; headshot: boolean; killed: boolean }
        >();
        const dummyHitAgg = new Map<
          string,
          { dummy: TargetDummyState; damage: number; headshot: boolean; killed: boolean }
        >();
        const hitHalfWidth = PLAYER_HALF_WIDTH + 0.18;

        for (let i = 0; i < spec.pellets; i++) {
          const rx = (rand() - 0.5) * 2 * spread;
          const ry = (rand() - 0.5) * 2 * spread;
          const rz = (rand() - 0.5) * 2 * spread;
          const dir = normalize({
            x: baseDir.x + rx,
            y: baseDir.y + ry,
            z: baseDir.z + rz,
          });

          const vHit = this.world.raycast(origin, dir, spec.maxRange);
          let bestDist = vHit.hit ? vHit.distance : spec.maxRange;
          let hitPlayer: ServerPlayer | null = null;
          let hitZone: HitZone = 'torso';
          let hitDummy: TargetDummyState | null = null;
          let hitAircraft: ServerAircraft | null = null;

          // Check opposing UAV & Attack Heli (airstrike jet cannot be shot down!)
          for (const ac of this.aircraft.values()) {
            if (ac.kind === 'airstrike' || ac.team === p.team) continue;
            const hx = ac.kind === 'heli' ? 4.4 : 3.0;
            const hy = ac.kind === 'heli' ? 2.1 : 1.4;
            const tHit = rayAABB(
              origin,
              dir,
              ac.x - hx,
              ac.y - hy,
              ac.z - hx,
              ac.x + hx,
              ac.y + hy,
              ac.z + hx
            );
            if (tHit !== null && tHit < bestDist) {
              bestDist = tHit;
              hitAircraft = ac;
              hitPlayer = null;
              hitDummy = null;
            }
          }

          // Check opposing players with torso/arms-matched hitbox
          for (const target of this.players.values()) {
            if (!target.alive || target.id === p.id || target.team === p.team) continue;
            if (target.spawnProtectedUntil > now) continue;
            const h = target.crouching ? PLAYER_HEIGHT_CROUCH : PLAYER_HEIGHT_STAND;
            const tHit = rayAABB(
              origin,
              dir,
              target.x - hitHalfWidth,
              target.y,
              target.z - hitHalfWidth,
              target.x + hitHalfWidth,
              target.y + h,
              target.z + hitHalfWidth
            );
            if (tHit !== null && tHit < bestDist) {
              bestDist = tHit;
              hitPlayer = target;
              hitDummy = null;
              hitAircraft = null;
              const hitY = origin.y + dir.y * tHit - target.y;
              if (hitY >= h * 0.72) hitZone = 'head';
              else if (hitY >= h * 0.36) hitZone = 'torso';
              else hitZone = 'limbs';
            }
          }

          // Check range targets if enabled
          if (this.targetsEnabled) {
            for (const dummy of this.targets) {
              if (!dummy.alive) continue;
              const tHit = rayAABB(
                origin,
                dir,
                dummy.x - 0.65,
                dummy.y,
                dummy.z - 0.65,
                dummy.x + 0.65,
                dummy.y + 2.45,
                dummy.z + 0.65
              );
              if (tHit !== null && tHit < bestDist) {
                bestDist = tHit;
                hitDummy = dummy;
                hitPlayer = null;
                const hitY = origin.y + dir.y * tHit - dummy.y;
                hitZone = hitY >= 1.72 ? 'head' : 'torso';
              }
            }
          }

          const endPos: Vec3 = {
            x: origin.x + dir.x * bestDist,
            y: origin.y + dir.y * bestDist,
            z: origin.z + dir.z * bestDist,
          };

          // Broadcast tracer for first pellet or every 2nd shotgun pellet
          if (i === 0 || i % 2 === 0) {
            this.broadcast(
              { type: 'tracer', from: origin, to: endPos, team: p.team, weapon: msg.weapon, ownerId: p.id },
              p.id
            );
          }

          if (hitAircraft) {
            const acDmg = Math.max(14, Math.round(spec.damageTorso * (msg.weapon === 'sniper' ? 1.25 : 0.9)));
            hitAircraft.hp = Math.max(0, hitAircraft.hp - acDmg);
            const destroyed = hitAircraft.hp <= 0;
            this.aircraftDirty = true;
            this.send(p.ws, {
              type: 'hit_confirm',
              targetId: `ac_${hitAircraft.id}`,
              headshot: false,
              killed: destroyed,
              damage: acDmg,
            });
            if (destroyed) {
              this.aircraft.delete(hitAircraft.id);
              const label = hitAircraft.kind === 'heli' ? 'HELI' : 'UAV';
              this.awardCash(p, CASH_STREAK_DESTROY, `Destroyed ${label}`);
              this.broadcast({
                type: 'aircraft_destroy',
                id: hitAircraft.id,
                kind: hitAircraft.kind,
                x: hitAircraft.x,
                y: hitAircraft.y,
                z: hitAircraft.z,
                killerName: p.name,
                team: hitAircraft.team,
              });
              this.broadcastSystem(`${p.name} shot down the enemy ${label}!`);
              this.broadcast({
                type: 'aircraft_update',
                aircraft: Array.from(this.aircraft.values()).map((a) => this.toPublicAircraft(a)),
              });
            }
          } else if (hitPlayer) {
            const dmg =
              hitZone === 'head'
                ? spec.damageHead
                : hitZone === 'torso'
                  ? spec.damageTorso
                  : spec.damageLimbs;
            hitPlayer.hp = Math.max(0, hitPlayer.hp - dmg);
            const killed = hitPlayer.hp <= 0;
            const prev = playerHitAgg.get(hitPlayer.id);
            if (prev) {
              prev.damage += dmg;
              prev.headshot = prev.headshot || hitZone === 'head';
              prev.killed = prev.killed || killed;
            } else {
              playerHitAgg.set(hitPlayer.id, {
                target: hitPlayer,
                damage: dmg,
                headshot: hitZone === 'head',
                killed,
              });
            }
            if (killed) {
              this.killPlayer(hitPlayer, p, msg.weapon, hitZone === 'head');
            }
          } else if (hitDummy) {
            const dmg = hitZone === 'head' ? spec.damageHead : spec.damageTorso;
            hitDummy.hp = Math.max(0, hitDummy.hp - dmg);
            const killed = hitDummy.hp <= 0;
            if (killed) {
              hitDummy.alive = false;
              hitDummy.respawnAt = now + 4000;
            }
            const prev = dummyHitAgg.get(hitDummy.id);
            if (prev) {
              prev.damage += dmg;
              prev.headshot = prev.headshot || hitZone === 'head';
              prev.killed = prev.killed || killed;
            } else {
              dummyHitAgg.set(hitDummy.id, {
                dummy: hitDummy,
                damage: dmg,
                headshot: hitZone === 'head',
                killed,
              });
            }
          } else if (vHit.hit && vHit.distance <= 80 && vHit.y > 0) {
            const dmgRes = this.world.damageVoxel(vHit.x, vHit.y, vHit.z, spec.blockHitsToBreak);
            if (dmgRes.broken) {
              brokenEdits.push({ x: vHit.x, y: vHit.y, z: vHit.z, color: 0 });
              removedCoords.push({ x: vHit.x, y: vHit.y, z: vHit.z });
            } else if (dmgRes.wear > 0) {
              this.broadcast({
                type: 'voxel_damage',
                updates: [{ x: vHit.x, y: vHit.y, z: vHit.z, wear: dmgRes.wear }],
              });
            }
          }
        }

        for (const hit of playerHitAgg.values()) {
          this.send(p.ws, {
            type: 'hit_confirm',
            targetId: hit.target.id,
            headshot: hit.headshot,
            killed: hit.killed,
            damage: hit.damage,
          });
          this.send(hit.target.ws, {
            type: 'damage_taken',
            hp: hit.target.hp,
            attackerX: p.x,
            attackerZ: p.z,
            amount: hit.damage,
          });
        }

        if (dummyHitAgg.size > 0) {
          for (const hit of dummyHitAgg.values()) {
            this.send(p.ws, {
              type: 'hit_confirm',
              targetId: hit.dummy.id,
              headshot: hit.headshot,
              killed: hit.killed,
              damage: hit.damage,
              isDummy: true,
            });
          }
          this.broadcast({
            type: 'target_update',
            targets: this.targets.map((t) => ({ ...t })),
            enabled: this.targetsEnabled,
          });
        }

        if (brokenEdits.length > 0) {
          this.broadcast({ type: 'voxel_batch', edits: brokenEdits });
          const collapsed = this.world.findFloatingCollapses(removedCoords, 180);
          if (collapsed.length > 0) {
            this.broadcast({ type: 'voxel_batch', edits: collapsed, collapsed: true });
          }
        }
        return;
      }

      case 'melee': {
        if (!p.alive || this.roundOverWinner) return;
        const dir = normalize(msg.dir);
        const origin: Vec3 = {
          x: p.x,
          y: p.y + (p.crouching ? EYE_HEIGHT_CROUCH : EYE_HEIGHT_STAND),
          z: p.z,
        };
        for (const target of this.players.values()) {
          if (!target.alive || target.id === p.id || target.team === p.team) continue;
          const h = target.crouching ? PLAYER_HEIGHT_CROUCH : PLAYER_HEIGHT_STAND;
          const tHit = rayAABB(
            origin,
            dir,
            target.x - PLAYER_HALF_WIDTH - 0.35,
            target.y,
            target.z - PLAYER_HALF_WIDTH - 0.35,
            target.x + PLAYER_HALF_WIDTH + 0.35,
            target.y + h,
            target.z + PLAYER_HALF_WIDTH + 0.35
          );
          if (tHit !== null && tHit <= 3.4) {
            this.send(p.ws, {
              type: 'hit_confirm',
              targetId: target.id,
              headshot: false,
              killed: true,
              damage: 100,
            });
            this.killPlayer(target, p, 'spade', false);
            break;
          }
        }
        if (this.targetsEnabled) {
          for (const dummy of this.targets) {
            if (!dummy.alive) continue;
            const d = Math.hypot(dummy.x - p.x, dummy.z - p.z);
            if (d <= 3.4) {
              dummy.alive = false;
              dummy.hp = 0;
              dummy.respawnAt = now + 4000;
              this.send(p.ws, {
                type: 'hit_confirm',
                targetId: dummy.id,
                headshot: false,
                killed: true,
                damage: 100,
                isDummy: true,
              });
              this.broadcast({
                type: 'target_update',
                targets: this.targets.map((t) => ({ ...t })),
                enabled: this.targetsEnabled,
              });
              break;
            }
          }
        }
        return;
      }

      case 'grenade_throw': {
        if (!p.alive || this.roundOverWinner) return;
        const fuseMs = Math.max(250, Math.min(3000, msg.fuseLeft * 1000));
        const g: ServerGrenade = {
          id: this.nextGrenadeId++,
          ownerId: p.id,
          team: p.team,
          x: msg.origin.x,
          y: msg.origin.y,
          z: msg.origin.z,
          vx: Math.max(-28, Math.min(28, msg.vel.x)),
          vy: Math.max(-28, Math.min(28, msg.vel.y)),
          vz: Math.max(-28, Math.min(28, msg.vel.z)),
          explodeAt: now + fuseMs,
          lastStepAt: now,
        };
        this.grenades.set(g.id, g);
        this.broadcast({
          type: 'grenade_spawn',
          grenade: {
            id: g.id,
            ownerId: g.ownerId,
            team: g.team,
            x: g.x,
            y: g.y,
            z: g.z,
            vx: g.vx,
            vy: g.vy,
            vz: g.vz,
            explodeAt: g.explodeAt,
          },
        });
        return;
      }

      case 'fall_damage': {
        if (!p.alive) return;
        const dmg = Math.max(0, Math.min(100, Math.round(msg.damage)));
        if (dmg <= 0) return;
        p.hp = Math.max(0, p.hp - dmg);
        this.send(p.ws, {
          type: 'damage_taken',
          hp: p.hp,
          attackerX: p.x,
          attackerZ: p.z,
          amount: dmg,
        });
        if (p.hp <= 0) {
          this.killPlayer(p, null, 'fall', false);
        }
        return;
      }

      case 'suicide': {
        if (!p.alive) return;
        this.killPlayer(p, null, 'suicide', false);
        return;
      }

      case 'chat': {
        const clean = msg.text.trim().slice(0, 140);
        if (!clean) return;
        const chatMsg: ChatMessage = {
          id: this.nextChatId++,
          senderName: p.name,
          senderTeam: p.team,
          teamOnly: msg.teamOnly,
          text: clean,
          timestamp: now,
        };
        if (msg.teamOnly) {
          for (const target of this.players.values()) {
            if (target.team === p.team) {
              this.send(target.ws, { type: 'chat', message: chatMsg });
            }
          }
        } else {
          this.broadcast({ type: 'chat', message: chatMsg });
        }
        return;
      }

      case 'toggle_targets': {
        this.targetsEnabled = Boolean(msg.enabled);
        this.broadcast({
          type: 'target_update',
          targets: this.targets.map((t) => ({ ...t })),
          enabled: this.targetsEnabled,
        });
        return;
      }

      case 'toggle_bots': {
        this.botsEnabled = Boolean(msg.enabled);
        this.populateBots();
        this.broadcastSystem(this.botsEnabled ? 'AI bots enabled' : 'AI bots disabled');
        return;
      }

      case 'reset_map': {
        this.resetRound();
        this.broadcastSystem(`${p.name} reset the map`);
        return;
      }

      case 'call_streak': {
        // Strictly human players only — AI bots may never call killstreaks!
        if (p.isBot || !p.alive || this.roundOverWinner) return;
        const streak = msg.streak;
        const unlocked = p.unlockedStreaks ?? [];
        const used = p.usedStreaks ?? [];
        if (!unlocked.includes(streak) || used.includes(streak)) return;

        used.push(streak);
        p.usedStreaks = used;
        this.sendStreakUpdate(p);

        if (streak === 'uav') {
          const ac: ServerAircraft = {
            id: this.nextAircraftId++,
            kind: 'uav',
            ownerId: p.id,
            team: p.team,
            x: MAP_X / 2 + 66,
            y: 38,
            z: MAP_Z / 2,
            yaw: 0,
            hp: UAV_MAX_HP,
            maxHp: UAV_MAX_HP,
            angle: 0,
            angularSpeed: 0.34,
            centerX: MAP_X / 2,
            centerZ: MAP_Z / 2,
            radius: 66,
            expiresAt: now + UAV_DURATION_MS,
          };
          this.aircraft.set(ac.id, ac);
          this.aircraftDirty = true;
          this.broadcastSystem(`${p.name} deployed a UAV!`);
        } else if (streak === 'airstrike') {
          const tx = Math.max(12, Math.min(MAP_X - 12, Number(msg.targetX) || MAP_X / 2));
          const tz = Math.max(12, Math.min(MAP_Z - 12, Number(msg.targetZ) || MAP_Z / 2));
          const flightAngle = p.team === 'blue' ? 0 : Math.PI;
          const runDist = 148;
          const speed = 52;
          const startX = tx - Math.cos(flightAngle) * runDist;
          const startZ = tz - Math.sin(flightAngle) * runDist;
          const endX = tx + Math.cos(flightAngle) * runDist;
          const endZ = tz + Math.sin(flightAngle) * runDist;
          const ac: ServerAircraft = {
            id: this.nextAircraftId++,
            kind: 'airstrike',
            ownerId: p.id,
            team: p.team,
            x: startX,
            y: 34,
            z: startZ,
            yaw: Math.atan2(-(endX - startX), -(endZ - startZ)),
            hp: 9999,
            maxHp: 9999,
            targetX: tx,
            targetZ: tz,
            radius: AIRSTRIKE_RADIUS,
            dropped: false,
            angle: 0,
            angularSpeed: 0,
            centerX: tx,
            centerZ: tz,
            vx: Math.cos(flightAngle) * speed,
            vz: Math.sin(flightAngle) * speed,
            startX,
            startZ,
            endX,
            endZ,
            bombsDropped: 0,
            nextBombAt: 0,
            expiresAt: now + 7500,
          };
          this.aircraft.set(ac.id, ac);
          this.aircraftDirty = true;
          this.broadcastSystem(`${p.name} called in an AIRSTRIKE!`);
        } else if (streak === 'heli') {
          const ac: ServerAircraft = {
            id: this.nextAircraftId++,
            kind: 'heli',
            ownerId: p.id,
            team: p.team,
            x: MAP_X / 2 + 52,
            y: 30,
            z: MAP_Z / 2,
            yaw: 0,
            hp: HELI_MAX_HP,
            maxHp: HELI_MAX_HP,
            angle: Math.random() * Math.PI * 2,
            angularSpeed: 0.42,
            centerX: MAP_X / 2,
            centerZ: MAP_Z / 2,
            radius: 52,
            nextShotAt: now + 1000,
            expiresAt: now + HELI_DURATION_MS,
          };
          this.aircraft.set(ac.id, ac);
          this.aircraftDirty = true;
          this.broadcastSystem(`${p.name} called in an ATTACK HELICOPTER!`);
        } else if (streak === 'nuke') {
          if (this.activeNuke) return;
          const impactAt = now + NUKE_COUNTDOWN_MS;
          const targetX = MAP_X / 2;
          const targetZ = MAP_Z / 2;
          this.activeNuke = {
            callerId: p.id,
            callerName: p.name,
            team: p.team,
            impactAt,
            targetX,
            targetZ,
            detonated: false,
          };
          this.broadcast({
            type: 'nuke_incoming',
            callerName: p.name,
            team: p.team,
            impactAt,
            targetX,
            targetZ,
          });
          this.broadcastSystem(`TACTICAL NUKE INCOMING — launched by ${p.name}!`);
        }
        return;
      }
    }
  }

  awardCash(p: ServerPlayer, delta: number, reason?: string): void {
    p.cash += delta;
    this.playerDirty = true;
    if (p.ws) {
      this.send(p.ws, {
        type: 'cash_update',
        cash: p.cash,
        ownedWeapons: [...p.ownedWeapons],
        equippedWeapon: p.weapon,
        delta,
        reason,
      });
    }
  }

  resetRound(): void {
    this.rebuildMap();
    for (const p of this.players.values()) {
      p.carryingIntel = false;
      p.kills = 0;
      p.deaths = 0;
      p.score = 0;
      p.cash = STARTING_CASH;
      if (!p.isBot) {
        p.ownedWeapons = ['pistol'];
        p.weapon = 'pistol';
        p.streakCount = 0;
        p.unlockedStreaks = [];
        p.usedStreaks = [];
        p.multiKillCount = 0;
        p.lastKillAt = 0;
        this.sendStreakUpdate(p);
      }
      if (p.deployed) {
        this.spawnPlayer(p);
      }
      this.send(p.ws, { type: 'map_reset', payload: this.createSnapshotPayload(p.id) });
    }
  }

  explodeGrenade(g: ServerGrenade): void {
    const edits: VoxelEdit[] = [];
    const removed: Vec3[] = [];
    const r = GRENADE_BLAST_RADIUS;
    const cx = Math.floor(g.x);
    const cy = Math.floor(g.y);
    const cz = Math.floor(g.z);

    for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) {
      for (let dz = -Math.ceil(r); dz <= Math.ceil(r); dz++) {
        for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) {
          const dist = Math.hypot(dx, dy, dz);
          if (dist > r) continue;
          const vx = cx + dx;
          const vy = cy + dy;
          const vz = cz + dz;
          if (vy <= 0 || !this.world.inBounds(vx, vy, vz)) continue;
          if (this.world.set(vx, vy, vz, 0)) {
            edits.push({ x: vx, y: vy, z: vz, color: 0 });
            removed.push({ x: vx, y: vy, z: vz });
          }
        }
      }
    }

    const collapsed = removed.length > 0 ? this.world.findFloatingCollapses(removed, 260) : [];
    const allEdits = collapsed.length > 0 ? edits.concat(collapsed) : edits;
    if (allEdits.length > 0) this.navDirty = true;

    this.broadcast({
      type: 'grenade_explode',
      id: g.id,
      x: g.x,
      y: g.y,
      z: g.z,
      edits: allEdits,
    });

    const owner = this.players.get(g.ownerId) ?? null;
    const splashRadius = 7.2;

    for (const p of this.players.values()) {
      if (!p.alive) continue;
      // No team damage except self-damage
      if (owner && p.team === owner.team && p.id !== owner.id) continue;
      const dist = Math.hypot(p.x - g.x, p.y + 1.1 - g.y, p.z - g.z);
      if (dist <= splashRadius) {
        const falloff = 1 - dist / splashRadius;
        const dmg = Math.round(falloff * 140);
        if (dmg <= 0) continue;
        p.hp = Math.max(0, p.hp - dmg);
        this.send(p.ws, {
          type: 'damage_taken',
          hp: p.hp,
          attackerX: g.x,
          attackerZ: g.z,
          amount: dmg,
        });
        if (owner && owner.id !== p.id) {
          this.send(owner.ws, {
            type: 'hit_confirm',
            targetId: p.id,
            headshot: false,
            killed: p.hp <= 0,
            damage: dmg,
          });
        }
        if (p.hp <= 0) {
          this.killPlayer(p, owner, 'grenade', false);
        }
      }
    }

    if (this.targetsEnabled) {
      let changed = false;
      for (const dummy of this.targets) {
        if (!dummy.alive) continue;
        const dist = Math.hypot(dummy.x - g.x, dummy.y + 1.1 - g.y, dummy.z - g.z);
        if (dist <= splashRadius) {
          dummy.alive = false;
          dummy.hp = 0;
          dummy.respawnAt = Date.now() + 4000;
          changed = true;
        }
      }
      if (changed) {
        this.broadcast({
          type: 'target_update',
          targets: this.targets.map((t) => ({ ...t })),
          enabled: this.targetsEnabled,
        });
      }
    }
  }

  private botCollides(x: number, y: number, z: number): boolean {
    const hw = PLAYER_HALF_WIDTH;
    const minX = Math.floor(x - hw);
    const maxX = Math.floor(x + hw);
    const minY = Math.floor(y + 0.05);
    const maxY = Math.floor(y + PLAYER_HEIGHT_STAND - 0.1);
    const minZ = Math.floor(z - hw);
    const maxZ = Math.floor(z + hw);
    for (let yy = minY; yy <= maxY; yy++) {
      for (let zz = minZ; zz <= maxZ; zz++) {
        for (let xx = minX; xx <= maxX; xx++) {
          if (this.world.isSolid(xx, yy, zz)) return true;
        }
      }
    }
    return false;
  }

  private findSeedStandingY(ix: number, iz: number, minY = 2, maxY = 18): number {
    for (let cy = minY; cy <= maxY; cy++) {
      if (
        this.world.isSolid(ix, cy - 1, iz) &&
        !this.world.isSolid(ix, cy, iz) &&
        !this.world.isSolid(ix, cy + 1, iz)
      ) {
        return cy;
      }
    }
    return 0;
  }

  private findStepStandingY(ix: number, iz: number, curY: number): number {
    const offsets = [0, 1, -1, -2];
    for (let i = 0; i < offsets.length; i++) {
      const cy = curY + offsets[i];
      if (cy < 1 || cy > MAP_Y - 3) continue;
      if (
        this.world.isSolid(ix, cy - 1, iz) &&
        !this.world.isSolid(ix, cy, iz) &&
        !this.world.isSolid(ix, cy + 1, iz)
      ) {
        return cy;
      }
    }
    return 0;
  }

  private rebuildNavGrid(): void {
    this.navWalkY.fill(0);
    this.navClearance.fill(0);
    this.navDirty = false;
    this.lastNavRebuildAt = Date.now();

    const queue = new Int32Array(MAP_X * MAP_Z);
    let head = 0;
    let tail = 0;

    const enqueueSeed = (wx: number, wz: number, prefMinY = 2, prefMaxY = 18) => {
      const ix = Math.max(1, Math.min(MAP_X - 2, Math.floor(wx)));
      const iz = Math.max(1, Math.min(MAP_Z - 2, Math.floor(wz)));
      const idx = iz * MAP_X + ix;
      if (this.navWalkY[idx] !== 0) return;
      const sy = this.findSeedStandingY(ix, iz, prefMinY, prefMaxY);
      if (sy > 0) {
        this.navWalkY[idx] = sy;
        queue[tail++] = idx;
      }
    };

    const midX = MAP_X / 2;
    const midZ = MAP_Z / 2;
    for (const sp of this.blueSpawns) enqueueSeed(sp.x, sp.z, 5, 12);
    for (const sp of this.greenSpawns) enqueueSeed(sp.x, sp.z, 5, 12);
    for (const i of this.intel) enqueueSeed(i.homeX, i.homeZ, 5, 12);
    for (const t of this.tents) enqueueSeed(t.x, t.z, 3, 12);

    if (this.meta.id === 'babel') {
      enqueueSeed(midX, 36, 6, 9);
      enqueueSeed(midX, 62, 6, 9);
      enqueueSeed(midX, MAP_Z - 62, 6, 9);
      enqueueSeed(midX, MAP_Z - 36, 6, 9);
      enqueueSeed(midX - 4, midZ - 8, 6, 10);
      enqueueSeed(midX - 4, midZ + 8, 6, 10);
    } else if (this.meta.id === 'hallway') {
      enqueueSeed(midX, midZ, 5, 9);
      enqueueSeed(midX, midZ - 11, 5, 9);
      enqueueSeed(midX, midZ + 11, 5, 9);
      enqueueSeed(62, midZ - 30, 8, 16);
      enqueueSeed(MAP_X - 62, midZ + 30, 8, 16);
    } else {
      enqueueSeed(midX, midZ, 4, 9);
      enqueueSeed(midX, 30.5, 6, 11);
      enqueueSeed(midX, MAP_Z - 29.5, 6, 11);
      enqueueSeed(64, midZ - 34, 5, 12);
      enqueueSeed(MAP_X - 64, midZ + 34, 5, 12);
    }

    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    while (head < tail) {
      const idx = queue[head++];
      const curY = this.navWalkY[idx];
      const cx = idx % MAP_X;
      const cz = (idx / MAP_X) | 0;

      for (let d = 0; d < 4; d++) {
        const nx = cx + dirs[d][0];
        const nz = cz + dirs[d][1];
        if (nx < 1 || nx >= MAP_X - 1 || nz < 1 || nz >= MAP_Z - 1) continue;
        const nIdx = nz * MAP_X + nx;
        if (this.navWalkY[nIdx] !== 0) continue;
        const ny = this.findStepStandingY(nx, nz, curY);
        if (ny > 0) {
          this.navWalkY[nIdx] = ny;
          queue[tail++] = nIdx;
        }
      }
    }

    // Compute per-cell shoulder clearance so A* paths keep away from doorway frames & walls
    for (let z = 2; z < MAP_Z - 2; z++) {
      const row = z * MAP_X;
      for (let x = 2; x < MAP_X - 2; x++) {
        const idx = row + x;
        const cy = this.navWalkY[idx];
        if (cy === 0) continue;
        const n1 = this.navWalkY[idx + 1];
        const n2 = this.navWalkY[idx - 1];
        const n3 = this.navWalkY[idx + MAP_X];
        const n4 = this.navWalkY[idx - MAP_X];
        if (
          n1 > 0 && Math.abs(n1 - cy) <= 1 &&
          n2 > 0 && Math.abs(n2 - cy) <= 1 &&
          n3 > 0 && Math.abs(n3 - cy) <= 1 &&
          n4 > 0 && Math.abs(n4 - cy) <= 1
        ) {
          const d1 = this.navWalkY[idx + 1 + MAP_X];
          const d2 = this.navWalkY[idx - 1 + MAP_X];
          const d3 = this.navWalkY[idx + 1 - MAP_X];
          const d4 = this.navWalkY[idx - 1 - MAP_X];
          if (
            d1 > 0 && Math.abs(d1 - cy) <= 1 &&
            d2 > 0 && Math.abs(d2 - cy) <= 1 &&
            d3 > 0 && Math.abs(d3 - cy) <= 1 &&
            d4 > 0 && Math.abs(d4 - cy) <= 1
          ) {
            this.navClearance[idx] = 2;
          } else {
            this.navClearance[idx] = 1;
          }
        }
      }
    }
  }

  private findClosestNavCell(wx: number, wz: number, maxR = 6): number {
    const cx = Math.max(1, Math.min(MAP_X - 2, Math.floor(wx)));
    const cz = Math.max(1, Math.min(MAP_Z - 2, Math.floor(wz)));
    const centerIdx = cz * MAP_X + cx;
    if (this.navWalkY[centerIdx] > 0) return centerIdx;
    for (let r = 1; r <= maxR; r++) {
      let best = -1;
      let bestD = Infinity;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const nx = cx + dx;
          const nz = cz + dz;
          if (nx < 1 || nx >= MAP_X - 1 || nz < 1 || nz >= MAP_Z - 1) continue;
          const idx = nz * MAP_X + nx;
          if (this.navWalkY[idx] > 0) {
            const d = dx * dx + dz * dz;
            if (d < bestD) {
              bestD = d;
              best = idx;
            }
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  private computeBotPath(
    startX: number,
    startZ: number,
    goalX: number,
    goalZ: number,
    laneSeed = 1
  ): Array<{ x: number; z: number }> {
    const startIdx = this.findClosestNavCell(startX, startZ, 6);
    const goalIdx = this.findClosestNavCell(goalX, goalZ, 8);
    if (startIdx < 0 || goalIdx < 0) return [];
    if (startIdx === goalIdx) return [{ x: (goalIdx % MAP_X) + 0.5, z: ((goalIdx / MAP_X) | 0) + 0.5 }];

    const gx = goalIdx % MAP_X;
    const gz = (goalIdx / MAP_X) | 0;

    this.astarStamp++;
    if (this.astarStamp >= 0x3ffffff0) {
      this.astarClosed.fill(0);
      this.astarStamp = 1;
    }
    const openStamp = this.astarStamp * 2;
    const closedStamp = openStamp + 1;
    const seen = this.astarClosed;
    const gScore = this.astarG;
    const parent = this.astarParent;
    const heapNode = this.astarHeapNode;
    const heapF = this.astarHeapF;
    let heapLen = 0;

    const pushHeap = (node: number, f: number) => {
      let i = heapLen++;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heapF[p] <= f) break;
        heapNode[i] = heapNode[p];
        heapF[i] = heapF[p];
        i = p;
      }
      heapNode[i] = node;
      heapF[i] = f;
    };

    const popHeap = (): number => {
      const top = heapNode[0];
      const lastIdx = --heapLen;
      if (lastIdx > 0) {
        const n = heapNode[lastIdx];
        const f = heapF[lastIdx];
        let i = 0;
        while (true) {
          const left = (i << 1) + 1;
          if (left >= lastIdx) break;
          const right = left + 1;
          let smallest = left;
          if (right < lastIdx && heapF[right] < heapF[left]) smallest = right;
          if (f <= heapF[smallest]) break;
          heapNode[i] = heapNode[smallest];
          heapF[i] = heapF[smallest];
          i = smallest;
        }
        heapNode[i] = n;
        heapF[i] = f;
      }
      return top;
    };

    seen[startIdx] = openStamp;
    gScore[startIdx] = 0;
    parent[startIdx] = -1;
    const hStart = Math.hypot(gx - (startIdx % MAP_X), gz - ((startIdx / MAP_X) | 0));
    pushHeap(startIdx, hStart);

    let bestPartialIdx = startIdx;
    let bestPartialH = hStart;
    let foundIdx = -1;
    let iter = 0;
    const maxIter = 9000;

    const dxs = [1, -1, 0, 0, 1, -1, 1, -1];
    const dzs = [0, 0, 1, -1, 1, 1, -1, -1];

    while (heapLen > 0 && iter < maxIter) {
      const cur = popHeap();
      if (seen[cur] === closedStamp) continue;
      seen[cur] = closedStamp;
      iter++;

      if (cur === goalIdx) {
        foundIdx = cur;
        break;
      }
      const cx = cur % MAP_X;
      const cz = (cur / MAP_X) | 0;
      const curY = this.navWalkY[cur];
      const curG = gScore[cur];

      const hCur = Math.hypot(gx - cx, gz - cz);
      if (hCur < bestPartialH) {
        bestPartialH = hCur;
        bestPartialIdx = cur;
      }

      for (let d = 0; d < 8; d++) {
        const dx = dxs[d];
        const dz = dzs[d];
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 1 || nx >= MAP_X - 1 || nz < 1 || nz >= MAP_Z - 1) continue;
        const nIdx = nz * MAP_X + nx;
        if (seen[nIdx] === closedStamp) continue;
        const ny = this.navWalkY[nIdx];
        if (ny === 0) continue;
        const dy = ny - curY;
        if (dy > 1 || dy < -2) continue;

        // Corner guard: diagonals require both adjacent cardinal tiles to be cleanly walkable
        const isDiag = d >= 4;
        if (isDiag) {
          const cy1 = this.navWalkY[cz * MAP_X + nx];
          const cy2 = this.navWalkY[nz * MAP_X + cx];
          if (cy1 === 0 || cy2 === 0 || Math.abs(cy1 - curY) > 1 || Math.abs(cy2 - curY) > 1) {
            continue;
          }
        }

        const clr = this.navClearance[nIdx];
        const wallPenalty = clr === 0 ? 1.85 : clr === 1 ? 0.35 : 0;
        const waterPenalty = ny <= WATER_Y + 1 ? 6.5 : 0;
        const hillPenalty = dy > 0 ? 0.18 : 0;
        const laneNoise = ((Math.imul(laneSeed, 2654435761) ^ nIdx) & 7) * 0.04;
        const stepCost = (isDiag ? 1.414 : 1.0) + wallPenalty + waterPenalty + hillPenalty + laneNoise;
        const ng = curG + stepCost;

        if (seen[nIdx] !== openStamp || ng < gScore[nIdx]) {
          seen[nIdx] = openStamp;
          gScore[nIdx] = ng;
          parent[nIdx] = cur;
          const dxH = Math.abs(gx - nx);
          const dzH = Math.abs(gz - nz);
          const octile = Math.max(dxH, dzH) + 0.414 * Math.min(dxH, dzH);
          pushHeap(nIdx, ng + octile * 1.15);
        }
      }
    }

    const endNode = foundIdx >= 0 ? foundIdx : bestPartialIdx;
    const raw: Array<{ x: number; z: number }> = [];
    let trace = endNode;
    let guard = 0;
    while (trace >= 0 && guard < 1200) {
      guard++;
      raw.push({ x: (trace % MAP_X) + 0.5, z: ((trace / MAP_X) | 0) + 0.5 });
      if (trace === startIdx) break;
      trace = parent[trace];
    }
    raw.reverse();
    if (raw.length <= 2) return raw;

    // Smooth path into clean ~3-block spaced nodes while keeping corners sharp
    const out: Array<{ x: number; z: number }> = [];
    let lastKept = raw[0];
    let prevDx = 0;
    let prevDz = 0;
    for (let i = 1; i < raw.length - 1; i++) {
      const cur = raw[i];
      const next = raw[i + 1];
      const dx = next.x - cur.x;
      const dz = next.z - cur.z;
      const turn = Math.abs(dx - prevDx) > 0.25 || Math.abs(dz - prevDz) > 0.25;
      const dist = Math.hypot(cur.x - lastKept.x, cur.z - lastKept.z);
      if (dist >= 3.2 || (turn && dist >= 1.6)) {
        out.push(cur);
        lastKept = cur;
        prevDx = dx;
        prevDz = dz;
      }
    }
    out.push(raw[raw.length - 1]);
    return out;
  }

  private isWalkableColumn(wx: number, wz: number): boolean {
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    if (ix < 1 || ix >= MAP_X - 1 || iz < 1 || iz >= MAP_Z - 1) return false;
    const ny = this.navWalkY[iz * MAP_X + ix];
    return ny > WATER_Y + 1;
  }

  private turnTowards(current: number, target: number, maxDelta: number): number {
    let diff = target - current;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    if (Math.abs(diff) <= maxDelta) return target;
    return current + Math.sign(diff) * maxDelta;
  }

  private stepBotAI(bot: ServerPlayer, now: number, dt: number): void {
    const spec = WEAPONS[bot.weapon];
    const enemyTeam: TeamId = bot.team === 'blue' ? 'green' : 'blue';
    const eyeOrigin: Vec3 = { x: bot.x, y: bot.y + (bot.crouching ? EYE_HEIGHT_CROUCH : EYE_HEIGHT_STAND), z: bot.z };
    const midX = MAP_X / 2;
    const midZ = MAP_Z / 2;

    // 1. Immediate self-embedded recovery if trapped inside newly placed/collapsed blocks
    if (this.botCollides(bot.x, bot.y, bot.z)) {
      if (!this.botCollides(bot.x, bot.y + 1.05, bot.z)) {
        bot.y += 1.05;
      } else {
        const safe = this.findNearestOpenSpot(bot.x, bot.y, bot.z, 6);
        bot.x = safe.x;
        bot.y = safe.y;
        bot.z = safe.z;
      }
      bot.botVy = 0;
      bot.botOnGround = true;
      bot.botPath = undefined;
    }

    // 2. Strategic objective selection (flag run, recovery, flank push, or TC sector capture)
    let goalX = midX;
    let goalZ = midZ;

    if (this.meta.mode === 'CTF') {
      const ownTent = this.tents.find((t) => t.team === bot.team);
      const enemyIntel = this.intel.find((i) => i.team === enemyTeam);
      const ownIntel = this.intel.find((i) => i.team === bot.team);

      if (bot.carryingIntel && ownTent) {
        goalX = ownTent.x;
        goalZ = ownTent.z;
      } else if (ownIntel && ownIntel.droppedAt !== null && Math.hypot(ownIntel.x - bot.x, ownIntel.z - bot.z) < 62) {
        goalX = ownIntel.x;
        goalZ = ownIntel.z;
      } else if (ownIntel && ownIntel.carrierId && bot.botRole === 'defender') {
        const carrier = this.players.get(ownIntel.carrierId);
        if (carrier && carrier.alive) {
          goalX = carrier.x;
          goalZ = carrier.z;
        }
      } else {
        // Check intermediate flank landmark if attacker is still outside enemy fort
        if (!bot.botWaypoints || bot.botWaypoints.length === 0) {
          bot.botWaypoints = this.buildBotWaypoints(bot.team);
          bot.botWaypointIdx = 0;
        }
        const rawEnemyDist = enemyIntel ? Math.hypot(enemyIntel.x - bot.x, enemyIntel.z - bot.z) : 999;
        if (enemyIntel && (rawEnemyDist < 36 || bot.botWaypointIdx! >= bot.botWaypoints.length)) {
          goalX = enemyIntel.x;
          goalZ = enemyIntel.z;
        } else if (bot.botWaypoints.length > 0) {
          let idx = Math.max(0, Math.min(bot.botWaypoints.length - 1, bot.botWaypointIdx ?? 0));
          const wp = bot.botWaypoints[idx];
          if (Math.hypot(wp.x - bot.x, wp.z - bot.z) < 10) {
            idx++;
            bot.botWaypointIdx = idx;
          }
          if (idx < bot.botWaypoints.length) {
            goalX = bot.botWaypoints[idx].x;
            goalZ = bot.botWaypoints[idx].z;
          } else if (enemyIntel) {
            goalX = enemyIntel.x;
            goalZ = enemyIntel.z;
          }
        }
      }
    } else {
      // Arena Pit (TC): pick best neutral/enemy sector biased gently by personal lane
      const candidates = this.tents.filter((t) => t.team !== bot.team);
      const list = candidates.length > 0 ? candidates : this.tents;
      if (list.length > 0) {
        let pick = list[0];
        let bestScore = Infinity;
        for (const t of list) {
          const laneBias = bot.botFlankZ !== undefined ? Math.abs(t.z - bot.botFlankZ) * 0.45 : 0;
          const d = Math.hypot(t.x - bot.x, t.z - bot.z) + laneBias;
          if (d < bestScore) {
            bestScore = d;
            pick = t;
          }
        }
        goalX = pick.x;
        goalZ = pick.z;
      }
    }

    const rawGoalDist = Math.hypot(goalX - bot.x, goalZ - bot.z);

    // 3. Cached Terrain-Aware A* Pathing
    const goalKey = `${Math.round(goalX / 4)},${Math.round(goalZ / 4)}`;
    const pathAge = now - (bot.botPathAt ?? 0);
    const needsPath = !bot.botPath || bot.botPath.length === 0;
    const goalChanged = bot.botPathGoalKey !== goalKey;
    const stale = pathAge > 2100 + ((bot.botLaneSeed ?? 7) % 700);
    if (rawGoalDist > 4 && (needsPath || ((goalChanged || stale) && this.astarPathsThisTick < 5))) {
      this.astarPathsThisTick++;
      bot.botPath = this.computeBotPath(bot.x, bot.z, goalX, goalZ, bot.botLaneSeed ?? 1);
      bot.botPathIdx = 0;
      bot.botPathAt = now;
      bot.botPathGoalKey = goalKey;
    }

    let steerX = goalX;
    let steerZ = goalZ;
    if (rawGoalDist > 3.5 && bot.botPath && bot.botPath.length > 0) {
      let pIdx = Math.max(0, Math.min(bot.botPath.length - 1, bot.botPathIdx ?? 0));
      while (pIdx < bot.botPath.length - 1) {
        const pt = bot.botPath[pIdx];
        if (Math.hypot(pt.x - bot.x, pt.z - bot.z) <= 2.3) {
          pIdx++;
        } else {
          break;
        }
      }
      bot.botPathIdx = pIdx;
      steerX = bot.botPath[pIdx].x;
      steerZ = bot.botPath[pIdx].z;
    }

    // 4. Target Scanning (human-like weapon range awareness & line of sight)
    let targetEnemy: ServerPlayer | null = null;
    let bestEnemyDist =
      bot.weapon === 'sniper'
        ? 50
        : bot.weapon === 'rifle'
          ? 40
          : bot.weapon === 'smg'
            ? 30
            : bot.weapon === 'pistol'
              ? 24
              : 17;

    for (const other of this.players.values()) {
      if (!other.alive || other.team === bot.team || other.spawnProtectedUntil > now) continue;
      const d = Math.hypot(other.x - bot.x, other.y - bot.y, other.z - bot.z);
      if (d > bestEnemyDist) continue;
      const aimPoint: Vec3 = { x: other.x, y: other.y + (other.crouching ? 1.0 : 1.45), z: other.z };
      const dir = normalize({
        x: aimPoint.x - eyeOrigin.x,
        y: aimPoint.y - eyeOrigin.y,
        z: aimPoint.z - eyeOrigin.z,
      });
      const vHit = this.world.raycast(eyeOrigin, dir, d - 0.5);
      if (!vHit.hit) {
        bestEnemyDist = d;
        targetEnemy = other;
      }
    }

    if (bot.botReloadUntil && bot.botReloadUntil > 0 && now >= bot.botReloadUntil) {
      bot.botMag = spec.magSize;
      bot.botReloadUntil = 0;
    }

    if (!bot.botNextStrafeAt || now >= bot.botNextStrafeAt) {
      bot.botStrafeDir = Math.random() > 0.5 ? 1 : -1;
      bot.botNextStrafeAt = now + 900 + Math.random() * 1400;
      // Occasional human-like crouch at mid/long range duel
      bot.crouching = Boolean(targetEnemy && bestEnemyDist > 16 && !bot.carryingIntel && Math.random() < 0.32);
    }
    if (!targetEnemy) {
      bot.crouching = false;
    }

    // 5. Movement Vector Blending + Smooth Aiming + Combat Actions
    const toSteerX = steerX - bot.x;
    const toSteerZ = steerZ - bot.z;
    const distSteer = Math.hypot(toSteerX, toSteerZ);
    let moveDirX = distSteer > 0.6 ? toSteerX / distSteer : 0;
    let moveDirZ = distSteer > 0.6 ? toSteerZ / distSteer : 0;

    if (targetEnemy) {
      const dx = targetEnemy.x - bot.x;
      const dy = targetEnemy.y + (targetEnemy.crouching ? 1.0 : 1.4) - eyeOrigin.y;
      const dz = targetEnemy.z - bot.z;
      const desiredYaw = Math.atan2(-dx, -dz);
      const desiredPitch = Math.max(-1.2, Math.min(1.2, Math.atan2(dy, Math.hypot(dx, dz))));
      bot.yaw = this.turnTowards(bot.yaw, desiredYaw, 8.5 * dt);
      bot.pitch = bot.pitch + (desiredPitch - bot.pitch) * Math.min(1, 10 * dt);
      bot.tool = 'weapon';
      bot.aiming = bestEnemyDist > 14 && !bot.carryingIntel;

      // Safe firefight strafing: only strafe if candidate direction is walkable dry ground (never off bridges!)
      let strafeSign = bot.botStrafeDir ?? 1;
      let rightX = Math.cos(desiredYaw) * strafeSign;
      let rightZ = -Math.sin(desiredYaw) * strafeSign;
      if (!this.isWalkableColumn(bot.x + rightX * 1.25, bot.z + rightZ * 1.25)) {
        strafeSign = -strafeSign;
        bot.botStrafeDir = strafeSign;
        rightX = -rightX;
        rightZ = -rightZ;
      }

      if (bot.carryingIntel) {
        // Flag carrier sprints home while weaving slightly
        moveDirX = moveDirX * 0.85 + rightX * 0.3;
        moveDirZ = moveDirZ * 0.85 + rightZ * 0.3;
      } else if (bestEnemyDist < 10 && bot.weapon !== 'shotgun') {
        const backOk = this.isWalkableColumn(bot.x - (dx / bestEnemyDist) * 1.2, bot.z - (dz / bestEnemyDist) * 1.2);
        moveDirX = (backOk ? (-dx / bestEnemyDist) * 0.4 : 0) + rightX * 0.78;
        moveDirZ = (backOk ? (-dz / bestEnemyDist) * 0.4 : 0) + rightZ * 0.78;
      } else {
        moveDirX = moveDirX * 0.55 + rightX * 0.72;
        moveDirZ = moveDirZ * 0.55 + rightZ * 0.72;
      }

      // Throw grenade occasionally if enemy is behind cover / mid range
      if (
        bestEnemyDist > 11 &&
        bestEnemyDist < 26 &&
        now >= (bot.botNextGrenadeAt ?? 0) &&
        Math.random() < 0.012
      ) {
        bot.botNextGrenadeAt = now + 17000 + Math.random() * 9000;
        const gSpeed = Math.min(18, bestEnemyDist * 0.72);
        const gDir = normalize({ x: dx, y: 0, z: dz });
        const g: ServerGrenade = {
          id: this.nextGrenadeId++,
          ownerId: bot.id,
          team: bot.team,
          x: eyeOrigin.x + gDir.x * 0.6,
          y: eyeOrigin.y - 0.1,
          z: eyeOrigin.z + gDir.z * 0.6,
          vx: gDir.x * gSpeed,
          vy: 7.5 + bestEnemyDist * 0.12,
          vz: gDir.z * gSpeed,
          explodeAt: now + 2200,
          lastStepAt: now,
        };
        this.grenades.set(g.id, g);
        this.broadcast({
          type: 'grenade_spawn',
          grenade: {
            id: g.id,
            ownerId: g.ownerId,
            team: g.team,
            x: g.x,
            y: g.y,
            z: g.z,
            vx: g.vx,
            vy: g.vy,
            vz: g.vz,
            explodeAt: g.explodeAt,
          },
        });
      }

      // Fire weapon with natural pacing & spread
      const reloading = (bot.botReloadUntil ?? 0) > now;
      if (!reloading && now - bot.lastShotAt >= spec.fireDelay * 1950) {
        if ((bot.botMag ?? 1) <= 0) {
          bot.botReloadUntil = now + spec.reloadTime * 1000;
        } else {
          bot.botMag = (bot.botMag ?? 1) - 1;
          bot.lastShotAt = now;
          const aimSpread =
            bot.weapon === 'sniper'
              ? 0.08
              : bot.weapon === 'rifle'
                ? 0.095
                : bot.weapon === 'pistol'
                  ? 0.11
                  : bot.weapon === 'smg'
                    ? 0.125
                    : 0.145;
          const baseDir = normalize({ x: dx, y: dy, z: dz });
          const botHitHalfWidth = PLAYER_HALF_WIDTH + 0.14;

          for (let pi = 0; pi < spec.pellets; pi++) {
            const shotDir = normalize({
              x: baseDir.x + (Math.random() - 0.5) * 2 * aimSpread,
              y: baseDir.y + (Math.random() - 0.5) * 2 * aimSpread,
              z: baseDir.z + (Math.random() - 0.5) * 2 * aimSpread,
            });
            const vHit = this.world.raycast(eyeOrigin, shotDir, spec.maxRange);
            let bestDist = vHit.hit ? vHit.distance : spec.maxRange;
            let hitTarget: ServerPlayer | null = null;
            let hitZone: HitZone = 'torso';

            for (const cand of this.players.values()) {
              if (!cand.alive || cand.team === bot.team || cand.spawnProtectedUntil > now) continue;
              const h = cand.crouching ? PLAYER_HEIGHT_CROUCH : PLAYER_HEIGHT_STAND;
              const tHit = rayAABB(
                eyeOrigin,
                shotDir,
                cand.x - botHitHalfWidth,
                cand.y,
                cand.z - botHitHalfWidth,
                cand.x + botHitHalfWidth,
                cand.y + h,
                cand.z + botHitHalfWidth
              );
              if (tHit !== null && tHit < bestDist) {
                bestDist = tHit;
                hitTarget = cand;
                const hy = eyeOrigin.y + shotDir.y * tHit - cand.y;
                hitZone = hy >= h * 0.72 ? 'head' : hy >= h * 0.36 ? 'torso' : 'limbs';
              }
            }

            const endPos: Vec3 = {
              x: eyeOrigin.x + shotDir.x * bestDist,
              y: eyeOrigin.y + shotDir.y * bestDist,
              z: eyeOrigin.z + shotDir.z * bestDist,
            };
            if (pi === 0 || pi % 2 === 0) {
              this.broadcast({
                type: 'tracer',
                from: eyeOrigin,
                to: endPos,
                team: bot.team,
                weapon: bot.weapon,
                ownerId: bot.id,
              });
            }

            if (hitTarget) {
              const dmg =
                hitZone === 'head'
                  ? Math.round(spec.damageHead * 0.48)
                  : hitZone === 'torso'
                    ? Math.round(spec.damageTorso * 0.62)
                    : Math.round(spec.damageLimbs * 0.68);
              hitTarget.hp = Math.max(0, hitTarget.hp - dmg);
              this.send(hitTarget.ws, {
                type: 'damage_taken',
                hp: hitTarget.hp,
                attackerX: bot.x,
                attackerZ: bot.z,
                amount: dmg,
              });
              if (hitTarget.hp <= 0) {
                this.killPlayer(hitTarget, bot, bot.weapon, hitZone === 'head');
              }
            }
          }
          if ((bot.botMag ?? 0) <= 0) {
            bot.botReloadUntil = now + spec.reloadTime * 1000;
          }
        }
      }
    } else if (distSteer > 0.6) {
      const targetYaw = Math.atan2(-moveDirX, -moveDirZ);
      bot.yaw = this.turnTowards(bot.yaw, targetYaw, 9.5 * dt);
      bot.pitch = bot.pitch * 0.8;
      bot.aiming = false;
      bot.tool = 'weapon';
    }

    // Apply brief local detour if brushing an unmapped block or another soldier
    if (bot.botAvoidUntil && now < bot.botAvoidUntil && (bot.botAvoidDirX || bot.botAvoidDirZ)) {
      moveDirX = moveDirX * 0.25 + (bot.botAvoidDirX ?? 0) * 0.9;
      moveDirZ = moveDirZ * 0.25 + (bot.botAvoidDirZ ?? 0) * 0.9;
    }

    // 6. Horizontal Movement & Terrain Auto-Step
    const speed = bot.crouching ? 2.9 : bot.aiming ? 3.9 : bot.carryingIntel ? 6.2 : 5.75;
    bot.sprinting = !bot.aiming && !bot.crouching && rawGoalDist > 6;
    const mLen = Math.hypot(moveDirX, moveDirZ);
    const dirNormX = mLen > 0.01 ? moveDirX / mLen : 0;
    const dirNormZ = mLen > 0.01 ? moveDirZ / mLen : 0;
    const stepX = dirNormX * speed * dt;
    const stepZ = dirNormZ * speed * dt;

    // Emergency bridge block ONLY when actually swimming in water outside castles
    if (
      mLen > 0.01 &&
      bot.y <= WATER_Y + 0.5 &&
      now >= (bot.botNextBuildAt ?? 0) &&
      !this.isNoBuildZone(bot.x, bot.z)
    ) {
      const aheadX = Math.floor(bot.x + dirNormX * 1.1);
      const aheadZ = Math.floor(bot.z + dirNormZ * 1.1);
      const bridgeY = WATER_Y;
      if (this.world.inBounds(aheadX, bridgeY, aheadZ) && !this.world.isSolid(aheadX, bridgeY, aheadZ)) {
        if (this.world.set(aheadX, bridgeY, aheadZ, bot.blockColor)) {
          bot.tool = 'block';
          bot.botNextBuildAt = now + 700;
          this.navDirty = true;
          this.broadcast({
            type: 'voxel_batch',
            edits: [{ x: aheadX, y: bridgeY, z: aheadZ, color: bot.blockColor }],
          });
        }
      }
    }

    const startX = bot.x;
    const startZ = bot.z;
    let blockedX = false;
    let blockedZ = false;
    const nx = Math.max(1.2, Math.min(MAP_X - 1.2, bot.x + stepX));
    if (!this.botCollides(nx, bot.y, bot.z)) {
      bot.x = nx;
    } else if (!this.botCollides(nx, bot.y + 1.05, bot.z)) {
      bot.x = nx;
      bot.y += 1.05;
      if (bot.botOnGround) bot.botVy = 6.2;
    } else {
      blockedX = true;
    }

    const nz = Math.max(1.2, Math.min(MAP_Z - 1.2, bot.z + stepZ));
    if (!this.botCollides(bot.x, bot.y, nz)) {
      bot.z = nz;
    } else if (!this.botCollides(bot.x, bot.y + 1.05, nz)) {
      bot.z = nz;
      bot.y += 1.05;
      if (bot.botOnGround) bot.botVy = 6.2;
    } else {
      blockedZ = true;
    }
    const blocked = blockedX || blockedZ;
    const movedDist = Math.hypot(bot.x - startX, bot.z - startZ);

    // 7. Vertical Gravity & Ground Contact
    let vy = bot.botVy ?? 0;
    vy -= 26 * dt;
    const ny = bot.y + vy * dt;
    if (!this.botCollides(bot.x, ny, bot.z)) {
      bot.y = ny;
      bot.botOnGround = false;
    } else {
      if (vy < 0) bot.botOnGround = true;
      vy = 0;
    }
    if (bot.y < 1) {
      bot.y = 1;
      vy = 0;
      bot.botOnGround = true;
    }
    bot.botVy = vy;

    // Smooth wall slide if scraping a corner or another player
    if (blocked && mLen > 0.01 && movedDist < speed * dt * 0.35) {
      bot.botStuckTicks = (bot.botStuckTicks ?? 0) + 1;
      if (bot.botStuckTicks >= 4 && (!bot.botAvoidUntil || now >= bot.botAvoidUntil)) {
        const avoid = this.probeAvoidDirection(bot.x, bot.y, bot.z, dirNormX, dirNormZ, bot.botStrafeDir ?? 1);
        bot.botAvoidDirX = avoid.x;
        bot.botAvoidDirZ = avoid.z;
        bot.botAvoidUntil = now + 650;
      }
    } else if (!blocked) {
      bot.botStuckTicks = 0;
    }

    // 8. Rare Contingency Recovery if player-built blocks or craters block an A* route
    if (!bot.botCheckAt) {
      bot.botCheckX = bot.x;
      bot.botCheckZ = bot.z;
      bot.botCheckAt = now + 1200;
    } else if (now >= bot.botCheckAt) {
      const disp = Math.hypot(bot.x - (bot.botCheckX ?? bot.x), bot.z - (bot.botCheckZ ?? bot.z));
      bot.botCheckX = bot.x;
      bot.botCheckZ = bot.z;
      bot.botCheckAt = now + 1200;

      const tryingToMove = rawGoalDist > 4.0 && mLen > 0.05 && (!targetEnemy || bestEnemyDist > 12);
      if (tryingToMove && disp < 1.0) {
        const level = (bot.botStuckLevel ?? 0) + 1;
        bot.botStuckLevel = level;
        bot.botPath = undefined; // force fresh A* path next tick
        this.navDirty = true;

        if (level === 1) {
          const avoid = this.probeAvoidDirection(bot.x, bot.y, bot.z, dirNormX, dirNormZ, bot.botStrafeDir ?? 1);
          bot.botAvoidDirX = avoid.x;
          bot.botAvoidDirZ = avoid.z;
          bot.botAvoidUntil = now + 1000;
          if (bot.botOnGround) bot.botVy = 9.0;
        } else if (level === 2) {
          // Dig cleanly through obstacle outside forts/tents like a real AoS player with a spade
          if (!this.isNoBuildZone(bot.x, bot.z) && bot.y >= WATER_Y + 0.9 && now >= (bot.botNextDigAt ?? 0)) {
            bot.tool = 'spade';
            bot.botNextDigAt = now + 500;
            const fx = Math.floor(bot.x + dirNormX * 1.1);
            const fz = Math.floor(bot.z + dirNormZ * 1.1);
            const edits: VoxelEdit[] = [];
            const removed: Vec3[] = [];
            for (let dy = 0; dy <= 2; dy++) {
              const ty = Math.floor(bot.y) + dy;
              if (ty > 0 && this.world.isSolidStrict(fx, ty, fz)) {
                this.world.set(fx, ty, fz, 0);
                edits.push({ x: fx, y: ty, z: fz, color: 0 });
                removed.push({ x: fx, y: ty, z: fz });
              }
            }
            if (edits.length > 0) {
              this.broadcast({ type: 'voxel_batch', edits });
              const collapsed = this.world.findFloatingCollapses(removed, 160);
              if (collapsed.length > 0) {
                this.broadcast({ type: 'voxel_batch', edits: collapsed, collapsed: true });
              }
            }
          }
          // Rotate flank waypoint so bot tries another avenue around the structure
          bot.botWaypoints = this.buildBotWaypoints(bot.team);
          bot.botWaypointIdx = 0;
        } else {
          // Level 3+: snap cleanly to closest walkable NavGrid cell toward objective
          const rescue = this.findNearestOpenSpot(bot.x, bot.y, bot.z, 6, goalX, goalZ);
          bot.x = rescue.x;
          bot.y = rescue.y;
          bot.z = rescue.z;
          bot.botVy = 0;
          bot.botOnGround = true;
          bot.botStuckLevel = 0;
          bot.botStuckTicks = 0;
          bot.botAvoidUntil = 0;
          bot.botWaypoints = this.buildBotWaypoints(bot.team);
          bot.botWaypointIdx = 0;
        }
      } else if (disp >= 1.8) {
        bot.botStuckLevel = 0;
      }
    }

    bot.moveSpeed = Math.hypot(bot.x - startX, bot.z - startZ) / Math.max(0.01, dt);

    if (bot.carryingIntel) {
      const carried = this.intel.find((i) => i.carrierId === bot.id);
      if (carried) {
        carried.x = bot.x;
        carried.y = bot.y + 1.5;
        carried.z = bot.z;
        this.objectiveDirty = true;
      }
    }
  }

  private isExposedToSky(x: number, y: number, z: number): boolean {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const startY = Math.floor(y + 3.0);
    const maxY = Math.min(MAP_Y - 1, startY + 12);
    for (let yy = startY; yy <= maxY; yy++) {
      if (this.world.isSolid(ix, yy, iz)) return false;
    }
    return true;
  }

  private dropAirstrikeBomb(ac: ServerAircraft, bx: number, bz: number): void {
    const clampedX = Math.max(2, Math.min(MAP_X - 2, bx));
    const clampedZ = Math.max(2, Math.min(MAP_Z - 2, bz));
    const by = Math.max(1, this.world.getSurfaceY(clampedX, clampedZ));

    const edits: VoxelEdit[] = [];
    const removed: Vec3[] = [];
    const r = 3.8;
    const cx = Math.floor(clampedX);
    const cy = Math.floor(by);
    const cz = Math.floor(clampedZ);
    for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) {
      for (let dz = -Math.ceil(r); dz <= Math.ceil(r); dz++) {
        for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) {
          if (Math.hypot(dx, dy, dz) > r) continue;
          const vx = cx + dx;
          const vy = cy + dy;
          const vz = cz + dz;
          if (vy <= 0 || !this.world.inBounds(vx, vy, vz)) continue;
          if (this.world.set(vx, vy, vz, 0)) {
            edits.push({ x: vx, y: vy, z: vz, color: 0 });
            removed.push({ x: vx, y: vy, z: vz });
          }
        }
      }
    }
    const collapsed = removed.length > 0 ? this.world.findFloatingCollapses(removed, 180) : [];
    const allEdits = collapsed.length > 0 ? edits.concat(collapsed) : edits;
    if (allEdits.length > 0) this.navDirty = true;
    this.broadcast({ type: 'airstrike_bomb', x: clampedX, y: by, z: clampedZ, edits: allEdits });

    const owner = this.players.get(ac.ownerId) ?? null;
    const blastRadius = 8.6;
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      if (p.team === ac.team && p.id !== ac.ownerId) continue;
      const dist = Math.hypot(p.x - clampedX, p.y + 1.1 - by, p.z - clampedZ);
      if (dist <= blastRadius) {
        const falloff = 1 - dist / blastRadius;
        const dmg = Math.round(falloff * 175);
        if (dmg <= 0) continue;
        p.hp = Math.max(0, p.hp - dmg);
        this.send(p.ws, {
          type: 'damage_taken',
          hp: p.hp,
          attackerX: clampedX,
          attackerZ: clampedZ,
          amount: dmg,
        });
        if (owner && owner.id !== p.id) {
          this.send(owner.ws, {
            type: 'hit_confirm',
            targetId: p.id,
            headshot: false,
            killed: p.hp <= 0,
            damage: dmg,
          });
        }
        if (p.hp <= 0) {
          this.killPlayer(p, owner, 'airstrike', false);
        }
      }
    }
  }

  private stepAircraft(now: number, dt: number): void {
    if (this.aircraft.size === 0) return;
    let changed = false;

    for (const [id, ac] of Array.from(this.aircraft.entries())) {
      if (now >= ac.expiresAt) {
        this.aircraft.delete(id);
        changed = true;
        continue;
      }

      if (ac.kind === 'uav' || ac.kind === 'heli') {
        ac.angle += ac.angularSpeed * dt;
        const rad = ac.radius ?? (ac.kind === 'heli' ? 52 : 66);
        const nx = ac.centerX + Math.cos(ac.angle) * rad;
        const nz = ac.centerZ + Math.sin(ac.angle) * rad;
        ac.yaw = Math.atan2(-(nx - ac.x), -(nz - ac.z));
        ac.x = nx;
        ac.z = nz;
        changed = true;

        // Attack Helicopter fires ONLY at enemies out in the open, missing more often when moving
        if (ac.kind === 'heli' && !this.roundOverWinner && now >= (ac.nextShotAt ?? 0)) {
          const origin: Vec3 = { x: ac.x, y: ac.y - 1.6, z: ac.z };
          let bestTarget: ServerPlayer | null = null;
          let bestDist = 115;

          for (const cand of this.players.values()) {
            if (!cand.alive || cand.team === ac.team || cand.spawnProtectedUntil > now) continue;
            if (!this.isExposedToSky(cand.x, cand.y, cand.z)) continue;
            const d = Math.hypot(cand.x - origin.x, cand.y + 1.6 - origin.y, cand.z - origin.z);
            if (d > bestDist) continue;
            const dir = normalize({
              x: cand.x - origin.x,
              y: cand.y + 1.6 - origin.y,
              z: cand.z - origin.z,
            });
            const vHit = this.world.raycast(origin, dir, d - 1.2);
            if (!vHit.hit) {
              bestDist = d;
              bestTarget = cand;
            }
          }

          if (bestTarget) {
            ac.nextShotAt = now + 260;
            const moveSpd = Math.min(12, bestTarget.moveSpeed ?? 0);
            // Stationary targets are hit ~52% of shots; sprinting targets are hit only ~11% of shots!
            const hitChance = Math.max(0.11, 0.52 - moveSpd * 0.042);
            const willHit = Math.random() < hitChance;
            const missRadius = 1.4 + moveSpd * 0.35;
            const endPos: Vec3 = willHit
              ? { x: bestTarget.x, y: bestTarget.y + 1.25, z: bestTarget.z }
              : {
                  x: bestTarget.x + (Math.random() - 0.5) * 2 * missRadius,
                  y: bestTarget.y + 0.4 + Math.random() * 1.1,
                  z: bestTarget.z + (Math.random() - 0.5) * 2 * missRadius,
                };

            this.broadcast({
              type: 'tracer',
              from: origin,
              to: endPos,
              team: ac.team,
              weapon: 'rifle',
              ownerId: ac.ownerId,
            });

            if (willHit) {
              const dmg = 18;
              bestTarget.hp = Math.max(0, bestTarget.hp - dmg);
              this.send(bestTarget.ws, {
                type: 'damage_taken',
                hp: bestTarget.hp,
                attackerX: ac.x,
                attackerZ: ac.z,
                amount: dmg,
              });
              const owner = this.players.get(ac.ownerId) ?? null;
              if (owner) {
                this.send(owner.ws, {
                  type: 'hit_confirm',
                  targetId: bestTarget.id,
                  headshot: false,
                  killed: bestTarget.hp <= 0,
                  damage: dmg,
                });
              }
              if (bestTarget.hp <= 0) {
                this.killPlayer(bestTarget, owner, 'heli', false);
              }
            }
          } else {
            ac.nextShotAt = now + 450;
          }
        }
      } else if (ac.kind === 'airstrike') {
        ac.x += (ac.vx ?? 0) * dt;
        ac.z += (ac.vz ?? 0) * dt;
        changed = true;

        const tx = ac.targetX ?? MAP_X / 2;
        const tz = ac.targetZ ?? MAP_Z / 2;
        const distToTarget = Math.hypot(ac.x - tx, ac.z - tz);
        const droppedCount = ac.bombsDropped ?? 0;

        if (droppedCount === 0 && distToTarget < 12) {
          ac.dropped = true;
          ac.nextBombAt = now;
        }
        if (ac.dropped && droppedCount < 5 && now >= (ac.nextBombAt ?? 0)) {
          const spreadR = (ac.radius ?? AIRSTRIKE_RADIUS) * 0.72;
          const angle = (droppedCount / 5) * Math.PI * 2 + Math.random() * 0.6;
          const rOff = droppedCount === 0 ? 0 : (0.35 + Math.random() * 0.65) * spreadR;
          const bx = tx + Math.cos(angle) * rOff;
          const bz = tz + Math.sin(angle) * rOff;
          ac.bombsDropped = droppedCount + 1;
          ac.nextBombAt = now + 180;
          this.dropAirstrikeBomb(ac, bx, bz);
        }
      }
    }

    if (changed) {
      this.aircraftDirty = true;
    }
  }

  private detonateNuke(now: number): void {
    if (!this.activeNuke || this.activeNuke.detonated) return;
    this.activeNuke.detonated = true;
    const { callerId, callerName, team, targetX, targetZ } = this.activeNuke;
    const sy = Math.max(2, this.world.getSurfaceY(targetX, targetZ));
    const edits: VoxelEdit[] = [];
    const r = 14;
    const cx = Math.floor(targetX);
    const cy = Math.floor(sy);
    const cz = Math.floor(targetZ);

    for (let dy = -6; dy <= r; dy++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (edits.length >= 1600) break;
          if (Math.hypot(dx, dy * 1.15, dz) > r) continue;
          const vx = cx + dx;
          const vy = cy + dy;
          const vz = cz + dz;
          if (vy <= 0 || !this.world.inBounds(vx, vy, vz)) continue;
          if (this.world.set(vx, vy, vz, 0)) {
            edits.push({ x: vx, y: vy, z: vz, color: 0 });
          }
        }
      }
    }

    this.broadcast({
      type: 'nuke_detonate',
      callerName,
      team,
      x: targetX,
      y: sy,
      z: targetZ,
      edits,
    });

    const caller = this.players.get(callerId) ?? null;
    for (const victim of this.players.values()) {
      if (!victim.alive) continue;
      victim.hp = 0;
      this.killPlayer(victim, victim.team !== team ? caller : null, 'nuke', false);
    }

    this.roundOverWinner = team;
    this.roundResetAt = now + 5200;
    this.broadcast({ type: 'round_over', winner: team, resetAt: this.roundResetAt });
    this.broadcastSystem(
      `TACTICAL NUKE DETONATED by ${callerName}! ${team === 'blue' ? 'Blue' : 'Red'} Team wins — resetting server...`
    );
  }

  tick(now: number): void {
    // Round reset timer (triggers fresh world rebuild!)
    if (this.roundOverWinner && this.roundResetAt && now >= this.roundResetAt) {
      this.resetRound();
      return;
    }

    if (this.activeNuke && !this.activeNuke.detonated && now >= this.activeNuke.impactAt) {
      this.detonateNuke(now);
      return;
    }

    // 15-minute round clock expiry -> end round & reset map fresh
    if (!this.roundOverWinner && now >= this.roundEndsAt) {
      const winner: TeamId | 'draw' =
        this.scores.blue > this.scores.green
          ? 'blue'
          : this.scores.green > this.scores.blue
            ? 'green'
            : 'draw';
      this.roundOverWinner = winner;
      this.roundResetAt = now + ROUND_RESET_SEC * 1000;
      this.broadcast({ type: 'round_over', winner, resetAt: this.roundResetAt });
      this.broadcastSystem(
        winner === 'draw'
          ? 'Time expired! Draw — resetting map...'
          : `Time expired! ${winner === 'blue' ? 'Blue' : 'Red'} wins — resetting map...`
      );
      return;
    }

    // Respawn timers & tent resupply
    for (const p of this.players.values()) {
      if (!p.alive && p.deployed && p.respawnAt > 0 && now >= p.respawnAt) {
        this.spawnPlayer(p);
      }

      if (p.alive && now - p.lastResupplyAt >= 1200) {
        const ownTent = this.tents.find(
          (t) => t.team === p.team && Math.hypot(t.x - p.x, t.z - p.z) <= TENT_RADIUS && Math.abs(t.y - p.y) <= 3.5
        );
        if (ownTent) {
          const healed = p.hp < 100;
          p.hp = 100;
          p.lastResupplyAt = now;
          this.send(p.ws, { type: 'resupply', hp: 100 });
          if (healed) this.playerDirty = true;
        }
      }
    }

    // Step AI bot players just like real players
    this.tickCount++;
    this.astarPathsThisTick = 0;
    if (this.navDirty && now - this.lastNavRebuildAt >= 2500) {
      this.rebuildNavGrid();
    }
    if (!this.roundOverWinner && this.botsEnabled) {
      const dt = TICK_MS / 1000;
      for (const p of this.players.values()) {
        if (p.isBot && p.alive) {
          this.stepBotAI(p, now, dt);
        }
      }
      if (this.tickCount % 3 === 0) {
        this.playerDirty = true;
      }
    }

    // Target dummy respawns
    let targetChanged = false;
    for (const d of this.targets) {
      if (!d.alive && d.respawnAt > 0 && now >= d.respawnAt) {
        d.alive = true;
        d.hp = 100;
        d.respawnAt = 0;
        targetChanged = true;
      }
    }
    if (targetChanged) {
      this.broadcast({
        type: 'target_update',
        targets: this.targets.map((t) => ({ ...t })),
        enabled: this.targetsEnabled,
      });
    }

    // Grenade physics simulation
    for (const g of Array.from(this.grenades.values())) {
      const dt = Math.min(0.08, (now - g.lastStepAt) / 1000);
      g.lastStepAt = now;

      g.vy -= 22.0 * dt;
      const nx = g.x + g.vx * dt;
      const ny = g.y + g.vy * dt;
      const nz = g.z + g.vz * dt;

      if (this.world.isSolid(Math.floor(nx), Math.floor(g.y), Math.floor(g.z))) {
        g.vx *= -0.45;
      } else {
        g.x = nx;
      }
      if (this.world.isSolid(Math.floor(g.x), Math.floor(ny), Math.floor(g.z))) {
        g.vy *= -0.42;
        g.vx *= 0.72;
        g.vz *= 0.72;
      } else {
        g.y = ny;
      }
      if (this.world.isSolid(Math.floor(g.x), Math.floor(g.y), Math.floor(nz))) {
        g.vz *= -0.45;
      } else {
        g.z = nz;
      }

      if (now >= g.explodeAt) {
        this.grenades.delete(g.id);
        this.explodeGrenade(g);
      }
    }

    // CTF Intel logic
    if (this.meta.mode === 'CTF' && !this.roundOverWinner) {
      for (const intel of this.intel) {
        if (intel.carrierId) {
          const carrier = this.players.get(intel.carrierId);
          if (!carrier || !carrier.alive) {
            intel.carrierId = null;
            intel.droppedAt = now;
            this.objectiveDirty = true;
            continue;
          }
          // Check capture at carrier's own tent
          const ownTent = this.tents.find((t) => t.team === carrier.team);
          if (
            ownTent &&
            Math.hypot(carrier.x - ownTent.x, carrier.z - ownTent.z) <= TENT_RADIUS &&
            Math.abs(carrier.y - ownTent.y) <= 4.0
          ) {
            intel.carrierId = null;
            intel.x = intel.homeX;
            intel.y = intel.homeY;
            intel.z = intel.homeZ;
            intel.droppedAt = null;
            carrier.carryingIntel = false;
            carrier.score += 10;
            this.scores[carrier.team]++;
            this.awardCash(carrier, CASH_INTEL_CAPTURE, 'Flag capture');

            this.broadcast({
              type: 'objective_update',
              scores: { ...this.scores },
              intel: this.intel.map((i) => ({ ...i })),
              tents: this.tents.map((t) => ({ ...t })),
              event: { kind: 'intel_captured', team: carrier.team, actorName: carrier.name },
            });

            if (this.scores[carrier.team] >= this.scores.limit) {
              this.roundOverWinner = carrier.team;
              this.roundResetAt = now + ROUND_RESET_SEC * 1000;
              this.broadcast({
                type: 'round_over',
                winner: carrier.team,
                resetAt: this.roundResetAt,
              });
            }
            this.playerDirty = true;
          }
        } else {
          // Auto-return dropped intel after INTEL_RETURN_SEC
          if (intel.droppedAt && now - intel.droppedAt >= INTEL_RETURN_SEC * 1000) {
            intel.x = intel.homeX;
            intel.y = intel.homeY;
            intel.z = intel.homeZ;
            intel.droppedAt = null;
            this.broadcast({
              type: 'objective_update',
              scores: { ...this.scores },
              intel: this.intel.map((i) => ({ ...i })),
              tents: this.tents.map((t) => ({ ...t })),
              event: { kind: 'intel_returned', team: intel.team },
            });
            continue;
          }

          // Check player pickup or teammate return
          for (const p of this.players.values()) {
            if (!p.alive) continue;
            const d = Math.hypot(p.x - intel.x, p.z - intel.z);
            if (d <= INTEL_PICKUP_RADIUS && Math.abs(p.y - intel.y) <= 3.0) {
              if (p.team !== intel.team && !p.carryingIntel) {
                intel.carrierId = p.id;
                intel.droppedAt = null;
                p.carryingIntel = true;
                this.awardCash(p, CASH_INTEL_STEAL, 'Flag stolen');
                this.broadcast({
                  type: 'objective_update',
                  scores: { ...this.scores },
                  intel: this.intel.map((i) => ({ ...i })),
                  tents: this.tents.map((t) => ({ ...t })),
                  event: { kind: 'intel_taken', team: intel.team, actorName: p.name },
                });
                this.playerDirty = true;
                break;
              } else if (p.team === intel.team && intel.droppedAt !== null) {
                intel.x = intel.homeX;
                intel.y = intel.homeY;
                intel.z = intel.homeZ;
                intel.droppedAt = null;
                p.score += 3;
                this.awardCash(p, CASH_INTEL_RETURN, 'Flag returned');
                this.broadcast({
                  type: 'objective_update',
                  scores: { ...this.scores },
                  intel: this.intel.map((i) => ({ ...i })),
                  tents: this.tents.map((t) => ({ ...t })),
                  event: { kind: 'intel_returned', team: intel.team, actorName: p.name },
                });
                this.playerDirty = true;
                break;
              }
            }
          }
        }
      }
    }

    // Territory Control (TC) logic
    if (this.meta.mode === 'TC' && !this.roundOverWinner) {
      let blueSectors = 0;
      let greenSectors = 0;

      for (const tent of this.tents) {
        let blueIn = 0;
        let greenIn = 0;
        for (const p of this.players.values()) {
          if (!p.alive) continue;
          if (Math.hypot(p.x - tent.x, p.z - tent.z) <= TENT_RADIUS + 1.5 && Math.abs(p.y - tent.y) <= 4.0) {
            if (p.team === 'blue') blueIn++;
            else greenIn++;
          }
        }
        const net = blueIn - greenIn;
        if (net !== 0) {
          const prevTeam = tent.team;
          tent.progress = Math.max(-100, Math.min(100, tent.progress + net * 2.2));
          if (tent.progress >= 100) tent.team = 'blue';
          else if (tent.progress <= -100) tent.team = 'green';
          else if (Math.abs(tent.progress) < 10) tent.team = 'neutral';
          this.objectiveDirty = true;

          if (prevTeam !== tent.team && (tent.team === 'blue' || tent.team === 'green')) {
            this.broadcast({
              type: 'objective_update',
              scores: { ...this.scores },
              intel: [],
              tents: this.tents.map((t) => ({ ...t })),
              event: { kind: 'tc_captured', team: tent.team, label: tent.label },
            });
          }
        }
        if (tent.team === 'blue') blueSectors++;
        else if (tent.team === 'green') greenSectors++;
      }

      if (now - this.lastTcScoreAt >= 12000 && blueSectors !== greenSectors) {
        this.lastTcScoreAt = now;
        const scoringTeam: TeamId = blueSectors > greenSectors ? 'blue' : 'green';
        this.scores[scoringTeam]++;
        this.objectiveDirty = true;
        if (this.scores[scoringTeam] >= this.scores.limit) {
          this.roundOverWinner = scoringTeam;
          this.roundResetAt = now + ROUND_RESET_SEC * 1000;
          this.broadcast({ type: 'round_over', winner: scoringTeam, resetAt: this.roundResetAt });
        }
      }
    }

    this.stepAircraft(now, TICK_MS / 1000);

    if (this.playerDirty && this.players.size > 0) {
      this.playerDirty = false;
      this.broadcast({
        type: 'player_update',
        players: Array.from(this.players.values()).map((p) => this.toPublicPlayer(p)),
      });
    }

    if (this.aircraftDirty && this.players.size > 0) {
      this.aircraftDirty = false;
      this.broadcast({
        type: 'aircraft_update',
        aircraft: Array.from(this.aircraft.values()).map((a) => this.toPublicAircraft(a)),
      });
    }

    if (this.objectiveDirty && this.players.size > 0) {
      this.objectiveDirty = false;
      this.broadcast({
        type: 'objective_update',
        scores: { ...this.scores },
        intel: this.intel.map((i) => ({ ...i })),
        tents: this.tents.map((t) => ({ ...t })),
      });
    }
  }
}

async function startServer() {
  const app = express();
  app.use(express.json());

  const rooms = new Map<MapId, GameRoom>();
  // Distinct, realistic random player populations per lobby (e.g. 24 in one, 13 in another, 19 in another)
  const populationBuckets = shuffleArray([
    22 + Math.floor(Math.random() * 5), // busy: 22-26
    12 + Math.floor(Math.random() * 5), // medium: 12-16
    17 + Math.floor(Math.random() * 5), // active: 17-21
  ]);
  // Distinct, realistic staggered lobby uptimes and mid-round progress per server
  const uptimeProfiles = shuffleArray([
    { uptimeSec: 8 * 60 + Math.floor(Math.random() * 19 * 60), roundElapsedSec: 90 + Math.floor(Math.random() * 240) }, // 8m–27m
    { uptimeSec: 38 * 60 + Math.floor(Math.random() * 44 * 60), roundElapsedSec: 220 + Math.floor(Math.random() * 340) }, // 38m–1h22m
    { uptimeSec: 118 * 60 + Math.floor(Math.random() * 150 * 60), roundElapsedSec: 360 + Math.floor(Math.random() * 320) }, // ~2h–4h28m
  ]);
  MAP_CONFIGS.forEach((cfg, idx) => {
    const profile = uptimeProfiles[idx % uptimeProfiles.length];
    rooms.set(
      cfg.id,
      new GameRoom(
        cfg,
        populationBuckets[idx % populationBuckets.length],
        profile.uptimeSec,
        profile.roundElapsedSec
      )
    );
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/servers', (_req, res) => {
    res.json({
      servers: Array.from(rooms.values()).map((r) => r.getInfo()),
    });
  });

  // Fast deterministic muxing for fixed-timestep WebCodecs video (H.264 Annex-B or VP8/VP9 IVF) + Offline WAV audio
  app.post(
    '/api/trailer/mux',
    express.raw({ type: 'application/octet-stream', limit: '250mb' }),
    async (req, res) => {
      const body = req.body as Buffer | undefined;
      if (!body || !Buffer.isBuffer(body) || body.length < 32 || body.toString('ascii', 0, 4) !== 'ISMX') {
        res.status(400).json({ error: 'Invalid mux payload' });
        return;
      }

      const mode = body.readUInt8(4); // 0 = H.264 Annex-B, 1 = VP9 IVF, 2 = VP8 IVF
      const fps = Math.max(24, Math.min(120, body.readUInt8(5) || 60));
      const videoLen = body.readUInt32LE(8);
      if (12 + videoLen > body.length || videoLen < 128) {
        res.status(400).json({ error: 'Corrupt mux stream lengths' });
        return;
      }

      const videoBuf = body.subarray(12, 12 + videoLen);
      const wavBuf = body.subarray(12 + videoLen);
      const hasAudio = wavBuf.length > 44;

      const id = crypto.randomBytes(8).toString('hex');
      const isH264 = mode === 0;
      const inVidPath = path.join(os.tmpdir(), `ironspade-vid-${id}.${isH264 ? 'h264' : 'ivf'}`);
      const inWavPath = path.join(os.tmpdir(), `ironspade-wav-${id}.wav`);
      const outPath = path.join(os.tmpdir(), `ironspade-mux-${id}.mp4`);

      const cleanup = () => {
        fs.unlink(inVidPath, () => {});
        fs.unlink(inWavPath, () => {});
        fs.unlink(outPath, () => {});
      };

      try {
        await fs.promises.writeFile(inVidPath, videoBuf);
        if (hasAudio) {
          await fs.promises.writeFile(inWavPath, wavBuf);
        }

        const args: string[] = ['-y'];
        if (isH264) {
          args.push('-f', 'h264', '-i', inVidPath);
        } else {
          args.push('-f', 'ivf', '-i', inVidPath);
        }
        if (hasAudio) {
          args.push('-i', inWavPath);
        }

        args.push(
          '-vf',
          `setpts=N/(${fps}*TB)`,
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '19',
          '-r',
          String(fps),
          '-vsync',
          'cfr',
          '-pix_fmt',
          'yuv420p'
        );

        if (hasAudio) {
          args.push('-c:a', 'aac', '-b:a', '160k', '-shortest');
        } else {
          args.push('-an');
        }
        args.push('-movflags', '+faststart', outPath);

        await new Promise<void>((resolve, reject) => {
          execFile('ffmpeg', args, { timeout: 240000 }, (err) => {
            if (err) reject(err);
            else resolve();
          });
        });

        const mp4 = await fs.promises.readFile(outPath);
        if (mp4.length < 1024) {
          throw new Error('Empty output MP4');
        }
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Disposition', 'attachment; filename="ironspade-trailer.mp4"');
        res.setHeader('Cache-Control', 'no-store');
        res.send(mp4);
      } catch (err) {
        console.error('Trailer mux failed:', err);
        res.status(500).json({ error: 'Could not mux MP4' });
      } finally {
        cleanup();
      }
    }
  );

  // Convert recorded fallback WebM/MP4 trailer blob into smooth 60fps H.264 MP4 via ffmpeg
  app.post(
    '/api/trailer/convert',
    express.raw({ type: ['video/*', 'application/octet-stream'], limit: '250mb' }),
    async (req, res) => {
      const body = req.body as Buffer | undefined;
      if (!body || !Buffer.isBuffer(body) || body.length < 1024) {
        res.status(400).json({ error: 'Invalid video upload' });
        return;
      }

      const id = crypto.randomBytes(8).toString('hex');
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      const inExt = contentType.includes('mp4') ? 'mp4' : 'webm';
      const inPath = path.join(os.tmpdir(), `ironspade-in-${id}.${inExt}`);
      const outPath = path.join(os.tmpdir(), `ironspade-out-${id}.mp4`);

      const cleanup = () => {
        fs.unlink(inPath, () => {});
        fs.unlink(outPath, () => {});
      };

      try {
        await fs.promises.writeFile(inPath, body);
        await new Promise<void>((resolve, reject) => {
          execFile(
            'ffmpeg',
            [
              '-y',
              '-i',
              inPath,
              '-c:v',
              'libx264',
              '-preset',
              'ultrafast',
              '-crf',
              '20',
              '-r',
              '60',
              '-vsync',
              'cfr',
              '-pix_fmt',
              'yuv420p',
              '-movflags',
              '+faststart',
              '-an',
              outPath,
            ],
            { timeout: 240000 },
            (err) => {
              if (err) reject(err);
              else resolve();
            }
          );
        });
        const mp4 = await fs.promises.readFile(outPath);
        if (mp4.length < 1024) {
          throw new Error('Empty output MP4');
        }
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Disposition', 'attachment; filename="ironspade-trailer.mp4"');
        res.setHeader('Cache-Control', 'no-store');
        res.send(mp4);
      } catch (err) {
        console.error('Trailer ffmpeg conversion failed:', err);
        res.status(500).json({ error: 'Could not encode MP4' });
      } finally {
        cleanup();
      }
    }
  );

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws: WebSocket) => {
    const playerId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    let currentRoom: GameRoom | null = null;

    ws.on('message', (rawData) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(String(rawData)) as ClientMessage;
      } catch {
        return;
      }

      if (msg.type === 'join') {
        if (currentRoom) {
          currentRoom.removePlayer(playerId);
          currentRoom = null;
        }
        const room = rooms.get(msg.roomId) ?? rooms.get('babel')!;
        if (room.players.size >= MAX_PLAYERS_PER_SERVER) {
          if (!room.evictOneBot()) {
            room.send(ws, { type: 'error', message: 'Server is full' });
            return;
          }
        }
        currentRoom = room;
        room.addPlayer(ws, playerId, msg.name);
        return;
      }

      if (currentRoom) {
        currentRoom.handleMessage(playerId, msg);
      }
    });

    ws.on('close', () => {
      if (currentRoom) {
        currentRoom.removePlayer(playerId);
        currentRoom = null;
      }
    });
  });

  // Authoritative game loop
  setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      room.tick(now);
    }
  }, TICK_MS);

  // Vite dev middleware vs static production serving
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname);
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Ace of Spades server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
