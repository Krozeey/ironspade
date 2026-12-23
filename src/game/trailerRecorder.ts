import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import {
  MAP_X,
  MAP_Y,
  MAP_Z,
  STREAK_AIRSTRIKE_KILLS,
  STREAK_HELI_KILLS,
  STREAK_NUKE_KILLS,
  STREAK_UAV_KILLS,
  WATER_Y,
} from '../shared/constants';
import type { KillstreakId, TeamId, Vec3, WeaponId } from '../shared/types';
import type { GameEngine } from './engine';

export interface TrailerProgress {
  phase: 'connecting' | 'recording' | 'encoding' | 'done' | 'error';
  progress: number; // 0..1
  shotLabel: string;
  error?: string;
  downloadUrl?: string;
  filename?: string;
}

const WIDTH = 1280;
const HEIGHT = 720;
const CAPTURE_FPS = 60;
const DURATION_SEC = 82.0;
const TOTAL_FRAMES = Math.round(DURATION_SEC * CAPTURE_FPS);
const FIXED_DT = 1 / CAPTURE_FPS;
const BAR_H = 44;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Finds a walkable open-sky floor elevation (feet Y) where a soldier stands cleanly without clipping */
function findOpenFloorY(engine: GameEngine, wx: number, wz: number): number | null {
  const ix = Math.floor(wx);
  const iz = Math.floor(wz);
  if (ix < 5 || ix >= MAP_X - 5 || iz < 5 || iz >= MAP_Z - 5) return null;
  const w = engine.world;
  for (let y = WATER_Y; y <= Math.min(MAP_Y - 8, 22); y++) {
    if (!w.isSolid(ix, y - 1, iz)) continue;
    if (w.isSolid(ix, y, iz) || w.isSolid(ix, y + 1, iz) || w.isSolid(ix, y + 2, iz)) continue;
    let skyClear = true;
    for (let k = 3; k <= 7; k++) {
      if (w.isSolid(ix, y + k, iz)) {
        skyClear = false;
        break;
      }
    }
    if (!skyClear) continue;
    let bodyClear = true;
    for (const [ox, oz] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ]) {
      if (w.isSolid(ix + ox, y + 1, iz + oz) || w.isSolid(ix + ox, y + 2, iz + oz)) {
        bodyClear = false;
        break;
      }
    }
    if (bodyClear) return y;
  }
  return null;
}

/** Finds nearest solid open-air ground spot near (wx, wz) */
function findGroundedSpot(engine: GameEngine, wx: number, wz: number, fallbackY: number): Vec3 {
  const direct = findOpenFloorY(engine, wx, wz);
  if (direct !== null) return { x: wx, y: direct, z: wz };
  for (let r = 1; r <= 7; r++) {
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2;
      const tx = Math.max(6, Math.min(MAP_X - 6, wx + Math.cos(ang) * r));
      const tz = Math.max(6, Math.min(MAP_Z - 6, wz + Math.sin(ang) * r));
      const fy = findOpenFloorY(engine, tx, tz);
      if (fy !== null) return { x: tx, y: fy, z: tz };
    }
  }
  return {
    x: Math.max(6, Math.min(MAP_X - 6, wx)),
    y: Math.max(WATER_Y + 1, engine.world.getSurfaceY(wx, wz) || fallbackY),
    z: Math.max(6, Math.min(MAP_Z - 6, wz)),
  };
}

interface WalkLane {
  sx: number;
  sz: number;
  ex: number;
  ez: number;
  lookX: number;
  lookZ: number;
  avgY: number;
}

/** Checks a 5-ray corridor + foliage neighborhood so target spots are 100% clear of trees, trunks, and walls */
function hasClearCorridorSight(engine: GameEngine, eyePos: Vec3, targetSpot: Vec3): boolean {
  const dx = targetSpot.x - eyePos.x;
  const dz = targetSpot.z - eyePos.z;
  const horiz = Math.hypot(dx, dz) || 1;
  const rx = -dz / horiz;
  const rz = dx / horiz;

  // Reject targets standing inside or tucked right behind tree leaves/wood
  const tx = Math.floor(targetSpot.x);
  const tz = Math.floor(targetSpot.z);
  const ty = Math.floor(targetSpot.y);
  for (let oy = 1; oy <= 4; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        if (ox === 0 && oz === 0) continue;
        if (engine.world.isSolid(tx + ox, ty + oy, tz + oz) && oy >= 2) {
          return false;
        }
      }
    }
  }

  const probePoints: Vec3[] = [
    { x: targetSpot.x, y: targetSpot.y + 1.32, z: targetSpot.z },
    { x: targetSpot.x, y: targetSpot.y + 1.68, z: targetSpot.z },
    { x: targetSpot.x + rx * 0.45, y: targetSpot.y + 1.32, z: targetSpot.z + rz * 0.45 },
    { x: targetSpot.x - rx * 0.45, y: targetSpot.y + 1.32, z: targetSpot.z - rz * 0.45 },
    { x: targetSpot.x, y: targetSpot.y + 0.72, z: targetSpot.z },
  ];

  for (const pt of probePoints) {
    const px = pt.x - eyePos.x;
    const py = pt.y - eyePos.y;
    const pz = pt.z - eyePos.z;
    const d = Math.hypot(px, py, pz) || 1;
    const hit = engine.world.raycast(eyePos, { x: px / d, y: py / d, z: pz / d }, Math.max(1, d - 0.65));
    if (hit.hit) return false;
  }
  return true;
}

/** Scouts unobstructed open-air battleground walk paths on the active map with clear corridor visibility */
function scoutWalkLanes(engine: GameEngine): {
  uavLane: WalkLane;
  airstrikeLane: WalkLane;
  heliLane: WalkLane;
  nukeLane: WalkLane;
  strikeSpot: Vec3;
} {
  const midX = MAP_X / 2;
  const midZ = MAP_Z / 2;

  const evalLane = (sx: number, sz: number, ex: number, ez: number, lookX: number, lookZ: number) => {
    const steps = 12;
    let clearCount = 0;
    let sumY = 0;
    let sightHits = 0;
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const x = lerp(sx, ex, f);
      const z = lerp(sz, ez, f);
      const fy = findOpenFloorY(engine, x, z);
      if (fy !== null) {
        clearCount++;
        sumY += fy;
        if (i === 0 || i === 4 || i === 8 || i === steps) {
          const origin = { x, y: fy + 1.62, z };
          const dx = lookX - x;
          const dz = lookZ - z;
          const len = Math.hypot(dx, dz) || 1;
          const dirX = dx / len;
          const dirZ = dz / len;
          const rx = -dirZ;
          const rz = dirX;
          for (const lat of [-1.8, 0, 1.8]) {
            const tx = x + dirX * 18 + rx * lat;
            const tz = z + dirZ * 18 + rz * lat;
            const targetGround = findOpenFloorY(engine, tx, tz) ?? fy;
            if (hasClearCorridorSight(engine, origin, { x: tx, y: targetGround, z: tz })) {
              sightHits++;
            }
          }
        }
      }
    }
    const avgY = clearCount > 0 ? sumY / clearCount : Math.max(WATER_Y + 2, engine.world.getSurfaceY(sx, sz));
    return {
      score: clearCount * 3 + sightHits * 12,
      lane: { sx, sz, ex, ez, lookX, lookZ, avgY },
    };
  };

  const candidates: Array<[number, number, number, number, number, number]> = [
    [midX - 42, 62, midX - 16, 62, midX + 20, 62],
    [midX + 42, 62, midX + 16, 62, midX - 20, 62],
    [midX - 42, MAP_Z - 62, midX - 16, MAP_Z - 62, midX + 20, MAP_Z - 62],
    [midX + 42, MAP_Z - 62, midX + 16, MAP_Z - 62, midX - 20, MAP_Z - 62],
    [midX - 40, 36, midX - 14, 36, midX + 20, 36],
    [midX + 40, 36, midX + 14, 36, midX - 20, 36],
    [midX - 40, MAP_Z - 36, midX - 14, MAP_Z - 36, midX + 20, MAP_Z - 36],
    [midX + 40, MAP_Z - 36, midX + 14, MAP_Z - 36, midX - 20, MAP_Z - 36],
    [midX - 36, midZ - 26, midX - 14, midZ - 16, midX + 18, midZ - 12],
    [midX - 36, midZ + 26, midX - 14, midZ + 16, midX + 18, midZ + 12],
    [midX - 28, midZ - 32, midX - 8, midZ - 28, midX + 20, midZ - 24],
    [midX - 28, midZ + 32, midX - 8, midZ + 28, midX + 20, midZ + 24],
    [midX + 16, midZ - 24, midX + 34, midZ - 16, midX - 14, midZ - 14],
    [midX - 32, midZ - 9, midX - 12, midZ - 9, midX + 18, midZ - 9],
    [midX - 32, midZ + 9, midX - 12, midZ + 9, midX + 18, midZ + 9],
  ];

  const ranked = candidates
    .map(([sx, sz, ex, ez, lx, lz]) => evalLane(sx, sz, ex, ez, lx, lz))
    .sort((a, b) => b.score - a.score);

  const pick = (idx: number) => ranked[Math.min(idx, ranked.length - 1)].lane;
  const airstrikeLane = pick(1);

  const camOrigin: Vec3 = {
    x: airstrikeLane.ex,
    y: airstrikeLane.avgY + 1.62,
    z: airstrikeLane.ez,
  };
  const aimDx = airstrikeLane.lookX - camOrigin.x;
  const aimDz = airstrikeLane.lookZ - camOrigin.z;
  const aimLen = Math.hypot(aimDx, aimDz) || 1;
  const forwardX = aimDx / aimLen;
  const forwardZ = aimDz / aimLen;

  let strikeSpot = findGroundedSpot(engine, camOrigin.x + forwardX * 22, camOrigin.z + forwardZ * 22, airstrikeLane.avgY);
  for (const dist of [22, 18, 25, 15, 29]) {
    const cand = findGroundedSpot(engine, camOrigin.x + forwardX * dist, camOrigin.z + forwardZ * dist, airstrikeLane.avgY);
    if (hasClearCorridorSight(engine, camOrigin, cand)) {
      strikeSpot = cand;
      break;
    }
  }

  return {
    uavLane: pick(0),
    airstrikeLane,
    heliLane: pick(2),
    nukeLane: pick(3),
    strikeSpot,
  };
}

/** Places a combatant verified tree-free and wall-free from MULTIPLE points along the shooter's active walk window */
function findWalkVisibleTarget(
  engine: GameEngine,
  lane: WalkLane,
  uSamples: number[],
  preferredDist: number,
  preferredLateral: number
): Vec3 {
  const refU = uSamples[uSamples.length - 1] ?? 1.0;
  const refX = lerp(lane.sx, lane.ex, clamp01(refU));
  const refZ = lerp(lane.sz, lane.ez, clamp01(refU));
  const dx = lane.lookX - lane.ex;
  const dz = lane.lookZ - lane.ez;
  const len = Math.hypot(dx, dz) || 1;
  const dirX = dx / len;
  const dirZ = dz / len;
  const rx = -dirZ;
  const rz = dirX;

  const eyes: Vec3[] = uSamples.map((u) => {
    const px = lerp(lane.sx, lane.ex, clamp01(u));
    const pz = lerp(lane.sz, lane.ez, clamp01(u));
    const fy = findOpenFloorY(engine, px, pz) ?? lane.avgY;
    return { x: px, y: fy + 1.62, z: pz };
  });

  const dists = [preferredDist, preferredDist - 3, preferredDist + 3, 13, 16, 10, 20];
  const lats = [preferredLateral, preferredLateral * 0.5, -preferredLateral * 0.5, 0, -2.5, 2.5];

  for (const dist of dists) {
    for (const lat of lats) {
      const wx = refX + dirX * dist + rx * lat;
      const wz = refZ + dirZ * dist + rz * lat;
      const fy = findOpenFloorY(engine, wx, wz);
      if (fy === null) continue;
      const spot: Vec3 = { x: wx, y: fy, z: wz };
      if (eyes.every((eye) => hasClearCorridorSight(engine, eye, spot))) {
        return spot;
      }
    }
  }

  // Fallback with slight tolerance (check at least half + final eye)
  for (const dist of [14, 17, 11, 20]) {
    for (const lat of [0, -2, 2, -4, 4]) {
      const wx = refX + dirX * dist + rx * lat;
      const wz = refZ + dirZ * dist + rz * lat;
      const spot = findGroundedSpot(engine, wx, wz, lane.avgY);
      if (hasClearCorridorSight(engine, eyes[eyes.length - 1], spot)) {
        return spot;
      }
    }
  }

  return findGroundedSpot(
    engine,
    refX + dirX * Math.min(preferredDist, 14) + rx * preferredLateral * 0.5,
    refZ + dirZ * Math.min(preferredDist, 14) + rz * preferredLateral * 0.5,
    lane.avgY
  );
}

/** Places a soldier along a clear sightline ahead of a single eye position */
function placeLineOfSightCombatant(
  engine: GameEngine,
  shooterPos: Vec3,
  dirX: number,
  dirZ: number,
  dist: number,
  lateralOffset: number,
  fallbackY: number
): Vec3 {
  const rx = -dirZ;
  const rz = dirX;
  for (const tryDist of [dist, dist - 3, dist + 3, 14, 18, 11]) {
    const wx = shooterPos.x + dirX * tryDist + rx * lateralOffset;
    const wz = shooterPos.z + dirZ * tryDist + rz * lateralOffset;
    const spot = findGroundedSpot(engine, wx, wz, fallbackY);
    if (hasClearCorridorSight(engine, shooterPos, spot)) return spot;
  }
  return findGroundedSpot(
    engine,
    shooterPos.x + dirX * Math.min(dist, 14) + rx * lateralOffset * 0.5,
    shooterPos.z + dirZ * Math.min(dist, 14) + rz * lateralOffset * 0.5,
    fallbackY
  );
}

function sampleWalkPos(
  engine: GameEngine,
  lane: WalkLane,
  u: number,
  lastStandY: number
): { x: number; z: number; standY: number; eyeY: number } {
  const x = lerp(lane.sx, lane.ex, clamp01(u));
  const z = lerp(lane.sz, lane.ez, clamp01(u));
  const found = findOpenFloorY(engine, x, z);
  const surf = engine.world.getSurfaceY(x, z);
  let targetStand = lastStandY;
  if (found !== null) {
    targetStand = found;
  } else if (surf > WATER_Y + 0.5 && Math.abs(surf - lastStandY) <= 4) {
    targetStand = surf;
  }
  const smoothed = lerp(lastStandY, targetStand, 0.25);
  let safeFloor = Math.max(smoothed, found ?? smoothed);
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  while (
    safeFloor < MAP_Y - 5 &&
    (engine.world.isSolid(ix, Math.floor(safeFloor + 0.2), iz) ||
      engine.world.isSolid(ix, Math.floor(safeFloor + 1.2), iz))
  ) {
    safeFloor += 1;
  }
  return { x, z, standY: safeFloor, eyeY: safeFloor + 1.62 };
}

function drawSpadeEmblem(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, alpha: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = alpha;
  const s = size / 38;
  ctx.scale(s, s);
  ctx.translate(-19, -19);

  ctx.fillStyle = 'rgba(12, 19, 28, 0.94)';
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.82)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.roundRect(0, 0, 38, 38, 6);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.moveTo(19, 6);
  ctx.bezierCurveTo(19, 6, 9, 15.6, 9, 21.8);
  ctx.bezierCurveTo(9, 25.4, 11.7, 27.9, 14.9, 27.9);
  ctx.bezierCurveTo(16.6, 27.9, 18, 27.1, 19, 25.9);
  ctx.bezierCurveTo(20, 27.1, 21.4, 27.9, 23.1, 27.9);
  ctx.bezierCurveTo(26.3, 27.9, 29, 25.4, 29, 21.8);
  ctx.bezierCurveTo(29, 15.6, 19, 6, 19, 6);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(16.5, 31.5);
  ctx.lineTo(21.5, 31.5);
  ctx.lineTo(19.8, 26);
  ctx.lineTo(18.2, 26);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function buildSniperScopeCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = WIDTH;
  c.height = HEIGHT;
  const g = c.getContext('2d')!;
  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  const r = HEIGHT * 0.34;
  const scopeGrad = g.createRadialGradient(cx, cy, r * 0.94, cx, cy, r * 1.04);
  scopeGrad.addColorStop(0, 'rgba(15, 25, 32, 0.04)');
  scopeGrad.addColorStop(0.95, 'rgba(0, 0, 0, 0.94)');
  scopeGrad.addColorStop(1, 'rgba(0, 0, 0, 0.98)');
  g.fillStyle = scopeGrad;
  g.fillRect(0, BAR_H, WIDTH, HEIGHT - BAR_H * 2);

  g.strokeStyle = 'rgba(0,0,0,0.88)';
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(cx - r, cy);
  g.lineTo(cx + r, cy);
  g.moveTo(cx, cy - r);
  g.lineTo(cx, cy + r);
  g.stroke();

  g.fillStyle = '#ef4444';
  g.beginPath();
  g.arc(cx, cy, 3, 0, Math.PI * 2);
  g.fill();
  return c;
}

interface FpsHudOverlayState {
  streakCount: number;
  unlocked: KillstreakId[];
  used: KillstreakId[];
  uavActive: boolean;
  airstrikeTargeting: boolean;
  weaponLabel: string;
  ammoMag: number;
  ammoReserve: number;
  scoped: boolean;
  ads: boolean;
  hitMarker?: { killed: boolean; headshot: boolean; damage: number } | null;
  multiKill?: { label: string; count: number; age: number } | null;
  bannerPrompt?: string | null;
}

const STREAK_SLOTS: ReadonlyArray<{ id: KillstreakId; key: string; name: string; req: number }> = [
  { id: 'uav', key: '⇧1', name: 'UAV', req: STREAK_UAV_KILLS },
  { id: 'airstrike', key: '⇧2', name: 'STRIKE', req: STREAK_AIRSTRIKE_KILLS },
  { id: 'heli', key: '⇧3', name: 'HELI', req: STREAK_HELI_KILLS },
  { id: 'nuke', key: '⇧4', name: 'NUKE', req: STREAK_NUKE_KILLS },
];

function drawFpsHudOverlay(
  ctx: CanvasRenderingContext2D,
  engine: GameEngine,
  scopeCanvas: HTMLCanvasElement,
  st: FpsHudOverlayState
) {
  ctx.save();
  const topY = BAR_H + 14;

  if (st.scoped) {
    ctx.drawImage(scopeCanvas, 0, 0);
  }

  // Top-Left Score Bar
  ctx.fillStyle = 'rgba(15, 23, 34, 0.88)';
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(22, topY, 245, 34, 4);
  ctx.fill();
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.font = '700 11px "DM Sans", sans-serif';
  ctx.fillStyle = '#60a5fa';
  ctx.fillText('BLUE', 34, topY + 17);
  ctx.font = '700 17px "DM Mono", monospace';
  ctx.fillStyle = '#ffffff';
  ctx.fillText('3', 70, topY + 17);
  ctx.font = '600 11px "DM Mono", monospace';
  ctx.fillStyle = '#64748b';
  ctx.fillText('/ 5', 86, topY + 17);
  ctx.font = '700 17px "DM Mono", monospace';
  ctx.fillStyle = '#ffffff';
  ctx.fillText('2', 114, topY + 17);
  ctx.font = '700 11px "DM Sans", sans-serif';
  ctx.fillStyle = '#f87171';
  ctx.fillText('RED', 132, topY + 17);
  ctx.font = '700 12px "DM Mono", monospace';
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText('· 11:42 · CTF', 164, topY + 17);

  // Top-Middle Killstreak Counter
  const ksBg =
    st.streakCount >= STREAK_NUKE_KILLS
      ? 'rgba(76, 5, 25, 0.94)'
      : st.streakCount >= STREAK_HELI_KILLS
        ? 'rgba(69, 10, 10, 0.92)'
        : st.streakCount >= STREAK_AIRSTRIKE_KILLS
          ? 'rgba(69, 26, 3, 0.92)'
          : st.streakCount >= STREAK_UAV_KILLS
            ? 'rgba(8, 47, 73, 0.92)'
            : 'rgba(15, 23, 34, 0.90)';
  const ksBorder =
    st.streakCount >= STREAK_NUKE_KILLS
      ? 'rgba(251, 113, 133, 0.9)'
      : st.streakCount >= STREAK_HELI_KILLS
        ? 'rgba(248, 113, 113, 0.8)'
        : st.streakCount >= STREAK_AIRSTRIKE_KILLS
          ? 'rgba(251, 191, 36, 0.78)'
          : st.streakCount >= STREAK_UAV_KILLS
            ? 'rgba(56, 189, 248, 0.75)'
            : 'rgba(100, 116, 139, 0.45)';
  const ksW = 148;
  const ksX = WIDTH / 2 - ksW / 2;
  ctx.fillStyle = ksBg;
  ctx.strokeStyle = ksBorder;
  ctx.beginPath();
  ctx.roundRect(ksX, topY, ksW, 34, 4);
  ctx.fill();
  ctx.stroke();

  ctx.font = '700 10px "DM Mono", monospace';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText('KILLSTREAK', ksX + 16, topY + 17);
  ctx.font = '700 19px "DM Mono", monospace';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(String(st.streakCount), ksX + 112, topY + 17);

  // Left-Side Vertical Killstreak Action Bar (Shift+1..4)
  const barStartY = HEIGHT / 2 - (STREAK_SLOTS.length * 64) / 2;
  for (let idx = 0; idx < STREAK_SLOTS.length; idx++) {
    const slot = STREAK_SLOTS[idx];
    const sy = barStartY + idx * 66;
    const sx = 18;
    const w = 62;
    const h = 58;
    const unlocked = st.unlocked.includes(slot.id);
    const used = st.used.includes(slot.id);
    const active =
      (slot.id === 'uav' && st.uavActive) ||
      (slot.id === 'airstrike' && st.airstrikeTargeting);
    const ready = unlocked && !used;
    const pct = used ? 1 : clamp01(st.streakCount / slot.req);

    ctx.fillStyle = active
      ? 'rgba(245, 158, 11, 0.28)'
      : ready
        ? slot.id === 'nuke'
          ? 'rgba(56, 14, 28, 0.94)'
          : 'rgba(16, 33, 49, 0.94)'
        : used
          ? 'rgba(11, 17, 25, 0.68)'
          : 'rgba(15, 23, 34, 0.84)';
    ctx.strokeStyle = active
      ? '#fcd34d'
      : ready
        ? slot.id === 'nuke'
          ? '#fb7185'
          : '#fbbf24'
        : 'rgba(100, 116, 139, 0.4)';
    ctx.lineWidth = ready || active ? 1.6 : 1;
    ctx.beginPath();
    ctx.roundRect(sx, sy, w, h, 4);
    ctx.fill();
    ctx.stroke();

    if (!used && pct > 0) {
      ctx.fillStyle = ready
        ? slot.id === 'nuke'
          ? 'rgba(244, 63, 94, 0.25)'
          : 'rgba(251, 191, 36, 0.22)'
        : 'rgba(56, 189, 248, 0.2)';
      ctx.fillRect(sx + 1, sy + h - h * pct, w - 2, h * pct);
    }

    ctx.font = '700 9px "DM Mono", monospace';
    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'left';
    ctx.fillText(slot.key, sx + 6, sy + 11);
    ctx.textAlign = 'right';
    ctx.fillText(used ? '✓' : String(slot.req), sx + w - 6, sy + 11);

    ctx.textAlign = 'center';
    ctx.font = '700 10px "DM Sans", sans-serif';
    ctx.fillStyle = ready || active ? '#fef3c7' : used ? '#64748b' : '#e2e8f0';
    ctx.fillText(slot.name, sx + w / 2, sy + 42);
    ctx.textAlign = 'left';
  }

  // Top-Right Minimap Radar
  const mmW = 132;
  const mmH = Math.round(mmW * (MAP_Z / MAP_X));
  const mmX = WIDTH - mmW - 22;
  const mmY = topY;
  ctx.fillStyle = 'rgba(15, 23, 34, 0.88)';
  ctx.strokeStyle = st.uavActive ? 'rgba(56, 189, 248, 0.8)' : 'rgba(100, 116, 139, 0.45)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(mmX - 4, mmY - 4, mmW + 8, mmH + 8, 4);
  ctx.fill();
  ctx.stroke();

  if (engine.minimapCanvas) {
    ctx.drawImage(engine.minimapCanvas, mmX, mmY, mmW, mmH);
  }
  const players = engine.getTrailerSceneData().players;
  const scaleX = mmW / MAP_X;
  const scaleZ = mmH / MAP_Z;
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (!p.alive) continue;
    if (p.team !== 'blue' && !st.uavActive) continue;
    ctx.fillStyle = p.team === 'blue' ? '#60a5fa' : '#ef4444';
    ctx.beginPath();
    ctx.arc(mmX + p.x * scaleX, mmY + p.z * scaleZ, p.team === 'blue' ? 2.5 : 3.0, 0, Math.PI * 2);
    ctx.fill();
  }
  if (st.uavActive) {
    ctx.fillStyle = 'rgba(14, 165, 233, 0.92)';
    ctx.fillRect(mmX - 4, mmY - 4, 34, 15);
    ctx.font = '800 9px "DM Mono", monospace';
    ctx.fillStyle = '#04121f';
    ctx.fillText('UAV', mmX + 4, mmY + 4);
  }

  // Bottom-Right Ammo Plate
  ctx.fillStyle = 'rgba(15, 23, 34, 0.88)';
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
  ctx.beginPath();
  ctx.roundRect(WIDTH - 178, HEIGHT - BAR_H - 64, 156, 52, 4);
  ctx.fill();
  ctx.stroke();
  ctx.font = '600 10px "DM Sans", sans-serif';
  ctx.fillStyle = '#94a3b8';
  ctx.textAlign = 'right';
  ctx.fillText(st.weaponLabel, WIDTH - 32, HEIGHT - BAR_H - 48);
  ctx.font = '700 22px "DM Mono", monospace';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`${st.ammoMag} / ${st.ammoReserve}`, WIDTH - 32, HEIGHT - BAR_H - 25);

  // Bottom-Left Health Plate
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(15, 23, 34, 0.88)';
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
  ctx.beginPath();
  ctx.roundRect(22, HEIGHT - BAR_H - 64, 174, 52, 4);
  ctx.fill();
  ctx.stroke();
  ctx.font = '600 11px "DM Sans", sans-serif';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText('HEALTH', 34, HEIGHT - BAR_H - 47);
  ctx.font = '700 19px "DM Mono", monospace';
  ctx.fillStyle = '#ffffff';
  ctx.fillText('100', 148, HEIGHT - BAR_H - 47);
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(34, HEIGHT - BAR_H - 30, 150, 7);
  ctx.fillStyle = '#10b981';
  ctx.fillRect(34, HEIGHT - BAR_H - 30, 150, 7);

  // Crosshair
  if (!st.scoped) {
    const cx = WIDTH / 2;
    const cy = HEIGHT / 2;
    const gap = st.ads ? 3 : 8;
    ctx.strokeStyle = st.ads ? 'rgba(248, 113, 113, 0.95)' : 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 2;
    if (st.ads) {
      ctx.fillStyle = '#f87171';
      ctx.beginPath();
      ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(cx, cy - gap - 9);
      ctx.lineTo(cx, cy - gap);
      ctx.moveTo(cx, cy + gap);
      ctx.lineTo(cx, cy + gap + 9);
      ctx.moveTo(cx - gap - 9, cy);
      ctx.lineTo(cx - gap, cy);
      ctx.moveTo(cx + gap, cy);
      ctx.lineTo(cx + gap + 9, cy);
      ctx.stroke();
    }
  }

  // Crisp Hitmarker X + Damage Popup
  if (st.hitMarker) {
    const cx = WIDTH / 2;
    const cy = HEIGHT / 2;
    ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy - 6);
    ctx.lineTo(cx - 14, cy - 14);
    ctx.moveTo(cx + 6, cy - 6);
    ctx.lineTo(cx + 14, cy - 14);
    ctx.moveTo(cx - 6, cy + 6);
    ctx.lineTo(cx - 14, cy + 14);
    ctx.moveTo(cx + 6, cy + 6);
    ctx.lineTo(cx + 14, cy + 14);
    ctx.stroke();

    ctx.strokeStyle = st.hitMarker.killed ? '#ef4444' : st.hitMarker.headshot ? '#facc15' : '#ffffff';
    ctx.lineWidth = 2.6;
    ctx.stroke();

    ctx.font = '800 12px "DM Mono", monospace';
    ctx.fillStyle = st.hitMarker.killed ? '#f87171' : st.hitMarker.headshot ? '#fde047' : '#ffffff';
    ctx.fillText(
      st.hitMarker.killed ? (st.hitMarker.headshot ? 'HEADSHOT KILL' : 'KILL') : `-${st.hitMarker.damage}`,
      cx + 18,
      cy + 20
    );
  }

  // Multi-Kill Banner
  if (st.multiKill && st.multiKill.age < 1.7) {
    const pop = Math.min(1, st.multiKill.age / 0.14);
    const fade = st.multiKill.age > 1.25 ? 1 - (st.multiKill.age - 1.25) / 0.45 : 1;
    ctx.save();
    ctx.globalAlpha = clamp01(fade);
    ctx.translate(WIDTH / 2, topY + 62);
    ctx.scale(lerp(1.3, 1.0, pop), lerp(1.3, 1.0, pop));
    ctx.textAlign = 'center';
    ctx.font = '900 italic 48px "Oswald", "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.strokeStyle = 'rgba(10, 12, 16, 0.92)';
    ctx.lineWidth = 5;
    ctx.strokeText(st.multiKill.label, 0, 0);
    ctx.fillStyle =
      st.multiKill.count >= 7
        ? '#ef4444'
        : st.multiKill.count >= 5
          ? '#fb923c'
          : st.multiKill.count >= 3
            ? '#fcd34d'
            : '#fef08a';
    ctx.fillText(st.multiKill.label, 0, 0);
    ctx.restore();
  }

  if (st.bannerPrompt) {
    ctx.fillStyle = 'rgba(69, 26, 3, 0.92)';
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.78)';
    ctx.beginPath();
    ctx.roundRect(WIDTH / 2 - 145, HEIGHT / 2 + 34, 290, 26, 4);
    ctx.fill();
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.font = '700 11px "DM Mono", monospace';
    ctx.fillStyle = '#fde68a';
    ctx.fillText(st.bannerPrompt, WIDTH / 2, HEIGHT / 2 + 47);
  }

  ctx.restore();
}

function drawNukeIncomingBanner(ctx: CanvasRenderingContext2D, secondsLeft: number, callerName: string) {
  ctx.save();
  const w = 410;
  const h = 68;
  const x = WIDTH / 2 - w / 2;
  const y = BAR_H + 18;
  const pct = clamp01(secondsLeft / 5.2);

  ctx.fillStyle = 'rgba(33, 9, 12, 0.95)';
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.92)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 6);
  ctx.fill();
  ctx.stroke();

  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.font = '900 22px "Oswald", "Barlow Condensed", "Arial Narrow", sans-serif';
  ctx.fillStyle = '#fde68a';
  ctx.fillText('☢  TACTICAL NUKE INCOMING', x + 16, y + 10);

  ctx.font = '600 11px "DM Mono", monospace';
  ctx.fillStyle = '#fecdd3';
  ctx.fillText(`LAUNCHED BY ${callerName.toUpperCase()} · DETONATING AT CENTER`, x + 16, y + 36);

  ctx.textAlign = 'right';
  ctx.font = '900 24px "DM Mono", monospace';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`${secondsLeft.toFixed(1)}s`, x + w - 16, y + 12);

  ctx.fillStyle = 'rgba(0,0,0,0.7)';
  ctx.fillRect(x + 16, y + 53, w - 32, 7);
  ctx.fillStyle = '#f97316';
  ctx.fillRect(x + 16, y + 53, (w - 32) * pct, 7);
  ctx.restore();
}

export interface TrailerHandle {
  cancel: () => void;
}

interface WarActor {
  id: string;
  name: string;
  team: TeamId;
  weapon: WeaponId;
  base: Vec3;
  x: number;
  y: number;
  z: number;
  yaw: number;
  alive: boolean;
  diedAt: number;
  crouching: boolean;
  moving: boolean;
  strafeAmp: number;
  strafeFreq: number;
  phase: number;
  lastShotAt: number;
}

export function startCinematicTrailerRecording(
  engine: GameEngine,
  onProgress: (p: TrailerProgress) => void,
  onFinished?: () => void,
  previewTarget?: HTMLCanvasElement | (() => HTMLCanvasElement | null) | null
): TrailerHandle {
  let cancelled = false;

  const getPreviewCanvas = (): HTMLCanvasElement | null => {
    if (!previewTarget) return null;
    return typeof previewTarget === 'function' ? previewTarget() : previewTarget;
  };

  const probeWebCodecs = async (): Promise<{ muxCodec: 'avc' | 'vp9'; config: VideoEncoderConfig } | null> => {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
    const trials: Array<{ muxCodec: 'avc' | 'vp9'; codec: string }> = [
      { muxCodec: 'avc', codec: 'avc1.4d002a' },
      { muxCodec: 'avc', codec: 'avc1.64002a' },
      { muxCodec: 'avc', codec: 'avc1.42001f' },
      { muxCodec: 'avc', codec: 'avc1.42E01E' },
      { muxCodec: 'vp9', codec: 'vp09.00.31.08' },
      { muxCodec: 'vp9', codec: 'vp09.00.10.08' },
    ];
    for (const hw of ['prefer-hardware', 'no-preference'] as const) {
      for (const tr of trials) {
        const cfg: VideoEncoderConfig = {
          codec: tr.codec,
          width: WIDTH,
          height: HEIGHT,
          bitrate: 9_500_000,
          framerate: CAPTURE_FPS,
          hardwareAcceleration: hw,
          latencyMode: 'quality',
        };
        try {
          const res = await VideoEncoder.isConfigSupported(cfg);
          if (res.supported && res.config) {
            return { muxCodec: tr.muxCodec, config: res.config };
          }
        } catch {
          // continue probing
        }
      }
    }
    return null;
  };

  let recorder: MediaRecorder | null = null;
  let manualRenderActive = false;

  const compCanvas = document.createElement('canvas');
  compCanvas.width = WIDTH;
  compCanvas.height = HEIGHT;
  const ctx = compCanvas.getContext('2d', { alpha: false })!;

  const vignetteGrad = ctx.createRadialGradient(
    WIDTH / 2,
    HEIGHT / 2,
    HEIGHT * 0.32,
    WIDTH / 2,
    HEIGHT / 2,
    WIDTH * 0.64
  );
  vignetteGrad.addColorStop(0, 'rgba(0,0,0,0)');
  vignetteGrad.addColorStop(1, 'rgba(5,9,15,0.44)');

  const captionGrad = ctx.createLinearGradient(0, 0, 590, 0);
  captionGrad.addColorStop(0, 'rgba(8, 13, 22, 0.84)');
  captionGrad.addColorStop(1, 'rgba(8, 13, 22, 0)');

  const sniperScopeCanvas = buildSniperScopeCanvas();

  const drawCaptionFast = (
    eyebrow: string,
    title: string,
    alpha: number,
    slideOffset: number,
    accentColor = '#3b82f6'
  ) => {
    if (alpha <= 0.01) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    const x = 58 - slideOffset * 20;
    const y = HEIGHT - BAR_H - 76;

    ctx.fillStyle = accentColor;
    ctx.fillRect(x, y - 2, 5, 52);

    ctx.save();
    ctx.translate(x + 5, 0);
    ctx.fillStyle = captionGrad;
    ctx.fillRect(0, y - 8, 590, 66);
    ctx.restore();

    ctx.font = '700 13px "DM Mono", monospace';
    ctx.fillStyle = accentColor === '#ef4444' ? '#fda4af' : accentColor === '#f59e0b' ? '#fde68a' : '#93c5fd';
    ctx.textBaseline = 'top';
    ctx.fillText(eyebrow.toUpperCase(), x + 20, y);

    ctx.font = '800 34px "Oswald", "Barlow Condensed", "Arial Narrow", sans-serif';
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillText(title.toUpperCase(), x + 22, y + 20);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(title.toUpperCase(), x + 20, y + 18);
    ctx.restore();
  };

  // Scout unobstructed open combat lanes on the currently loaded map BEFORE starting capture
  const { uavLane, airstrikeLane, heliLane, nukeLane, strikeSpot } = scoutWalkLanes(engine);

  const laneDir = (lane: WalkLane) => {
    const dx = lane.lookX - lane.ex;
    const dz = lane.lookZ - lane.ez;
    const len = Math.hypot(dx, dz) || 1;
    return { x: dx / len, z: dz / len };
  };

  const uavDir = laneDir(uavLane);
  const airDir = laneDir(airstrikeLane);
  const heliDir = laneDir(heliLane);
  const nukeDir = laneDir(nukeLane);

  const uavEndEye: Vec3 = { x: uavLane.ex, y: uavLane.avgY + 1.62, z: uavLane.ez };
  const airEndEye: Vec3 = { x: airstrikeLane.ex, y: airstrikeLane.avgY + 1.62, z: airstrikeLane.ez };
  const heliEndEye: Vec3 = { x: heliLane.ex, y: heliLane.avgY + 1.62, z: heliLane.ez };
  const nukeEndEye: Vec3 = { x: nukeLane.ex, y: nukeLane.avgY + 1.62, z: nukeLane.ez };

  // Build grounded staged War Squad soldiers across EVERY act so bullets hit REAL characters at war!
  const makeActor = (
    id: string,
    name: string,
    team: TeamId,
    weapon: WeaponId,
    base: Vec3,
    yaw: number,
    strafeAmp = 1.6,
    strafeFreq = 1.8,
    phase = 0
  ): WarActor => ({
    id,
    name,
    team,
    weapon,
    base,
    x: base.x,
    y: base.y,
    z: base.z,
    yaw,
    alive: true,
    diedAt: -999,
    crouching: false,
    moving: strafeAmp > 0.2,
    strafeAmp,
    strafeFreq,
    phase,
    lastShotAt: -999,
  });

  const actors: Record<string, WarActor> = {
    // Blue Allied Squad pushing alongside battlegrounds (real squadmates fighting enemy squads!)
    b_flank1: makeActor('b_flank1', 'ViperSix', 'blue', 'rifle', placeLineOfSightCombatant(engine, uavEndEye, uavDir.x, uavDir.z, 7, -4.5, uavLane.avgY), 0, 1.0, 1.8, 0.2),
    b_flank2: makeActor('b_flank2', 'IronHawk', 'blue', 'smg', placeLineOfSightCombatant(engine, heliEndEye, heliDir.x, heliDir.z, 7, 4.5, heliLane.avgY), 0, 1.2, 2.1, 1.1),
    b_mid1: makeActor('b_mid1', 'Nomad', 'blue', 'rifle', findGroundedSpot(engine, MAP_X / 2 - 14, MAP_Z / 2 - 7, uavLane.avgY), 0, 1.6, 1.5, 0.5),
    b_mid2: makeActor('b_mid2', 'Rook', 'blue', 'shotgun', findGroundedSpot(engine, MAP_X / 2 - 12, MAP_Z / 2 + 7, uavLane.avgY), 0, 1.5, 1.7, 2.0),
    b_mid3: makeActor('b_mid3', 'Ward', 'blue', 'smg', findGroundedSpot(engine, strikeSpot.x - 16, strikeSpot.z + 5, strikeSpot.y), 0, 1.4, 1.9, 1.4),

    // Act 2 (UAV Act): 3 Red Enemy Soldiers clearly visible across entire uavLane walk
    r_uav1: makeActor('r_uav1', 'Kestrel', 'green', 'rifle', findWalkVisibleTarget(engine, uavLane, [0.05, 0.2, 0.36], 15, -1.8), Math.PI, 1.1, 1.8, 0.4),
    r_uav2: makeActor('r_uav2', 'Graves', 'green', 'smg', findWalkVisibleTarget(engine, uavLane, [0.35, 0.52, 0.68], 16, 1.8), Math.PI, 1.2, 2.0, 1.4),
    r_uav3: makeActor('r_uav3', 'Talon', 'green', 'rifle', findWalkVisibleTarget(engine, uavLane, [0.65, 0.82, 0.96], 16, -0.4), Math.PI, 1.0, 1.7, 2.2),

    // Act 3 (Airstrike Act): Sniper target, Shotgun flanker, & 3 cluster targets — 100% tree-free sightlines!
    r_air1: makeActor('r_air1', 'Widow', 'green', 'sniper', findWalkVisibleTarget(engine, airstrikeLane, [0.05, 0.25, 0.48], 20, -1.2), Math.PI, 0.8, 1.3, 0.3),
    r_air2: makeActor('r_air2', 'Breach', 'green', 'shotgun', findWalkVisibleTarget(engine, airstrikeLane, [0.5, 0.72, 0.92], 12, 1.4), Math.PI, 1.2, 2.0, 1.7),
    r_cl1: makeActor('r_cl1', 'Dagger', 'green', 'rifle', findGroundedSpot(engine, strikeSpot.x - 2.6, strikeSpot.z - 2.0, strikeSpot.y), Math.PI, 1.1, 1.5, 0.1),
    r_cl2: makeActor('r_cl2', 'Specter', 'green', 'smg', findGroundedSpot(engine, strikeSpot.x + 1.8, strikeSpot.z + 2.2, strikeSpot.y), Math.PI, 1.2, 1.8, 1.3),
    r_cl3: makeActor('r_cl3', 'Wraith', 'green', 'rifle', findGroundedSpot(engine, strikeSpot.x + 3.0, strikeSpot.z - 1.4, strikeSpot.y), Math.PI, 1.0, 1.5, 2.5),

    // Act 4 (Heli Act): 3 SMG firefight enemy soldiers — verified visible from walk start to kill!
    r_hel1: makeActor('r_hel1', 'Fang', 'green', 'smg', findWalkVisibleTarget(engine, heliLane, [0.05, 0.2, 0.34], 13, -1.8), Math.PI, 1.2, 2.0, 0.6),
    r_hel2: makeActor('r_hel2', 'Vortex', 'green', 'rifle', findWalkVisibleTarget(engine, heliLane, [0.34, 0.5, 0.66], 15, 1.8), Math.PI, 1.2, 1.9, 1.9),
    r_hel3: makeActor('r_hel3', 'Havoc', 'green', 'shotgun', findWalkVisibleTarget(engine, heliLane, [0.65, 0.82, 0.96], 14, -0.4), Math.PI, 1.1, 2.0, 2.8),

    // Act 5 (Nuke Act): Final 2 defenders clearly ahead of nukeLane
    r_nuk1: makeActor('r_nuk1', 'Titan', 'green', 'rifle', findWalkVisibleTarget(engine, nukeLane, [0.05, 0.28, 0.48], 15, -1.6), Math.PI, 1.1, 1.8, 0.8),
    r_nuk2: makeActor('r_nuk2', 'Apex', 'green', 'smg', findWalkVisibleTarget(engine, nukeLane, [0.46, 0.7, 0.94], 15, 1.6), Math.PI, 1.2, 2.0, 2.1),
  };

  const actorList = Object.values(actors);
  const blueActors = actorList.filter((a) => a.team === 'blue');
  const greenActors = actorList.filter((a) => a.team === 'green');

  engine.setTrailerCaptureMode(true);

  const cleanupEngine = () => {
    engine.setTrailerManualRender(false);
    engine.setPreRenderHook(null);
    engine.setPostRenderHook(null);
    engine.setCinematicCamera(null);
    engine.setTrailerViewmodel(null);
    engine.setTrailerUavOverlay(false);
    engine.clearTrailerAircraft();
    engine.setTrailerCaptureMode(false);
  };

  const cancel = () => {
    cancelled = true;
    try {
      if (recorder && recorder.state !== 'inactive') recorder.stop();
    } catch {
      // ignore
    }
    cleanupEngine();
    onFinished?.();
  };

  let startTime = performance.now();
  let lastTickTime = startTime;
  let stopped = false;
  let lastProgressAt = 0;
  let lastPreviewAt = 0;
  let lastProgressLabel = '';

  const center = { x: MAP_X / 2, z: MAP_Z / 2 };
  const heliPos: Vec3 = { x: heliLane.ex + 16, y: 25, z: heliLane.ez - 14 };
  const uavPos: Vec3 = { x: uavLane.ex, y: 36, z: uavLane.ez };
  const jetPos: Vec3 = { x: strikeSpot.x - 105, y: 30, z: strikeSpot.z - 5 };

  let currentStandY = uavLane.avgY;
  let currentActKey = '';
  const smoothLook: Vec3 = { x: uavLane.lookX, y: uavLane.avgY + 1.4, z: uavLane.lookZ };
  let recoilKick = 0;

  let lastFpsShotAt = -99;
  let lastHeliShotAt = -99;
  let bombsFired = 0;
  let nukeSpawned = false;
  let nukeDetonated = false;
  const triggeredKills = new Set<string>();

  let frameT = 0;
  let frameElapsed = 0;
  let frameShotLabel = 'Intro · Ironspade';
  let frameFadeToBlack = 1;
  let frameHud: FpsHudOverlayState | null = null;
  let frameNukeBanner: number | null = null;
  let frameNukeFlashAlpha = 0;

  const killActorOnce = (id: string, burstAtKill = true) => {
    const a = actors[id];
    if (!a || triggeredKills.has(id)) return;
    triggeredKills.add(id);
    a.alive = false;
    a.diedAt = frameT;
    if (burstAtKill) {
      engine.triggerTrailerKillBurst(a.x, a.y, a.z);
    }
  };

  const pickNearestOpponent = (a: WarActor): WarActor | null => {
    const pool = a.team === 'blue' ? greenActors : blueActors;
    let best: WarActor | null = null;
    let bestDist = Infinity;
    for (const opp of pool) {
      if (!opp.alive) continue;
      const d = Math.hypot(opp.x - a.x, opp.z - a.z);
      if (d < bestDist) {
        bestDist = d;
        best = opp;
      }
    }
    return best;
  };

  const stepActors = (t: number, dt: number, isFpsAct: boolean, activeFpsLaneCenter: Vec3 | null) => {
    for (const a of actorList) {
      if (a.alive) {
        const s = Math.sin(t * a.strafeFreq + a.phase) * a.strafeAmp;
        const c = Math.cos(t * (a.strafeFreq * 0.7) + a.phase) * (a.strafeAmp * 0.45);
        const nx = a.base.x + s;
        const nz = a.base.z + c;
        const fy = findOpenFloorY(engine, nx, nz);
        a.x = nx;
        a.z = nz;
        a.y = fy !== null ? fy : a.base.y;
        a.moving = Math.abs(Math.cos(t * a.strafeFreq + a.phase)) > 0.15;
        a.crouching = a.team === 'green' && Math.sin(t * 2.2 + a.phase) > 0.72;

        // Every grounded soldier faces another grounded soldier (or active FPS lane opponent on foot) — NEVER a sky camera!
        const opponent = pickNearestOpponent(a);
        const aimSpot: Vec3 =
          isFpsAct && activeFpsLaneCenter && a.team === 'green' && Math.hypot(a.x - activeFpsLaneCenter.x, a.z - activeFpsLaneCenter.z) < 28
            ? activeFpsLaneCenter
            : opponent
              ? { x: opponent.x, y: opponent.y + 1.32, z: opponent.z }
              : { x: MAP_X / 2, y: a.y + 1.32, z: MAP_Z / 2 };

        a.yaw = Math.atan2(a.x - aimSpot.x, a.z - aimSpot.z);

        // Only fire at visible nearby grounded opposing soldiers — never skyward toward cinematic cameras!
        const shootInterval = a.weapon === 'smg' ? 0.36 : 0.65;
        if (t > 1.0 && opponent && t - a.lastShotAt > shootInterval + ((a.phase * 0.19) % 0.25)) {
          const distToTarget = Math.hypot(aimSpot.x - a.x, aimSpot.z - a.z);
          if (distToTarget > 3.5 && distToTarget < 34) {
            a.lastShotAt = t;
            const muzzle: Vec3 = {
              x: a.x - Math.sin(a.yaw) * 0.7,
              y: a.y + (a.crouching ? 1.05 : 1.38),
              z: a.z - Math.cos(a.yaw) * 0.7,
            };
            // Slight lateral scatter near ground opponent so bullets fly visibly between soldiers, not into camera lens
            const lateralMiss = Math.sin(t * 17 + a.phase) * 1.4;
            const rx = -Math.cos(a.yaw);
            const rz = Math.sin(a.yaw);
            const rawTarget: Vec3 = {
              x: aimSpot.x + rx * lateralMiss,
              y: Math.max(WATER_Y + 0.6, aimSpot.y + Math.cos(t * 13 + a.phase) * 0.35),
              z: aimSpot.z + rz * lateralMiss,
            };
            const dx = rawTarget.x - muzzle.x;
            const dy = rawTarget.y - muzzle.y;
            const dz = rawTarget.z - muzzle.z;
            const d = Math.hypot(dx, dy, dz) || 1;
            const dir = { x: dx / d, y: dy / d, z: dz / d };
            const vHit = engine.world.raycast(muzzle, dir, d);
            // Skip firing if blocked immediately by cover/trees right in front of the soldier
            if (!vHit.hit || vHit.distance >= Math.min(d * 0.75, 8)) {
              const clampedDist = vHit.hit ? vHit.distance : d;
              const endPos: Vec3 = {
                x: muzzle.x + dir.x * clampedDist,
                y: muzzle.y + dir.y * clampedDist,
                z: muzzle.z + dir.z * clampedDist,
              };
              engine.spawnTracer(muzzle, endPos, a.team, a.weapon, 'trailer');
            }
          }
        }
      }
    }

    // Revive cluster squad right before Jet Carpet Bombing so airstrike clears a live squad
    if (t >= 39.0 && t < 39.1) {
      actors.r_cl1.alive = true;
      actors.r_cl2.alive = true;
      actors.r_cl3.alive = true;
    }

    engine.syncTrailerActors(
      actorList.map((a) => ({
        id: a.id,
        name: a.name,
        team: a.team,
        weapon: a.weapon,
        x: a.x,
        y: a.y,
        z: a.z,
        yaw: a.yaw,
        alive: a.alive,
        crouching: a.crouching,
        moving: a.moving,
        visible: true,
      })),
      dt
    );
  };

  const updateFpsAim = (
    actKey: string,
    lane: WalkLane,
    uWalk: number,
    dt: number,
    targetActor: WarActor | null,
    fixedLookTarget?: Vec3,
    lookSky = false
  ): { camPos: Vec3; camLook: Vec3 } => {
    if (currentActKey !== actKey) {
      currentActKey = actKey;
      currentStandY = lane.avgY;
      smoothLook.x = targetActor ? targetActor.x : lane.lookX;
      smoothLook.y = targetActor ? targetActor.y + 1.38 : lane.avgY + 1.4;
      smoothLook.z = targetActor ? targetActor.z : lane.lookZ;
      recoilKick = 0;
    }

    const walk = sampleWalkPos(engine, lane, uWalk, currentStandY);
    currentStandY = walk.standY;
    const bob = Math.sin(frameT * 9.5) * 0.042;
    const camPos: Vec3 = { x: walk.x, y: walk.eyeY + bob, z: walk.z };

    let desiredX = lane.lookX;
    let desiredY = walk.eyeY - 0.05;
    let desiredZ = lane.lookZ;

    if (fixedLookTarget) {
      desiredX = fixedLookTarget.x;
      desiredY = fixedLookTarget.y;
      desiredZ = fixedLookTarget.z;
    } else if (lookSky) {
      desiredX = walk.x + (lane.lookX - walk.x) * 0.65;
      desiredY = walk.eyeY + 11.5;
      desiredZ = walk.z + (lane.lookZ - walk.z) * 0.65;
    } else if (targetActor) {
      desiredX = targetActor.x;
      desiredY = targetActor.y + (targetActor.crouching ? 1.05 : 1.42);
      desiredZ = targetActor.z;
    }

    const damp = 1 - Math.exp(-9.5 * dt);
    smoothLook.x = lerp(smoothLook.x, desiredX, damp);
    smoothLook.y = lerp(smoothLook.y, desiredY, damp);
    smoothLook.z = lerp(smoothLook.z, desiredZ, damp);
    recoilKick = Math.max(0, recoilKick - dt * 2.8);

    return {
      camPos,
      camLook: { x: smoothLook.x, y: smoothLook.y + recoilKick * 0.35, z: smoothLook.z },
    };
  };

  const fireFpsTracerAt = (camPos: Vec3, camLook: Vec3, weapon: WeaponId, hitActor: WarActor | null) => {
    recoilKick = Math.min(0.65, recoilKick + (weapon === 'sniper' ? 0.55 : weapon === 'shotgun' ? 0.48 : 0.17));
    const dx = camLook.x - camPos.x;
    const dy = camLook.y - camPos.y;
    const dz = camLook.z - camPos.z;
    const len = Math.hypot(dx, dy, dz) || 1;
    const dir = { x: dx / len, y: dy / len, z: dz / len };
    const rx = -dir.z;
    const rz = dir.x;
    const muzzle: Vec3 = {
      x: camPos.x + dir.x * 0.5 + rx * 0.18,
      y: camPos.y - 0.14,
      z: camPos.z + dir.z * 0.5 + rz * 0.18,
    };

    const hitPos: Vec3 = hitActor
      ? { x: hitActor.x, y: hitActor.y + (hitActor.crouching ? 1.0 : 1.38), z: hitActor.z }
      : { x: camPos.x + dir.x * 40, y: camPos.y + dir.y * 40, z: camPos.z + dir.z * 40 };

    if (weapon === 'shotgun') {
      const spreadOffsets = [-0.45, -0.2, 0, 0.22, 0.45];
      for (let i = 0; i < spreadOffsets.length; i++) {
        const s = spreadOffsets[i];
        engine.spawnTracer(
          muzzle,
          { x: hitPos.x + rx * s, y: hitPos.y + (i - 2) * 0.14, z: hitPos.z + rz * s },
          'blue',
          weapon,
          'trailer'
        );
      }
    } else {
      engine.spawnTracer(muzzle, hitPos, 'blue', weapon, 'trailer');
    }
    if (hitActor) {
      engine.triggerTrailerHitSpark(hitPos.x, hitPos.y, hitPos.z, 0xef4444);
    }
  };

  let fixedStepT: number | null = null;
  let fixedStepDt: number | null = null;

  const preRender = () => {
    if (cancelled || stopped) return;
    let dt: number;
    if (fixedStepT !== null && fixedStepDt !== null) {
      dt = fixedStepDt;
      frameElapsed = fixedStepT;
      frameT = Math.min(DURATION_SEC, fixedStepT);
    } else {
      const now = performance.now();
      dt = Math.min(0.05, Math.max(0.001, (now - lastTickTime) / 1000));
      lastTickTime = now;
      frameElapsed = (now - startTime) / 1000;
      frameT = Math.min(DURATION_SEC, frameElapsed);
    }
    const t = frameT;
    const elapsed = frameElapsed;

    // 1. UAV Recon Drone
    const uavActive = t >= 17.6 && t <= 26.2;
    const uavAng = elapsed * 0.65;
    uavPos.x = lerp(uavLane.lookX, center.x, 0.4) + Math.cos(uavAng) * 24;
    uavPos.z = lerp(uavLane.lookZ, center.z, 0.4) + Math.sin(uavAng) * 22;
    uavPos.y = 33 + Math.sin(elapsed * 1.4) * 1.2;
    engine.updateTrailerUav(uavPos.x, uavPos.y, uavPos.z, -uavAng + Math.PI, uavActive);
    engine.setTrailerUavOverlay(uavActive);

    // 2. Airstrike Jet
    const jetActive = t >= 38.6 && t <= 46.5;
    if (jetActive) {
      const jt = (t - 38.6) / 7.9;
      jetPos.x = lerp(strikeSpot.x - 105, strikeSpot.x + 105, jt);
      jetPos.y = strikeSpot.y + 22;
      jetPos.z = strikeSpot.z - 4 + jt * 6;
      engine.updateTrailerJet(jetPos.x, jetPos.y, jetPos.z, Math.PI / 2 - 0.05, true);
    } else {
      engine.updateTrailerJet(jetPos.x, jetPos.y, jetPos.z, Math.PI / 2, false);
    }

    // 3. Attack Helicopter
    const heliActive = t >= 55.0 && t <= 64.6;
    const heliAngle = elapsed * 0.58 + 0.4;
    const heliPivotX = lerp(heliLane.lookX, center.x, 0.4);
    const heliPivotZ = lerp(heliLane.lookZ, center.z, 0.4);
    heliPos.x = heliPivotX + Math.cos(heliAngle) * 24;
    heliPos.z = heliPivotZ + Math.sin(heliAngle) * 20;
    heliPos.y = 24 + Math.sin(elapsed * 1.3) * 1.2;
    engine.updateTrailerHeli(heliPos.x, heliPos.y, heliPos.z, -heliAngle + Math.PI, heliActive);

    let shotLabel = 'Intro · Ironspade';
    let fadeToBlack = 0;
    let camPos: Vec3 = { x: center.x, y: 20, z: center.z };
    let camLook: Vec3 = { x: center.x, y: 10, z: center.z };
    let camFov = 62;
    frameHud = null;
    frameNukeBanner = null;
    frameNukeFlashAlpha = 0;
    engine.setTrailerViewmodel(null);

    if (t < 3.5) {
      // INTRO OVER LIVE SKIRMISH
      shotLabel = 'Intro · Ironspade';
      const u = t / 3.5;
      camPos = { x: center.x - 42 + u * 16, y: 32 - u * 4, z: center.z + 46 - u * 12 };
      camLook = { x: center.x, y: 10, z: center.z };
      camFov = 56;
      fadeToBlack = Math.max(1 - smoothstep(0, 0.35, t), smoothstep(3.25, 3.5, t));
    } else if (t < 8.5) {
      // ACT 1: ACTIVE WARZONE SWEEP
      shotLabel = 'Cinematic · Voxel Warfare';
      const u = (t - 3.5) / 5.0;
      const ang = lerp(-0.9, 0.45, u);
      const rad = lerp(52, 34, u);
      camPos = { x: center.x + Math.cos(ang) * rad, y: lerp(22, 14, u), z: center.z + Math.sin(ang) * rad };
      camLook = { x: center.x, y: 9.5, z: center.z };
      camFov = 62;
      fadeToBlack = Math.max(1 - smoothstep(3.5, 3.72, t), smoothstep(8.28, 8.5, t));
    } else if (t < 19.5) {
      // ACT 2A: FPS SPADE-14 RIFLE -> KILLS 3 REAL ENEMY SOLDIERS -> RADIO CALL UAV (Shift+1)
      const isRadio = t >= 16.9;
      shotLabel = isRadio ? 'FPS Gameplay · Calling UAV' : 'FPS Gameplay · Spade-14 Rifle';
      const walkU = Math.min(1, (t - 8.5) / 8.4);
      const radioP = isRadio ? (t - 16.9) / 2.6 : 0;
      const activeTarget = t < 11.85 ? actors.r_uav1 : t < 14.35 ? actors.r_uav2 : actors.r_uav3;
      const ads = !isRadio && ((t >= 9.6 && t < 11.9) || (t >= 12.2 && t < 14.4) || (t >= 14.7 && t < 16.7));

      const cam = updateFpsAim('uav', uavLane, walkU, dt, isRadio ? null : activeTarget, undefined, isRadio && t < 18.8);
      camPos = cam.camPos;
      camLook = cam.camLook;
      camFov = ads ? 54 : 74;
      fadeToBlack = Math.max(1 - smoothstep(8.5, 8.7, t), smoothstep(19.28, 19.5, t));

      if (t >= 11.8) killActorOnce('r_uav1');
      if (t >= 14.3) killActorOnce('r_uav2');
      if (t >= 16.6) killActorOnce('r_uav3');

      const recoilPulse = !isRadio && elapsed - lastFpsShotAt < 0.13 ? 1 - (elapsed - lastFpsShotAt) / 0.13 : 0;
      if (!isRadio && t > 9.3 && t < 16.7 && elapsed - lastFpsShotAt > 0.21) {
        lastFpsShotAt = elapsed;
        fireFpsTracerAt(camPos, camLook, 'rifle', activeTarget);
      }

      engine.setTrailerViewmodel({
        item: isRadio ? 'radio' : 'rifle',
        ads,
        recoil: recoilPulse,
        muzzleFlash: !isRadio && elapsed - lastFpsShotAt < 0.055,
        radioProgress: radioP,
      });

      const ks = t < 11.8 ? 0 : t < 14.3 ? 1 : t < 16.6 ? 2 : 3;
      const mk =
        t >= 14.3 && t < 15.8
          ? { label: 'DOUBLE KILL!', count: 2, age: t - 14.3 }
          : t >= 16.6 && t < 18.2
            ? { label: 'TRIPLE KILL!', count: 3, age: t - 16.6 }
            : null;
      const hm =
        (t >= 11.8 && t < 12.25) || (t >= 14.3 && t < 14.75) || (t >= 16.6 && t < 17.15)
          ? { killed: true, headshot: t >= 16.6, damage: 100 }
          : recoilPulse > 0.45
            ? { killed: false, headshot: false, damage: 44 }
            : null;

      frameHud = {
        streakCount: ks,
        unlocked: ks >= 3 ? ['uav'] : [],
        used: t >= 17.6 ? ['uav'] : [],
        uavActive: t >= 17.6,
        airstrikeTargeting: false,
        weaponLabel: isRadio ? 'Tactical Radio' : 'Spade-14 Marksman',
        ammoMag: Math.max(6, 20 - Math.floor((t - 8.5) * 1.4)),
        ammoReserve: 80,
        scoped: false,
        ads,
        hitMarker: hm,
        multiKill: mk,
      };
    } else if (t < 26.0) {
      // ACT 2B: LINKED UAV OVERFLIGHT ABOVE ACTIVE FIGHT
      shotLabel = 'Cinematic · UAV Recon';
      const u = (t - 19.5) / 6.5;
      const ang = uavAng - 0.45 + u * 0.45;
      const px = lerp(uavLane.lookX, center.x, 0.4);
      const pz = lerp(uavLane.lookZ, center.z, 0.4);
      camPos = { x: px + Math.cos(ang) * 34, y: 29 - u * 4, z: pz + Math.sin(ang) * 30 };
      camLook = { x: lerp(uavPos.x, actors.r_cl2.x, 0.55), y: lerp(uavPos.y - 4, actors.r_cl2.y + 1.4, 0.55), z: lerp(uavPos.z, actors.r_cl2.z, 0.55) };
      camFov = 58;
      fadeToBlack = Math.max(1 - smoothstep(19.5, 19.72, t), smoothstep(25.78, 26.0, t));
    } else if (t < 38.5) {
      // ACT 3A: SNIPER + SHOTGUN KILLS -> DESIGNATOR TARGETS ENEMY SQUAD IN OPEN SPOT -> AIRSTRIKE
      const isDesignator = t >= 34.2;
      const isSniper = t < 30.2;
      const scoped = isSniper && t >= 26.8 && t <= 29.9;
      shotLabel = isDesignator ? 'FPS Gameplay · Targeting Airstrike' : 'FPS Gameplay · Sniper & Shotgun';
      const walkU = isDesignator ? 1.0 : Math.min(1, (t - 26.0) / 8.2);
      const targetActor = isDesignator ? null : isSniper ? actors.r_air1 : actors.r_air2;
      const spotLook: Vec3 | undefined = isDesignator
        ? {
            x: strikeSpot.x + Math.sin((t - 34.2) * 1.6) * 1.5,
            y: strikeSpot.y + 0.5,
            z: strikeSpot.z + Math.cos((t - 34.2) * 1.4) * 1.2,
          }
        : undefined;

      const cam = updateFpsAim('air', airstrikeLane, walkU, dt, targetActor, spotLook);
      camPos = cam.camPos;
      camLook = cam.camLook;
      // Smooth scope-in & ADS zoom transitions (just like Marksman!)
      const scopeEase = isSniper ? smoothstep(26.6, 26.95, t) * (1 - smoothstep(29.65, 29.95, t)) : 0;
      const adsShotgun = !isDesignator && !isSniper && t >= 30.8 && t <= 33.7;
      camFov = isDesignator ? 68 : isSniper ? lerp(74, 30, scopeEase) : adsShotgun ? 62 : 74;
      fadeToBlack = Math.max(1 - smoothstep(26.0, 26.22, t), smoothstep(38.28, 38.5, t));

      if (t >= 29.4) killActorOnce('r_air1');
      if (t >= 33.4) killActorOnce('r_air2');

      const recoilPulse = !isDesignator && elapsed - lastFpsShotAt < 0.16 ? 1 - (elapsed - lastFpsShotAt) / 0.16 : 0;
      if (
        !isDesignator &&
        ((isSniper && Math.abs(t - 29.4) < 0.03) ||
          (!isSniper && ((t > 31.3 && t < 31.42) || (t > 33.3 && t < 33.42)) && elapsed - lastFpsShotAt > 0.6))
      ) {
        lastFpsShotAt = elapsed;
        fireFpsTracerAt(camPos, camLook, isSniper ? 'sniper' : 'shotgun', targetActor);
      }

      engine.setTrailerViewmodel({
        item: isDesignator ? 'designator' : isSniper ? 'sniper' : 'shotgun',
        ads: scopeEase > 0.35 || adsShotgun,
        recoil: recoilPulse,
        muzzleFlash: recoilPulse > 0.65,
        targetRingPos: isDesignator ? { x: spotLook!.x, y: strikeSpot.y, z: spotLook!.z } : null,
      });

      const ks = t < 29.4 ? 3 : t < 33.4 ? 4 : 5;
      const mk =
        t >= 29.4 && t < 30.8
          ? { label: 'QUADRA KILL!', count: 4, age: t - 29.4 }
          : t >= 33.4 && t < 34.8
            ? { label: 'PENTA KILL!', count: 5, age: t - 33.4 }
            : null;
      frameHud = {
        streakCount: ks,
        unlocked: ks >= 5 ? ['uav', 'airstrike'] : ['uav'],
        used: t >= 37.5 ? ['uav', 'airstrike'] : ['uav'],
        uavActive: false,
        airstrikeTargeting: isDesignator && t < 37.5,
        weaponLabel: isDesignator ? 'Target Designator' : isSniper ? 'Longshot .50' : 'Breacher-12',
        ammoMag: isSniper ? 4 : 6,
        ammoReserve: 24,
        scoped: scopeEase > 0.55,
        ads: scopeEase > 0.35 || adsShotgun,
        hitMarker:
          (t >= 29.4 && t < 30.0) || (t >= 33.4 && t < 34.0)
            ? { killed: true, headshot: true, damage: 120 }
            : !isSniper && recoilPulse > 0.5
              ? { killed: false, headshot: false, damage: 58 }
              : null,
        multiKill: mk,
        bannerPrompt: isDesignator ? (t < 37.5 ? 'AIRSTRIKE · LMB CALL · RMB CANCEL' : 'AIRSTRIKE INBOUND!') : null,
      };
    } else if (t < 46.5) {
      // ACT 3B: LINKED JET CARPET BOMBING BLASTS CLUSTER SQUAD AT STRIKE SPOT
      shotLabel = 'Cinematic · Jet Airstrike';
      const u = (t - 38.5) / 8.0;
      let shakeX = 0;
      let shakeY = 0;
      if (t >= 40.9 && t <= 44.4) {
        shakeX = Math.sin(t * 53) * 0.52;
        shakeY = Math.cos(t * 47) * 0.52;
      }
      camPos = {
        x: strikeSpot.x + lerp(-26, 20, u) + shakeX,
        y: strikeSpot.y + 11.0 + shakeY,
        z: strikeSpot.z + 32 - u * 6,
      };
      camLook = {
        x: lerp(jetPos.x, strikeSpot.x, 0.72),
        y: lerp(jetPos.y - 3, strikeSpot.y + 2.2, 0.72),
        z: strikeSpot.z,
      };
      camFov = 60;
      fadeToBlack = Math.max(1 - smoothstep(38.5, 38.72, t), smoothstep(46.28, 46.5, t));

      if (t >= 40.9 && bombsFired < 5) {
        const triggerTimes = [40.9, 41.52, 42.14, 42.76, 43.38];
        if (t >= triggerTimes[bombsFired]) {
          const bx = strikeSpot.x - 12 + bombsFired * 6;
          const bz = strikeSpot.z + (bombsFired % 2 === 0 ? -3.0 : 3.0);
          engine.triggerTrailerExplosion(bx, strikeSpot.y, bz);
          if (bombsFired === 1) killActorOnce('r_cl1');
          if (bombsFired === 2) killActorOnce('r_cl2');
          if (bombsFired === 3) killActorOnce('r_cl3');
          bombsFired++;
        }
      }
    } else if (t < 57.5) {
      // ACT 4A: SMG FIREFIGHT -> 9 KILLS -> RADIO PULL-OUT CALL ATTACK HELI (Shift+3)
      const isRadio = t >= 54.1;
      shotLabel = isRadio ? 'FPS Gameplay · Calling Attack Heli' : 'FPS Gameplay · SMG Assault';
      const walkU = Math.min(1, (t - 46.5) / 7.6);
      const radioP = isRadio ? (t - 54.1) / 3.4 : 0;
      const targetActor = t < 49.05 ? actors.r_hel1 : t < 51.45 ? actors.r_hel2 : actors.r_hel3;

      const cam = updateFpsAim('heli', heliLane, walkU, dt, isRadio ? null : targetActor, isRadio ? heliPos : undefined);
      camPos = cam.camPos;
      camLook = cam.camLook;
      camFov = isRadio ? 68 : 74;
      fadeToBlack = Math.max(1 - smoothstep(46.5, 46.72, t), smoothstep(57.28, 57.5, t));

      if (t >= 49.0) killActorOnce('r_hel1');
      if (t >= 51.4) killActorOnce('r_hel2');
      if (t >= 53.8) killActorOnce('r_hel3');

      const recoilPulse = !isRadio && elapsed - lastFpsShotAt < 0.09 ? 1 - (elapsed - lastFpsShotAt) / 0.09 : 0;
      if (!isRadio && t > 47.1 && t < 53.9 && elapsed - lastFpsShotAt > 0.12) {
        lastFpsShotAt = elapsed;
        fireFpsTracerAt(camPos, camLook, 'smg', targetActor);
      }

      engine.setTrailerViewmodel({
        item: isRadio ? 'radio' : 'smg',
        ads: !isRadio && t > 47.8 && t < 53.6,
        recoil: recoilPulse,
        muzzleFlash: !isRadio && recoilPulse > 0.45,
        radioProgress: radioP,
      });

      const ks = t < 49.0 ? 6 : t < 51.4 ? 7 : t < 53.8 ? 8 : 9;
      frameHud = {
        streakCount: ks,
        unlocked: ks >= 9 ? ['uav', 'airstrike', 'heli'] : ['uav', 'airstrike'],
        used: t >= 55.0 ? ['uav', 'airstrike', 'heli'] : ['uav', 'airstrike'],
        uavActive: false,
        airstrikeTargeting: false,
        weaponLabel: isRadio ? 'Tactical Radio' : 'Trencher-9 SMG',
        ammoMag: Math.max(6, 32 - Math.floor((t - 46.5) * 3.1)),
        ammoReserve: 128,
        scoped: false,
        ads: !isRadio && t > 47.8 && t < 53.6,
        hitMarker: recoilPulse > 0.45 ? { killed: t >= 53.7 && t < 54.3, headshot: false, damage: 28 } : null,
        multiKill: t >= 53.8 && t < 55.3 ? { label: 'ULTRA KILL!', count: 6, age: t - 53.8 } : null,
      };
    } else if (t < 64.5) {
      // ACT 4B: LINKED ATTACK HELICOPTER GUNSHIP STRAFING
      shotLabel = 'Cinematic · Attack Helicopter';
      const u = (t - 57.5) / 7.0;
      const offAng = heliAngle - 0.55 + u * 0.45;
      camPos = {
        x: heliPivotX + Math.cos(offAng) * 36,
        y: heliPos.y - 2.6 + Math.sin(u * Math.PI) * 2.5,
        z: heliPivotZ + Math.sin(offAng) * 32,
      };
      camLook = {
        x: lerp(heliPos.x, actors.r_nuk2.x, 0.32),
        y: lerp(heliPos.y, actors.r_nuk2.y + 1.4, 0.32),
        z: lerp(heliPos.z, actors.r_nuk2.z, 0.32),
      };
      camFov = 58;
      fadeToBlack = Math.max(1 - smoothstep(57.5, 57.72, t), smoothstep(64.28, 64.5, t));

      if (elapsed - lastHeliShotAt > 0.11 && t > 57.8 && t < 64.1) {
        lastHeliShotAt = elapsed;
        engine.spawnTracer(
          { x: heliPos.x, y: heliPos.y - 1.3, z: heliPos.z },
          { x: actors.r_nuk2.x + Math.sin(t * 9) * 3.5, y: Math.max(3, actors.r_nuk2.y + 0.8), z: actors.r_nuk2.z + Math.cos(t * 11) * 3.5 },
          'blue',
          'rifle',
          'trailer-heli'
        );
      }
    } else if (t < 73.5) {
      // ACT 5A: 20-KILLSTREAK FINAL PUSH -> LAUNCH NUKE RADIO (Shift+4)
      const isRadio = t >= 70.0;
      shotLabel = isRadio ? 'FPS Gameplay · Nuke Launched!' : 'FPS Gameplay · 20-Kill Tactical Nuke';
      const walkU = Math.min(1, (t - 64.5) / 5.5);
      const radioP = isRadio ? Math.min(1, (t - 70.0) / 2.5) : 0;
      const targetActor = t < 66.9 ? actors.r_nuk1 : actors.r_nuk2;

      if (t >= 71.0 && !nukeSpawned) {
        nukeSpawned = true;
        engine.spawnNukeIncoming('blue', Date.now() + 5200, strikeSpot.x, strikeSpot.z);
      }

      const cam = updateFpsAim('nuke', nukeLane, walkU, dt, isRadio ? null : targetActor, undefined, isRadio && t >= 70.8);
      camPos = cam.camPos;
      camLook = cam.camLook;
      camFov = 74;
      fadeToBlack = Math.max(1 - smoothstep(64.5, 64.72, t), smoothstep(73.28, 73.5, t));

      if (t >= 66.8) killActorOnce('r_nuk1');
      if (t >= 69.5) killActorOnce('r_nuk2');

      const recoilPulse = !isRadio && elapsed - lastFpsShotAt < 0.12 ? 1 - (elapsed - lastFpsShotAt) / 0.12 : 0;
      if (!isRadio && t > 65.0 && t < 69.7 && elapsed - lastFpsShotAt > 0.16) {
        lastFpsShotAt = elapsed;
        fireFpsTracerAt(camPos, camLook, 'rifle', targetActor);
      }

      engine.setTrailerViewmodel({
        item: isRadio ? 'radio' : 'rifle',
        ads: !isRadio && t > 65.6,
        recoil: recoilPulse,
        muzzleFlash: !isRadio && recoilPulse > 0.5,
        radioProgress: radioP,
      });

      const ks = t < 66.8 ? 18 : t < 69.5 ? 19 : 20;
      frameHud = {
        streakCount: ks,
        unlocked: ks >= 20 ? ['uav', 'airstrike', 'heli', 'nuke'] : ['uav', 'airstrike', 'heli'],
        used: t >= 71.0 ? ['uav', 'airstrike', 'heli', 'nuke'] : ['uav', 'airstrike', 'heli'],
        uavActive: false,
        airstrikeTargeting: false,
        weaponLabel: isRadio ? 'Launch Radio' : 'Spade-14 Marksman',
        ammoMag: 14,
        ammoReserve: 60,
        scoped: false,
        ads: !isRadio && t > 65.6,
        hitMarker: t >= 69.5 && t < 70.1 ? { killed: true, headshot: true, damage: 100 } : null,
        multiKill: t >= 69.5 && t < 71.2 ? { label: 'MONSTER KILL!', count: 7, age: t - 69.5 } : null,
      };
      if (t >= 71.0) {
        frameNukeBanner = Math.max(0.1, 76.2 - t);
      }
    } else if (t < 79.0) {
      // ACT 5B: NUKE FALL -> DETONATION
      shotLabel = 'Cinematic · Tactical Nuke Detonation';
      if (t >= 76.2 && !nukeDetonated) {
        nukeDetonated = true;
        engine.detonateNukeVisual(strikeSpot.x, strikeSpot.y, strikeSpot.z, []);
      }
      const u = (t - 73.5) / 5.5;
      let shakeX = 0;
      let shakeY = 0;
      if (t >= 76.2 && t <= 78.3) {
        const mag = (1 - (t - 76.2) / 2.1) * 1.3;
        shakeX = Math.sin(t * 61) * mag;
        shakeY = Math.cos(t * 57) * mag;
      }
      camPos = {
        x: strikeSpot.x + lerp(-42, -56, u) + shakeX,
        y: strikeSpot.y + lerp(16, 26, u) + shakeY,
        z: strikeSpot.z + 44,
      };
      camLook = {
        x: strikeSpot.x,
        y: t < 76.2 ? strikeSpot.y + lerp(46, 4, (t - 73.5) / 2.7) : strikeSpot.y + 15,
        z: strikeSpot.z,
      };
      camFov = 60;
      fadeToBlack = Math.max(1 - smoothstep(73.5, 73.72, t), smoothstep(78.75, 79.0, t));
      if (t < 76.2) {
        frameNukeBanner = Math.max(0.1, 76.2 - t);
      } else if (t < 77.9) {
        frameNukeFlashAlpha = clamp01(1 - (t - 76.2) / 1.7);
      }
    } else {
      // OUTRO
      shotLabel = 'Outro · Coming Late December 2026';
      const u = (t - 79.0) / 3.0;
      const ang = 0.6 + u * 0.25;
      camPos = {
        x: center.x + Math.cos(ang) * (58 + u * 10),
        y: 30 + u * 6,
        z: center.z + Math.sin(ang) * (58 + u * 10),
      };
      camLook = { x: center.x, y: 10, z: center.z };
      camFov = 54;
      fadeToBlack = Math.max(1 - smoothstep(79.0, 79.22, t), smoothstep(81.4, 82.0, t));
    }

    // Determine whether we are in an FPS gameplay act vs cinematic camera act
    const isFpsAct =
      (t >= 8.5 && t < 19.5) ||
      (t >= 26.0 && t < 38.5) ||
      (t >= 46.5 && t < 57.5) ||
      (t >= 64.5 && t < 73.5);
    let activeFpsTargetOffset: Vec3 | null = null;
    if (isFpsAct) {
      const fdx = camLook.x - camPos.x;
      const fdz = camLook.z - camPos.z;
      const fLen = Math.hypot(fdx, fdz) || 1;
      const perpX = -fdz / fLen;
      const perpZ = fdx / fLen;
      activeFpsTargetOffset = {
        x: camPos.x + perpX * 2.1,
        y: camPos.y - 0.35,
        z: camPos.z + perpZ * 2.1,
      };
    }

    // Step active war squad actors cleanly every frame without EVER firing toward sky cameras!
    stepActors(t, dt, isFpsAct, activeFpsTargetOffset);

    frameShotLabel = shotLabel;
    frameFadeToBlack = fadeToBlack;
    engine.setCinematicCamera(camPos, camLook, camFov);
  };

  const postRender = () => {
    if (cancelled || stopped) return;
    const t = frameT;
    const elapsed = frameElapsed;

    const glCanvas = engine.getWebGLCanvas();
    ctx.drawImage(glCanvas, 0, 0, WIDTH, HEIGHT);

    ctx.fillStyle = vignetteGrad;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    if (t < 3.5 || t >= 79.0) {
      ctx.fillStyle = 'rgba(8, 12, 19, 0.68)';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }

    if (frameHud) {
      drawFpsHudOverlay(ctx, engine, sniperScopeCanvas, frameHud);
    }
    if (frameNukeBanner !== null) {
      drawNukeIncomingBanner(ctx, frameNukeBanner, 'ViperSix');
    }
    if (frameNukeFlashAlpha > 0.01) {
      ctx.fillStyle = `rgba(255, 248, 220, ${frameNukeFlashAlpha * 0.92})`;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }

    if (t < 3.5) {
      const cardIn = smoothstep(0.15, 0.65, t);
      const cardOut = 1 - smoothstep(2.9, 3.45, t);
      const a = cardIn * cardOut;
      const scale = lerp(0.93, 1.04, clamp01(t / 3.5));

      ctx.save();
      ctx.translate(WIDTH / 2, HEIGHT / 2 - 6);
      ctx.scale(scale, scale);
      ctx.globalAlpha = a;

      drawSpadeEmblem(ctx, 0, -68, 92, a);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 84px "Oswald", "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.fillStyle = 'rgba(37, 99, 235, 0.35)';
      ctx.fillText('IRONSPADE', 3, 29);
      ctx.fillStyle = '#f8fafc';
      ctx.fillText('IRONSPADE', 0, 26);
      ctx.fillStyle = '#60a5fa';
      ctx.fillRect(-165, 70, 330 * cardIn, 3);
      ctx.font = '700 18px "DM Mono", monospace';
      ctx.fillStyle = '#fde68a';
      ctx.fillText('THE MOST ANTICIPATED ONLINE SHOOTER COMING TO BROWSER', 0, 98);
      ctx.font = '600 13px "DM Mono", monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('VOXEL  TACTICAL  WARFARE', 0, 126);
      ctx.restore();
    } else if (t < 8.5) {
      const a = smoothstep(3.8, 4.2, t) * (1 - smoothstep(7.8, 8.4, t));
      drawCaptionFast('32-Player Live Battles', 'Destructible Voxel Warfare', a, 1 - smoothstep(3.8, 4.2, t));
    } else if (t >= 16.9 && t < 19.5) {
      const a = smoothstep(17.0, 17.3, t) * (1 - smoothstep(19.0, 19.45, t));
      drawCaptionFast('3 Killstreak · Shift+1', 'Call In A UAV', a, 1 - smoothstep(17.0, 17.3, t), '#38bdf8');
    } else if (t >= 19.8 && t < 25.8) {
      const a = smoothstep(20.0, 20.4, t) * (1 - smoothstep(25.2, 25.7, t));
      drawCaptionFast('Recon Drone Online', 'Reveal Enemy Positions', a, 1 - smoothstep(20.0, 20.4, t), '#38bdf8');
    } else if (t >= 34.3 && t < 38.5) {
      const a = smoothstep(34.5, 34.9, t) * (1 - smoothstep(38.0, 38.45, t));
      drawCaptionFast('5 Killstreak · Shift+2', 'Call In An Airstrike', a, 1 - smoothstep(34.5, 34.9, t), '#f59e0b');
    } else if (t >= 39.0 && t < 46.2) {
      const a = smoothstep(39.2, 39.6, t) * (1 - smoothstep(45.5, 46.1, t));
      drawCaptionFast('Jet Carpet Bombing', 'Level Enemy Fortresses', a, 1 - smoothstep(39.2, 39.6, t), '#f59e0b');
    } else if (t >= 54.1 && t < 57.5) {
      const a = smoothstep(54.3, 54.6, t) * (1 - smoothstep(57.0, 57.45, t));
      drawCaptionFast('9 Killstreak · Shift+3', 'Call In An Attack Helicopter', a, 1 - smoothstep(54.3, 54.6, t), '#ef4444');
    } else if (t >= 58.0 && t < 64.2) {
      const a = smoothstep(58.2, 58.6, t) * (1 - smoothstep(63.6, 64.1, t));
      drawCaptionFast('Close Air Support', 'Suppress Enemy Squads', a, 1 - smoothstep(58.2, 58.6, t), '#ef4444');
    } else if (t >= 70.0 && t < 73.5) {
      const a = smoothstep(70.2, 70.5, t) * (1 - smoothstep(73.0, 73.45, t));
      drawCaptionFast('20 Killstreak · Shift+4', 'Call In A Nuke', a, 1 - smoothstep(70.2, 70.5, t), '#ef4444');
    } else if (t >= 76.2 && t < 78.9) {
      const a = smoothstep(76.3, 76.6, t) * (1 - smoothstep(78.4, 78.85, t));
      drawCaptionFast('Total Annihilation', 'Nuke Resets The Server', a, 1 - smoothstep(76.3, 76.6, t), '#ef4444');
    } else if (t >= 79.0) {
      const u = (t - 79.0) / 3.0;
      const a = smoothstep(79.15, 79.55, t) * (1 - smoothstep(81.5, 81.95, t));
      const scale = lerp(0.95, 1.02, clamp01(u));
      ctx.save();
      ctx.translate(WIDTH / 2, HEIGHT / 2 - 4);
      ctx.scale(scale, scale);
      ctx.globalAlpha = a;

      drawSpadeEmblem(ctx, 0, -96, 74, a);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 74px "Oswald", "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.fillStyle = 'rgba(37, 99, 235, 0.35)';
      ctx.fillText('IRONSPADE', 3, -11);
      ctx.fillStyle = '#ffffff';
      ctx.fillText('IRONSPADE', 0, -14);
      ctx.font = '800 32px "Oswald", "Barlow Condensed", "Arial Narrow", sans-serif';
      ctx.fillStyle = '#fde68a';
      ctx.fillText('COMING LATE DECEMBER 2026', 0, 46);

      const pillW = 360;
      const pillH = 44;
      ctx.fillStyle = '#2a6fe8';
      ctx.beginPath();
      ctx.roundRect(-pillW / 2, 82, pillW, pillH, 6);
      ctx.fill();
      ctx.font = '700 15px "DM Mono", monospace';
      ctx.fillStyle = '#ffffff';
      ctx.fillText('ONLINE BROWSER EDITION', 0, 104);
      ctx.restore();
    }

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, WIDTH, BAR_H);
    ctx.fillRect(0, HEIGHT - BAR_H, WIDTH, BAR_H);

    if (frameFadeToBlack > 0.005) {
      ctx.fillStyle = `rgba(0,0,0,${clamp01(frameFadeToBlack)})`;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }

    if (!manualRenderActive) {
      const nowMs = performance.now();
      const pv = getPreviewCanvas();
      if (pv && nowMs - lastPreviewAt >= 33) {
        lastPreviewAt = nowMs;
        const pCtx = pv.getContext('2d');
        if (pCtx) {
          pCtx.drawImage(compCanvas, 0, 0, pv.width, pv.height);
        }
      }

      if (nowMs - lastProgressAt >= 350 || frameShotLabel !== lastProgressLabel) {
        lastProgressAt = nowMs;
        lastProgressLabel = frameShotLabel;
        const leftSec = Math.max(0, Math.ceil(DURATION_SEC - t));
        onProgress({
          phase: 'recording',
          progress: clamp01((t / DURATION_SEC) * 0.9),
          shotLabel: `${frameShotLabel} (${leftSec}s left)`,
        });
      }

      if (elapsed >= DURATION_SEC && !stopped) {
        stopped = true;
        try {
          recorder?.stop();
        } catch {
          // handled below
        }
      }
    }
  };

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      window.setTimeout(() => a.remove(), 500);
    } catch {
      // Interactive Download MP4 link remains visible in modal footer
    }

    onProgress({
      phase: 'done',
      progress: 1,
      shotLabel: `Ready: ${filename}`,
      downloadUrl: url,
      filename,
    });
    onFinished?.();
  };

  const runDeterministicCapture = async () => {
    const probed = await probeWebCodecs();
    if (cancelled) return;

    if (probed) {
      manualRenderActive = true;
      engine.setTrailerManualRender(true);
      engine.setPreRenderHook(preRender);
      engine.setPostRenderHook(postRender);

      onProgress({
        phase: 'recording',
        progress: 0.01,
        shotLabel: 'Intro · Ironspade',
      });

      const target = new ArrayBufferTarget();
      const muxer = new Muxer({
        target,
        video: {
          codec: probed.muxCodec,
          width: WIDTH,
          height: HEIGHT,
          frameRate: CAPTURE_FPS,
        },
        fastStart: 'in-memory',
        firstTimestampBehavior: 'offset',
      });

      let encodedChunkCount = 0;
      let encodeError: Error | null = null;
      const encoder = new VideoEncoder({
        output: (chunk, meta) => {
          try {
            muxer.addVideoChunk(chunk, meta);
            encodedChunkCount++;
          } catch (err) {
            encodeError = err instanceof Error ? err : new Error(String(err));
          }
        },
        error: (err) => {
          encodeError = err instanceof Error ? err : new Error(String(err));
        },
      });
      encoder.configure(probed.config);

      const frameDurUs = Math.round(1_000_000 / CAPTURE_FPS);
      const nextTick = () =>
        new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (!done) {
              done = true;
              resolve();
            }
          };
          requestAnimationFrame(finish);
          setTimeout(finish, 20);
        });

      for (let frameIdx = 0; frameIdx < TOTAL_FRAMES; frameIdx++) {
        if (cancelled || encodeError) break;

        fixedStepT = frameIdx * FIXED_DT;
        fixedStepDt = FIXED_DT;
        engine.renderTrailerStep(FIXED_DT);

        const tsUs = Math.round((frameIdx * 1_000_000) / CAPTURE_FPS);
        const vf = new VideoFrame(compCanvas, { timestamp: tsUs, duration: frameDurUs });
        encoder.encode(vf, { keyFrame: frameIdx % (CAPTURE_FPS * 2) === 0 });
        vf.close();

        const nowMs = performance.now();
        const pv = getPreviewCanvas();
        if (pv && (frameIdx === 0 || nowMs - lastPreviewAt >= 33)) {
          lastPreviewAt = nowMs;
          const pCtx = pv.getContext('2d');
          if (pCtx) {
            pCtx.drawImage(compCanvas, 0, 0, pv.width, pv.height);
          }
        }
        if (nowMs - lastProgressAt >= 260 || frameShotLabel !== lastProgressLabel) {
          lastProgressAt = nowMs;
          lastProgressLabel = frameShotLabel;
          const leftSec = Math.max(0, Math.ceil(DURATION_SEC - frameIdx * FIXED_DT));
          onProgress({
            phase: 'recording',
            progress: clamp01(((frameIdx + 1) / TOTAL_FRAMES) * 0.94),
            shotLabel: `${frameShotLabel} (${leftSec}s left)`,
          });
        }

        while (encoder.encodeQueueSize >= 6 && !cancelled && !encodeError) {
          await new Promise<void>((r) => setTimeout(r, 4));
        }

        await nextTick();
      }

      if (cancelled) {
        try {
          encoder.close();
        } catch {
          // ignore
        }
        return;
      }

      onProgress({
        phase: 'encoding',
        progress: 0.97,
        shotLabel: 'Finalizing MP4...',
      });

      try {
        await encoder.flush();
        encoder.close();
        muxer.finalize();
      } catch (err) {
        encodeError = err instanceof Error ? err : new Error(String(err));
      }

      cleanupEngine();

      const mp4Blob = new Blob([target.buffer], { type: 'video/mp4' });
      if (encodeError || encodedChunkCount < 30 || mp4Blob.size < 2048) {
        onProgress({
          phase: 'error',
          progress: 0,
          shotLabel: 'Encoding failed',
          error: encodeError?.message || 'Video encoder produced no frames.',
        });
        onFinished?.();
        return;
      }

      triggerDownload(mp4Blob, 'ironspade-trailer.mp4');
      return;
    }

    // Fallback path: video-only captureStream(0) + manual requestFrame()
    const mimeCandidates = [
      'video/mp4;codecs=avc1.42E01E',
      'video/mp4;codecs=avc1',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    const chosenMime =
      typeof MediaRecorder !== 'undefined'
        ? mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || ''
        : '';

    const videoStream = compCanvas.captureStream(0);
    const videoTrack = videoStream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };

    const chunks: Blob[] = [];
    try {
      recorder = new MediaRecorder(
        videoStream,
        chosenMime
          ? { mimeType: chosenMime, videoBitsPerSecond: 9_000_000 }
          : { videoBitsPerSecond: 9_000_000 }
      );
    } catch {
      onProgress({
        phase: 'error',
        progress: 0,
        shotLabel: 'Recording unsupported in this browser',
        error: 'Your browser does not support video recording.',
      });
      cleanupEngine();
      onFinished?.();
      return;
    }

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    recorder.onstop = async () => {
      if (cancelled) return;
      cleanupEngine();
      const rawBlob = new Blob(chunks, { type: chosenMime || 'video/webm' });
      if (rawBlob.size < 2048) {
        onProgress({
          phase: 'error',
          progress: 0,
          shotLabel: 'Recording failed',
          error: 'Captured video was empty. Please try again.',
        });
        onFinished?.();
        return;
      }
      onProgress({
        phase: 'encoding',
        progress: 0.94,
        shotLabel: 'Finalizing MP4...',
      });
      let finalBlob = rawBlob;
      let filename = rawBlob.type.includes('mp4') ? 'ironspade-trailer.mp4' : 'ironspade-trailer.webm';
      if (!rawBlob.type.includes('mp4')) {
        try {
          const res = await fetch('/api/trailer/convert', {
            method: 'POST',
            headers: { 'Content-Type': rawBlob.type || 'video/webm' },
            body: rawBlob,
          });
          if (res.ok) {
            const mp4Blob = await res.blob();
            if (mp4Blob.size > 2048) {
              finalBlob = mp4Blob;
              filename = 'ironspade-trailer.mp4';
            }
          }
        } catch {
          // fallback to native blob
        }
      }
      triggerDownload(finalBlob, filename);
    };

    onProgress({
      phase: 'recording',
      progress: 0.01,
      shotLabel: 'Intro · Ironspade',
    });
    engine.setPreRenderHook(preRender);
    engine.setPostRenderHook(() => {
      postRender();
      videoTrack?.requestFrame?.();
    });
    recorder.start(250);
    startTime = performance.now();
    lastTickTime = startTime;
  };

  void runDeterministicCapture();

  return { cancel };
}
