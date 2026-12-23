import { MAP_X, MAP_Z, WATER_Y } from './constants';
import type { IntelState, MapId, TargetDummyState, TentState } from './types';
import { VoxelWorld } from './voxelMap';

export interface GeneratedMapData {
  intel: IntelState[];
  tents: TentState[];
  blueSpawns: Array<{ x: number; z: number }>;
  greenSpawns: Array<{ x: number; z: number }>;
  targets: TargetDummyState[];
}

// Deterministic fast hash & value noise helpers
function hash2(x: number, z: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);

  const a = hash2(xi, zi, seed);
  const b = hash2(xi + 1, zi, seed);
  const c = hash2(xi, zi + 1, seed);
  const d = hash2(xi + 1, zi + 1, seed);

  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x: number, z: number, seed: number, octaves = 3): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += smoothNoise(x * freq, z * freq, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return value / norm;
}

function tintColor(hex: number, delta: number): number {
  const r = Math.max(0, Math.min(255, ((hex >> 16) & 255) + delta));
  const g = Math.max(0, Math.min(255, ((hex >> 8) & 255) + delta));
  const b = Math.max(0, Math.min(255, (hex & 255) + delta));
  return (r << 16) | (g << 8) | b;
}

function placeTree(world: VoxelWorld, x: number, z: number, style: 'pine' | 'oak' | 'cypress', seed: number): void {
  const y0 = world.getSurfaceY(x, z);
  if (y0 <= WATER_Y + 1 || y0 > 26) return;
  const trunk = 0x614127;

  if (style === 'pine') {
    const h = 6 + Math.floor(hash2(x, z, seed) * 3);
    for (let y = 0; y < h; y++) {
      world.set(x, y0 + y, z, tintColor(trunk, (y % 2) * 8 - 4));
    }
    const tiers = [
      { dy: 2, r: 2 },
      { dy: 3, r: 2 },
      { dy: 4, r: 1 },
      { dy: 5, r: 1 },
      { dy: 6, r: 1 },
      { dy: 7, r: 0 },
    ];
    for (const t of tiers) {
      const yy = y0 + t.dy + (h - 6);
      for (let dz = -t.r; dz <= t.r; dz++) {
        for (let dx = -t.r; dx <= t.r; dx++) {
          if (Math.abs(dx) + Math.abs(dz) > t.r + (t.r >= 2 ? 1 : 0)) continue;
          const j = Math.floor(hash2(x + dx, z + dz, seed + yy) * 18) - 9;
          world.set(x + dx, yy, z + dz, tintColor(0x2d5e2e, j));
        }
      }
    }
  } else if (style === 'cypress') {
    const h = 7 + Math.floor(hash2(x, z, seed) * 3);
    world.set(x, y0, z, trunk);
    world.set(x, y0 + 1, z, trunk);
    for (let y = 2; y <= h; y++) {
      const r = y >= h - 1 ? 0 : 1;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (r === 1 && Math.abs(dx) + Math.abs(dz) === 2) continue;
          const j = Math.floor(hash2(x + dx, z + dz, seed + y) * 18) - 9;
          world.set(x + dx, y0 + y, z + dz, tintColor(0x3a6434, j));
        }
      }
    }
  } else {
    // Oak
    const h = 4 + Math.floor(hash2(x, z, seed) * 2);
    for (let y = 0; y < h; y++) {
      world.set(x, y0 + y, z, tintColor(trunk, (y % 2) * 6 - 3));
    }
    for (let dy = -1; dy <= 2; dy++) {
      const r = dy === 2 ? 1 : 2;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dz * dz + dy * dy > (dy === 2 ? 2 : 5)) continue;
          const j = Math.floor(hash2(x + dx, z + dz, seed + dy * 7) * 20) - 10;
          world.set(x + dx, y0 + h + dy, z + dz, tintColor(0x3f7b33, j));
        }
      }
    }
  }
}

function buildSandbagWall(
  world: VoxelWorld,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  baseY: number,
  height = 2
): void {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0));
  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 0 : i / steps;
    const x = Math.round(x0 + (x1 - x0) * t);
    const z = Math.round(z0 + (z1 - z0) * t);
    for (let y = 0; y < height; y++) {
      const col = y % 2 === 0 ? 0xbca671 : 0xad9660;
      world.set(x, baseY + y, z, col);
    }
  }
}

function buildHut(
  world: VoxelWorld,
  cx: number,
  cz: number,
  baseY: number,
  wallCol = 0x7e5a38,
  roofCol = 0x5c3e24,
  trimCol = 0x6f757a
): void {
  const r = 3;
  // Solid floor pad grounded down slightly so huts sit cleanly on slopes
  world.fillBox(cx - r, baseY - 2, cz - r, cx + r, baseY - 1, cz + r, trimCol);
  world.fillBox(cx - r + 1, baseY, cz - r + 1, cx + r - 1, baseY + 3, cz + r - 1, 0);

  // Walls
  for (let y = 0; y <= 3; y++) {
    const col = y === 0 ? trimCol : tintColor(wallCol, (y % 2) * 8 - 4);
    for (let i = -r; i <= r; i++) {
      world.set(cx + i, baseY + y, cz - r, col);
      world.set(cx + i, baseY + y, cz + r, col);
      world.set(cx - r, baseY + y, cz + i, col);
      world.set(cx + r, baseY + y, cz + i, col);
    }
  }
  // Open doorways on West & East so players can dart through
  world.fillBox(cx - r, baseY, cz - 1, cx - r, baseY + 2, cz + 1, 0);
  world.fillBox(cx + r, baseY, cz - 1, cx + r, baseY + 2, cz + 1, 0);
  // Firing windows on North & South
  world.fillBox(cx - 1, baseY + 1, cz - r, cx + 1, baseY + 2, cz - r, 0);
  world.fillBox(cx - 1, baseY + 1, cz + r, cx + 1, baseY + 2, cz + r, 0);
  // Slight pitched roof overhang
  world.fillBox(cx - r - 1, baseY + 4, cz - r - 1, cx + r + 1, baseY + 4, cz + r + 1, roofCol);
  world.fillBox(cx - r, baseY + 5, cz - r + 1, cx + r, baseY + 5, cz + r - 1, tintColor(roofCol, -12));
  // Interior ammo crate cover
  world.set(cx, baseY, cz - 2, 0x9c7244);
}

function buildMiniFort(
  world: VoxelWorld,
  cx: number,
  cz: number,
  baseY: number,
  stoneCol = 0x7a8086,
  accentCol = 0x8d826e
): void {
  const hw = 5;
  const hd = 5;
  const h = 5;

  // Grounded stone slab
  world.fillBox(cx - hw, baseY - 3, cz - hd, cx + hw, baseY - 1, cz + hd, tintColor(stoneCol, -14));
  world.fillBox(cx - hw + 1, baseY, cz - hd + 1, cx + hw - 1, baseY + h, cz + hd - 1, 0);

  // Thick walls + firing slits
  for (let y = 0; y < h; y++) {
    const c = y % 2 === 0 ? stoneCol : tintColor(stoneCol, -10);
    for (let i = -hw; i <= hw; i++) {
      world.set(cx + i, baseY + y, cz - hd, c);
      world.set(cx + i, baseY + y, cz + hd, c);
    }
    for (let j = -hd; j <= hd; j++) {
      world.set(cx - hw, baseY + y, cz + j, c);
      world.set(cx + hw, baseY + y, cz + j, c);
    }
  }
  // Four wide doorways so bots & players never get trapped inside
  for (const d of [-1, 0, 1]) {
    for (let y = 0; y <= 2; y++) {
      world.set(cx - hw, baseY + y, cz + d, 0);
      world.set(cx + hw, baseY + y, cz + d, 0);
      world.set(cx + d, baseY + y, cz - hd, 0);
      world.set(cx + d, baseY + y, cz + hd, 0);
    }
  }
  // Battlement roof + merlons
  for (let x = cx - hw; x <= cx + hw; x++) {
    for (let z = cz - hd; z <= cz + hd; z++) {
      const edge = Math.abs(x - cx) >= hw - 1 || Math.abs(z - cz) >= hd - 1;
      if (edge) {
        world.set(x, baseY + h, z, accentCol);
        if ((x + z) % 2 === 0 && (Math.abs(x - cx) === hw || Math.abs(z - cz) === hd)) {
          world.set(x, baseY + h + 1, z, stoneCol);
        }
      }
    }
  }
  // Interior stepped wooden staircase up to the battlements
  for (let s = 0; s < h; s++) {
    world.fillBox(cx - 2 + s, baseY + s, cz - 3, cx - 2 + s, baseY + s, cz - 2, 0x805b36);
  }
}

function buildWatchtower(
  world: VoxelWorld,
  cx: number,
  cz: number,
  baseY: number,
  woodCol = 0x7c5532
): void {
  const hw = 2;
  const h = 6;
  world.fillBox(cx - hw, baseY - 2, cz - hw, cx + hw, baseY - 1, cz + hw, 0x6f757a);
  // Corner timber stilts
  for (let y = 0; y < h; y++) {
    world.set(cx - hw, baseY + y, cz - hw, woodCol);
    world.set(cx + hw, baseY + y, cz - hw, woodCol);
    world.set(cx - hw, baseY + y, cz + hw, woodCol);
    world.set(cx + hw, baseY + y, cz + hw, woodCol);
  }
  // Shooting platform + waist-high railing
  world.fillBox(cx - hw - 1, baseY + h, cz - hw - 1, cx + hw + 1, baseY + h, cz + hw + 1, tintColor(woodCol, 10));
  for (let i = -hw - 1; i <= hw + 1; i++) {
    if (Math.abs(i) > 1) {
      world.set(cx + i, baseY + h + 1, cz - hw - 1, woodCol);
      world.set(cx + i, baseY + h + 1, cz + hw + 1, woodCol);
      world.set(cx - hw - 1, baseY + h + 1, cz + i, woodCol);
      world.set(cx + hw + 1, baseY + h + 1, cz + i, woodCol);
    }
  }
  // Stepped wooden ramp leading right up to platform
  for (let s = 0; s < h; s++) {
    world.fillBox(cx + hw + 1, baseY + s, cz - hw - 1 + s, cx + hw + 2, baseY + s, cz - hw - 1 + s, woodCol);
  }
}

function buildFort(world: VoxelWorld, cx: number, cz: number, baseY: number, teamColor: number, facingDir: 1 | -1): void {
  const stoneA = 0x868c91;
  const stoneB = 0x73797f;
  const wood = 0x7c5532;
  const hw = 11;
  const hd = 16;
  const h = 7;

  // Solid foundation pad
  world.fillBox(cx - hw, baseY - 3, cz - hd, cx + hw, baseY - 1, cz + hd, stoneB);
  world.fillBox(cx - hw + 1, baseY, cz - hd + 1, cx + hw - 1, baseY, cz + hd - 1, 0x999ea1);

  // Outer walls
  for (let y = 1; y <= h; y++) {
    const c = y % 2 === 0 ? stoneA : stoneB;
    // Left & right walls (along Z)
    for (let z = cz - hd; z <= cz + hd; z++) {
      const frontX = cx + facingDir * hw;
      const backX = cx - facingDir * hw;
      // Front doorway gap
      if (!(y <= 4 && Math.abs(z - cz) <= 2)) {
        // Arrow slits
        if (!(y === 4 && (Math.abs(z - cz) === 8 || Math.abs(z - cz) === 11))) {
          world.set(frontX, baseY + y, z, tintColor(c, ((z + y) % 3) * 5 - 5));
        }
      }
      world.set(backX, baseY + y, z, tintColor(c, ((z + y) % 3) * 5 - 5));
    }
    // Side walls (along X)
    for (let x = cx - hw; x <= cx + hw; x++) {
      if (!(y <= 3 && Math.abs(x - cx) <= 1)) {
        world.set(x, baseY + y, cz - hd, tintColor(c, ((x + y) % 3) * 5 - 5));
        world.set(x, baseY + y, cz + hd, tintColor(c, ((x + y) % 3) * 5 - 5));
      }
    }
  }

  // Team banner stripe on front facade
  for (let z = cz - hd + 1; z <= cz + hd - 1; z++) {
    if (Math.abs(z - cz) > 2) {
      world.set(cx + facingDir * hw, baseY + h - 1, z, teamColor);
    }
  }

  // Battlement walkway + merlons
  for (let z = cz - hd; z <= cz + hd; z++) {
    for (let x = cx - hw; x <= cx + hw; x++) {
      const onEdge =
        x <= cx - hw + 2 ||
        x >= cx + hw - 2 ||
        z <= cz - hd + 2 ||
        z >= cz + hd - 2;
      if (onEdge) {
        world.set(x, baseY + h, z, 0x6c7277);
      }
    }
  }
  for (let z = cz - hd; z <= cz + hd; z++) {
    if (z % 2 === 0) {
      world.set(cx + facingDir * hw, baseY + h + 1, z, stoneA);
      world.set(cx - facingDir * hw, baseY + h + 1, z, stoneA);
    }
  }
  for (let x = cx - hw; x <= cx + hw; x++) {
    if (x % 2 === 0) {
      world.set(x, baseY + h + 1, cz - hd, stoneA);
      world.set(x, baseY + h + 1, cz + hd, stoneA);
    }
  }

  // Corner watchtowers
  const corners = [
    [cx + facingDir * hw, cz - hd],
    [cx + facingDir * hw, cz + hd],
  ];
  for (const [tx, tz] of corners) {
    world.fillBox(tx - 2, baseY + 1, tz - 2, tx + 2, baseY + h + 5, tz + 2, stoneB);
    world.fillBox(tx - 1, baseY + h + 2, tz - 1, tx + 1, baseY + h + 4, tz + 1, 0);
    // Corner battlements
    world.fillBox(tx - 2, baseY + h + 6, tz - 2, tx + 2, baseY + h + 6, tz + 2, 0);
    world.set(tx - 2, baseY + h + 6, tz - 2, stoneA);
    world.set(tx + 2, baseY + h + 6, tz - 2, stoneA);
    world.set(tx - 2, baseY + h + 6, tz + 2, stoneA);
    world.set(tx + 2, baseY + h + 6, tz + 2, stoneA);
    world.set(tx, baseY + h + 6, tz - 2, teamColor);
    world.set(tx, baseY + h + 6, tz + 2, teamColor);
    // Ladder/stair access inside fort
    for (let y = 1; y <= h; y++) {
      world.set(tx - facingDir * 2, baseY + y, tz + (tz < cz ? 2 : -2), wood);
      world.set(tx - facingDir * 3, baseY + y, tz + (tz < cz ? 2 : -2), 0);
    }
  }

  // Wooden ramp up to battlement inside courtyard
  for (let i = 0; i < h; i++) {
    const rx = cx - facingDir * (hw - 3 - i);
    world.fillBox(rx, baseY + h - i, cz - 7, rx, baseY + h - i, cz - 5, wood);
    world.fillBox(rx, baseY + h - i, cz + 5, rx, baseY + h - i, cz + 7, wood);
  }

  // Supply crates inside courtyard
  world.fillBox(cx - facingDir * 5, baseY + 1, cz - 11, cx - facingDir * 3, baseY + 2, cz - 9, 0x9c7244);
  world.fillBox(cx - facingDir * 5, baseY + 1, cz + 9, cx - facingDir * 3, baseY + 2, cz + 11, 0x9c7244);
}

function buildBridge(world: VoxelWorld, x0: number, x1: number, cz: number, deckY: number): void {
  const plankA = 0x865d36;
  const plankB = 0x734e2c;
  const stonePillar = 0x6f757a;
  const minX = Math.min(x0, x1);
  const maxX = Math.max(x0, x1);

  for (let x = minX; x <= maxX; x++) {
    for (let dz = -3; dz <= 3; dz++) {
      world.set(x, deckY, cz + dz, x % 2 === 0 ? plankA : plankB);
    }
    // Railings
    world.set(x, deckY + 1, cz - 3, 0x5c3d22);
    world.set(x, deckY + 1, cz + 3, 0x5c3d22);
    // Arch/posts
    if (x % 7 === 0) {
      for (let y = 0; y <= deckY; y++) {
        world.set(x, y, cz - 3, stonePillar);
        world.set(x, y, cz + 3, stonePillar);
      }
      world.set(x, deckY + 2, cz - 3, 0x9e774d);
      world.set(x, deckY + 2, cz + 3, 0x9e774d);
    }
  }
}

function generateBabel(world: VoxelWorld): GeneratedMapData {
  const seed = 1047;
  const midX = MAP_X / 2;
  const midZ = MAP_Z / 2;

  for (let z = 0; z < MAP_Z; z++) {
    for (let x = 0; x < MAP_X; x++) {
      const distCenter = Math.abs(x - midX);
      const n = fbm(x * 0.04, z * 0.04, seed, 3);
      // Base height profile: rolling valley dipping into a central canal
      let h = 6 + Math.round(n * 4);
      if (distCenter < 11) {
        const riverBlend = 1 - Math.abs(distCenter) / 11;
        // Central island mound near midZ sized for the central citadel
        const onIsland = Math.hypot((x - midX) * 0.85, (z - midZ) * 0.6) < 12.5;
        if (onIsland) {
          h = Math.max(h, 6);
        } else {
          h = Math.round(h * (1 - riverBlend * 0.85));
          h = Math.max(1, Math.min(h, 2));
        }
      } else if (distCenter < 16) {
        h = 4 + Math.round((distCenter - 11) * 0.45);
      }

      // Outer border hills for natural battlefield containment
      const edgeDist = Math.min(z, MAP_Z - 1 - z, x, MAP_X - 1 - x);
      if (edgeDist < 10) {
        h += Math.round((10 - edgeDist) * 0.8);
      }

      // Flatten fortress pads
      if (Math.abs(x - 21) <= 13 && Math.abs(z - midZ) <= 19) h = 7;
      if (Math.abs(x - (MAP_X - 21)) <= 13 && Math.abs(z - midZ) <= 19) h = 7;

      for (let y = 0; y <= h; y++) {
        let color = 0x5c4632; // dirt
        if (y === 0) {
          color = 0x45494d; // bedrock
        } else if (y === h) {
          if (h <= WATER_Y + 1) {
            color = tintColor(0xcab47a, Math.floor(hash2(x, z, seed + 5) * 16) - 8); // sandy bank
          } else {
            const gTint = Math.floor(hash2(x, z, seed + 9) * 20) - 10;
            color = tintColor(0x4c8736, gTint); // lush AoS grass
          }
        } else if (y < h - 2) {
          color = tintColor(0x787d82, Math.floor(hash2(x, z, seed + y) * 14) - 7); // stone strata
        } else {
          color = tintColor(0x6b4f34, Math.floor(hash2(x, z, seed + y) * 14) - 7);
        }
        world.set(x, y, z, color);
      }
    }
  }

  // Twin opposing fortresses (Blue west, Red east)
  buildFort(world, 21, midZ, 7, 0x2563eb, 1);
  buildFort(world, MAP_X - 21, midZ, 7, 0xdc2626, -1);

  // Twin destructible timber bridges north & south of central island + outer flank crossings
  buildBridge(world, midX - 20, midX + 20, 36, 6);
  buildBridge(world, midX - 20, midX + 20, MAP_Z - 36, 6);
  buildBridge(world, midX - 18, midX + 18, 62, 6);
  buildBridge(world, midX - 18, midX + 18, MAP_Z - 62, 6);

  // Tall central citadel fortress on the island that completely breaks castle-to-castle sightlines
  world.fillBox(midX - 8, 6, midZ - 14, midX + 8, 6, midZ + 14, 0x80868a);
  world.fillBox(midX - 7, 7, midZ - 13, midX + 7, 15, midZ + 13, 0x73797f);
  world.fillBox(midX - 5, 7, midZ - 11, midX + 5, 13, midZ + 11, 0);
  // Side flank portals (offset north/south so no straight tunnel shoot-through from castle to castle!)
  world.fillBox(midX - 7, 7, midZ - 10, midX + 7, 10, midZ - 7, 0);
  world.fillBox(midX - 7, 7, midZ + 7, midX + 7, 10, midZ + 10, 0);
  world.fillBox(midX - 2, 7, midZ - 13, midX + 2, 10, midZ + 13, 0);
  // Inner solid stone baffle wall preventing straight-line sniping through the citadel
  world.fillBox(midX - 1, 7, midZ - 5, midX + 1, 14, midZ + 5, 0x697075);
  // Citadel battlement merlons
  for (let z = midZ - 13; z <= midZ + 13; z += 2) {
    world.set(midX - 7, 16, z, 0x868c91);
    world.set(midX + 7, 16, z, 0x868c91);
  }
  // Wooden ramp on west & east inside approaches up onto citadel battlements
  for (let i = 0; i < 6; i++) {
    world.fillBox(midX - 6 + i, 7 + i, midZ - 4, midX - 6 + i, 7 + i, midZ - 2, 0x805b36);
    world.fillBox(midX + 6 - i, 7 + i, midZ + 2, midX + 6 - i, 7 + i, midZ + 4, 0x805b36);
  }

  // Forward defensive earthen berms & sandbag trenches breaking spawn-exit lanes
  buildSandbagWall(world, 46, midZ - 18, 46, midZ + 18, 6, 3);
  buildSandbagWall(world, MAP_X - 46, midZ - 18, MAP_X - 46, midZ + 18, 6, 3);
  buildSandbagWall(world, midX - 30, midZ - 16, midX - 30, midZ + 16, 6, 3);
  buildSandbagWall(world, midX + 30, midZ - 16, midX + 30, midZ + 16, 6, 3);
  buildSandbagWall(world, 64, 28, 74, 32, 6, 2);
  buildSandbagWall(world, 64, MAP_Z - 28, 74, MAP_Z - 32, 6, 2);
  buildSandbagWall(world, MAP_X - 64, 28, MAP_X - 74, 32, 6, 2);
  buildSandbagWall(world, MAP_X - 64, MAP_Z - 28, MAP_X - 74, MAP_Z - 32, 6, 2);

  // Mid-field fortified village: mini-fortresses, huts & watchtowers filling the expanded gap
  buildMiniFort(world, 66, 38, world.getSurfaceY(66, 38), 0x7b8187, 0x2563eb);
  buildMiniFort(world, 66, MAP_Z - 38, world.getSurfaceY(66, MAP_Z - 38), 0x7b8187, 0x2563eb);
  buildMiniFort(world, MAP_X - 66, 38, world.getSurfaceY(MAP_X - 66, 38), 0x7b8187, 0xdc2626);
  buildMiniFort(world, MAP_X - 66, MAP_Z - 38, world.getSurfaceY(MAP_X - 66, MAP_Z - 38), 0x7b8187, 0xdc2626);
  buildMiniFort(world, 76, midZ, world.getSurfaceY(76, midZ), 0x7b8187, 0x2563eb);
  buildMiniFort(world, MAP_X - 76, midZ, world.getSurfaceY(MAP_X - 76, midZ), 0x7b8187, 0xdc2626);

  buildHut(world, 56, midZ - 28, world.getSurfaceY(56, midZ - 28));
  buildHut(world, 56, midZ + 28, world.getSurfaceY(56, midZ + 28));
  buildHut(world, MAP_X - 56, midZ - 28, world.getSurfaceY(MAP_X - 56, midZ - 28));
  buildHut(world, MAP_X - 56, midZ + 28, world.getSurfaceY(MAP_X - 56, midZ + 28));
  buildHut(world, 42, 24, world.getSurfaceY(42, 24));
  buildHut(world, 42, MAP_Z - 24, world.getSurfaceY(42, MAP_Z - 24));
  buildHut(world, MAP_X - 42, 24, world.getSurfaceY(MAP_X - 42, 24));
  buildHut(world, MAP_X - 42, MAP_Z - 24, world.getSurfaceY(MAP_X - 42, MAP_Z - 24));
  buildHut(world, midX - 24, midZ - 46, world.getSurfaceY(midX - 24, midZ - 46));
  buildHut(world, midX - 24, midZ + 46, world.getSurfaceY(midX - 24, midZ + 46));
  buildHut(world, midX + 24, midZ - 46, world.getSurfaceY(midX + 24, midZ - 46));
  buildHut(world, midX + 24, midZ + 46, world.getSurfaceY(midX + 24, midZ + 46));

  buildWatchtower(world, 50, midZ - 16, world.getSurfaceY(50, midZ - 16));
  buildWatchtower(world, MAP_X - 50, midZ + 16, world.getSurfaceY(MAP_X - 50, midZ + 16));
  buildWatchtower(world, midX - 28, 48, world.getSurfaceY(midX - 28, 48));
  buildWatchtower(world, midX + 28, MAP_Z - 48, world.getSurfaceY(midX + 28, MAP_Z - 48));

  // Easy stepped stone ramps exiting the central canal on both banks and around the island
  for (const bankZ of [48, 72, MAP_Z - 72, MAP_Z - 48]) {
    for (let s = 0; s < 5; s++) {
      const y = 2 + s;
      world.fillBox(midX - 10 + s, y - 1, bankZ - 1, midX - 10 + s, y, bankZ + 1, 0x8d826e);
      world.fillBox(midX + 10 - s, y - 1, bankZ - 1, midX + 10 - s, y, bankZ + 1, 0x8d826e);
    }
  }
  // Gentle steps up onto the central island from north and south
  for (let s = 0; s < 4; s++) {
    world.fillBox(midX - 2, 2 + s, midZ - 17 + s, midX + 2, 2 + s, midZ - 17 + s, 0x8d826e);
    world.fillBox(midX - 2, 2 + s, midZ + 17 - s, midX + 2, 2 + s, midZ + 17 - s, 0x8d826e);
  }
  // Clear side steps up to fort courtyard ramp entrances
  world.fillBox(21 - 11, 8, midZ - 1, 21 - 11, 8, midZ + 1, 0x7c5532);
  world.fillBox(MAP_X - 21 + 11, 8, midZ - 1, MAP_X - 21 + 11, 8, midZ + 1, 0x7c5532);

  // Dense grove of trees across hillsides and midfield to break up sniping lines
  const treeSpots = [
    [14, 24], [22, 18], [36, 16], [52, 18], [72, 18], [88, 20],
    [14, MAP_Z - 24], [22, MAP_Z - 18], [36, MAP_Z - 16], [52, MAP_Z - 18], [72, MAP_Z - 18], [88, MAP_Z - 20],
    [MAP_X - 14, 24], [MAP_X - 22, 18], [MAP_X - 36, 16], [MAP_X - 52, 18], [MAP_X - 72, 18], [MAP_X - 88, 20],
    [MAP_X - 14, MAP_Z - 24], [MAP_X - 22, MAP_Z - 18], [MAP_X - 36, MAP_Z - 16], [MAP_X - 52, MAP_Z - 18], [MAP_X - 72, MAP_Z - 18], [MAP_X - 88, MAP_Z - 20],
    [38, 52], [38, MAP_Z - 52], [MAP_X - 38, 52], [MAP_X - 38, MAP_Z - 52],
    [58, midZ - 8], [58, midZ + 8], [MAP_X - 58, midZ - 8], [MAP_X - 58, midZ + 8],
    [82, midZ - 22], [82, midZ + 22], [MAP_X - 82, midZ - 22], [MAP_X - 82, midZ + 22],
  ];
  treeSpots.forEach(([tx, tz], i) => {
    placeTree(world, tx, tz, i % 3 === 0 ? 'pine' : 'oak', seed + i * 17);
  });

  // Dirt footpath connecting forts to bridges
  for (let x = 32; x <= midX - 20; x++) {
    for (let z = 34; z <= 38; z++) world.set(x, world.getSurfaceY(x, z) - 1, z, 0x9b8259);
    for (let z = MAP_Z - 38; z <= MAP_Z - 34; z++) world.set(x, world.getSurfaceY(x, z) - 1, z, 0x9b8259);
  }
  for (let x = midX + 20; x <= MAP_X - 32; x++) {
    for (let z = 34; z <= 38; z++) world.set(x, world.getSurfaceY(x, z) - 1, z, 0x9b8259);
    for (let z = MAP_Z - 38; z <= MAP_Z - 34; z++) world.set(x, world.getSurfaceY(x, z) - 1, z, 0x9b8259);
  }

  return {
    intel: [
      { team: 'blue', x: 18.5, y: 8, z: midZ + 0.5, homeX: 18.5, homeY: 8, homeZ: midZ + 0.5, carrierId: null, droppedAt: null },
      { team: 'green', x: MAP_X - 18.5, y: 8, z: midZ + 0.5, homeX: MAP_X - 18.5, homeY: 8, homeZ: midZ + 0.5, carrierId: null, droppedAt: null },
    ],
    tents: [
      { id: 'tent_blue', label: 'Blue Base', x: 16.5, y: 8, z: midZ + 0.5, team: 'blue', progress: 100 },
      { id: 'tent_green', label: 'Red Base', x: MAP_X - 16.5, y: 8, z: midZ + 0.5, team: 'green', progress: -100 },
    ],
    blueSpawns: [
      { x: 14.5, z: midZ - 3.5 },
      { x: 14.5, z: midZ + 3.5 },
      { x: 26.5, z: midZ - 9.5 },
      { x: 26.5, z: midZ + 9.5 },
    ],
    greenSpawns: [
      { x: MAP_X - 14.5, z: midZ - 3.5 },
      { x: MAP_X - 14.5, z: midZ + 3.5 },
      { x: MAP_X - 26.5, z: midZ - 9.5 },
      { x: MAP_X - 26.5, z: midZ + 9.5 },
    ],
    targets: [],
  };
}

function generateHallway(world: VoxelWorld): GeneratedMapData {
  const seed = 2089;
  const midX = MAP_X / 2;
  const midZ = MAP_Z / 2;

  for (let z = 0; z < MAP_Z; z++) {
    for (let x = 0; x < MAP_X; x++) {
      const distZ = Math.abs(z - midZ);
      const n = fbm(x * 0.05, z * 0.05, seed, 3);
      let h = 6;
      if (distZ >= 44) {
        h = 15 + Math.round(n * 5);
      } else if (distZ > 28 && distZ < 44) {
        h = 10 + Math.round(n * 4);
      } else if (distZ > 20 && distZ <= 28) {
        const rampT = (distZ - 20) / 8;
        h = Math.round(6 + rampT * (4 + n * 4));
      } else {
        h = 5 + (n > 0.65 ? 1 : 0);
      }

      // Flatten base zones
      if (x < 30 && distZ < 24) h = 6;
      if (x > MAP_X - 30 && distZ < 24) h = 6;

      // Central shallow moat crossing hallway
      if (Math.abs(x - midX) <= 3 && distZ <= 20) {
        h = 1;
      }

      for (let y = 0; y <= h; y++) {
        let color = 0x998e75;
        if (y === 0) color = 0x45494d;
        else if (y === h) {
          if (h <= WATER_Y) color = 0xbda772;
          else if (distZ > 24) color = tintColor(0x5d8d40, Math.floor(hash2(x, z, seed + 3) * 18) - 9);
          else color = tintColor(0xc1b28e, Math.floor(hash2(x, z, seed + 7) * 14) - 7);
        } else {
          // Layered limestone strata
          const stripe = (y % 4 === 0 ? -12 : 6) + Math.floor(hash2(x, z, seed + y) * 10) - 5;
          color = tintColor(0xa69d89, stripe);
        }
        world.set(x, y, z, color);
      }
    }
  }

  // Heavy hallway walls lining the corridor with pillbox gaps
  const wallColorA = 0x8d887e;
  const wallColorB = 0x77736a;
  for (let x = 26; x <= MAP_X - 26; x++) {
    const isGap = (x % 16 >= 6 && x % 16 <= 9);
    for (let y = 6; y <= 14; y++) {
      if (isGap && y <= 10) continue;
      world.set(x, y, midZ - 17, y % 2 === 0 ? wallColorA : wallColorB);
      world.set(x, y, midZ + 17, y % 2 === 0 ? wallColorA : wallColorB);
    }
    // Catwalk ledges along both flanks
    for (let dz = 0; dz <= 2; dz++) {
      world.set(x, 12, midZ - 18 - dz, 0x805b36);
      world.set(x, 12, midZ + 18 + dz, 0x805b36);
    }
  }

  // 3 timber bridges spanning the central moat inside the hallway
  buildBridge(world, midX - 4, midX + 4, midZ, 5);
  buildBridge(world, midX - 4, midX + 4, midZ - 11, 5);
  buildBridge(world, midX - 4, midX + 4, midZ + 11, 5);

  // Mid-corridor stone bunker pillars & staggered blast walls breaking castle-to-castle sightlines
  const coverPositions = [
    [48, midZ - 6], [48, midZ + 6], [68, midZ], [86, midZ - 7], [86, midZ + 7],
    [MAP_X - 48, midZ - 6], [MAP_X - 48, midZ + 6], [MAP_X - 68, midZ], [MAP_X - 86, midZ - 7], [MAP_X - 86, midZ + 7],
  ];
  for (const [bx, bz] of coverPositions) {
    world.fillBox(bx - 2, 6, bz - 3, bx + 2, 10, bz + 3, 0xb8a372);
    world.fillBox(bx - 2, 11, bz - 3, bx + 2, 11, bz + 3, 0x8a857b);
  }
  // Tall center gatehouse bunker splitting the main hallway
  world.fillBox(midX - 10, 6, midZ - 14, midX + 10, 12, midZ + 14, 0x807b72);
  world.fillBox(midX - 8, 6, midZ - 12, midX + 8, 10, midZ + 12, 0);
  world.fillBox(midX - 10, 6, midZ - 10, midX + 10, 9, midZ - 7, 0);
  world.fillBox(midX - 10, 6, midZ + 7, midX + 10, 9, midZ + 10, 0);
  // Central baffle blocking direct line down midZ
  world.fillBox(midX - 2, 6, midZ - 5, midX + 2, 12, midZ + 5, 0x6f6a62);

  // Underground flanking tunnel running beneath the north wall
  world.fillBox(20, 3, midZ - 26, MAP_X - 20, 5, midZ - 23, 0);
  world.fillBox(20, 3, midZ - 26, 22, 8, midZ - 23, 0);
  world.fillBox(MAP_X - 22, 3, midZ - 26, MAP_X - 20, 8, midZ - 23, 0);

  // Opposing forts
  buildFort(world, 18, midZ, 6, 0x2563eb, 1);
  buildFort(world, MAP_X - 18, midZ, 6, 0xdc2626, -1);

  // Guard huts & mini-fort outposts along flanks and mid corridor
  buildMiniFort(world, 62, midZ - 30, world.getSurfaceY(62, midZ - 30), 0x8a857b, 0x2563eb);
  buildMiniFort(world, MAP_X - 62, midZ + 30, world.getSurfaceY(MAP_X - 62, midZ + 30), 0x8a857b, 0xdc2626);
  buildMiniFort(world, midX - 26, midZ + 30, world.getSurfaceY(midX - 26, midZ + 30), 0x8a857b, 0x2563eb);
  buildMiniFort(world, midX + 26, midZ - 30, world.getSurfaceY(midX + 26, midZ - 30), 0x8a857b, 0xdc2626);
  buildHut(world, 44, midZ, world.getSurfaceY(44, midZ), 0x9b8b6d, 0x6b604e);
  buildHut(world, MAP_X - 44, midZ, world.getSurfaceY(MAP_X - 44, midZ), 0x9b8b6d, 0x6b604e);
  buildHut(world, midX, midZ - 36, world.getSurfaceY(midX, midZ - 36));
  buildHut(world, midX, midZ + 36, world.getSurfaceY(midX, midZ + 36));
  buildWatchtower(world, 36, midZ - 30, world.getSurfaceY(36, midZ - 30));
  buildWatchtower(world, MAP_X - 36, midZ + 30, world.getSurfaceY(MAP_X - 36, midZ + 30));

  // Wooden staircases climbing up to both flank catwalks near each base
  for (let i = 0; i < 6; i++) {
    const sy = 7 + i;
    world.fillBox(31 + i, sy, midZ - 20, 31 + i, sy, midZ - 18, 0x805b36);
    world.fillBox(31 + i, sy, midZ + 18, 31 + i, sy, midZ + 20, 0x805b36);
    world.fillBox(MAP_X - 31 - i, sy, midZ - 20, MAP_X - 31 - i, sy, midZ - 18, 0x805b36);
    world.fillBox(MAP_X - 31 - i, sy, midZ + 18, MAP_X - 31 - i, sy, midZ + 20, 0x805b36);
  }
  // Stepped exits out of the central moat
  for (const rz of [midZ - 6, midZ + 6]) {
    for (let s = 0; s < 4; s++) {
      world.fillBox(midX - 4 + s, 2 + s, rz - 1, midX - 4 + s, 2 + s, rz + 1, 0xa69d89);
      world.fillBox(midX + 4 - s, 2 + s, rz - 1, midX + 4 - s, 2 + s, rz + 1, 0xa69d89);
    }
  }

  // Cypress trees along mesa tops
  for (let x = 14; x < MAP_X - 12; x += 14) {
    placeTree(world, x, midZ - 32 + (x % 5), 'cypress', seed + x);
    placeTree(world, x + 5, midZ + 32 - (x % 4), 'cypress', seed + x + 100);
  }

  return {
    intel: [
      { team: 'blue', x: 16.5, y: 7, z: midZ + 0.5, homeX: 16.5, homeY: 7, homeZ: midZ + 0.5, carrierId: null, droppedAt: null },
      { team: 'green', x: MAP_X - 16.5, y: 7, z: midZ + 0.5, homeX: MAP_X - 16.5, homeY: 7, homeZ: midZ + 0.5, carrierId: null, droppedAt: null },
    ],
    tents: [
      { id: 'tent_blue', label: 'Blue Base', x: 14.5, y: 7, z: midZ + 0.5, team: 'blue', progress: 100 },
      { id: 'tent_green', label: 'Red Base', x: MAP_X - 14.5, y: 7, z: midZ + 0.5, team: 'green', progress: -100 },
    ],
    blueSpawns: [
      { x: 12.5, z: midZ - 2.5 },
      { x: 12.5, z: midZ + 2.5 },
      { x: 23.5, z: midZ - 9.5 },
      { x: 23.5, z: midZ + 9.5 },
    ],
    greenSpawns: [
      { x: MAP_X - 12.5, z: midZ - 2.5 },
      { x: MAP_X - 12.5, z: midZ + 2.5 },
      { x: MAP_X - 23.5, z: midZ - 9.5 },
      { x: MAP_X - 23.5, z: midZ + 9.5 },
    ],
    targets: [],
  };
}

function generateArena(world: VoxelWorld): GeneratedMapData {
  const seed = 3301;
  const midX = MAP_X / 2;
  const midZ = MAP_Z / 2;

  for (let z = 0; z < MAP_Z; z++) {
    for (let x = 0; x < MAP_X; x++) {
      const dx = (x - midX) / midX;
      const dz = (z - midZ) / midZ;
      const radial = Math.hypot(dx, dz);
      const n = fbm(x * 0.055, z * 0.055, seed, 3);

      let h = 6 + Math.round(n * 3);
      if (radial > 0.72) {
        h += Math.round((radial - 0.72) * 28);
      } else if (radial < 0.22) {
        h = 4; // Sunken central capture pit
      } else if (radial < 0.34) {
        h = 5;
      }

      // Flatten base plateaus
      if (x < 26 && Math.abs(z - midZ) < 18) h = 7;
      if (x > MAP_X - 26 && Math.abs(z - midZ) < 18) h = 7;

      for (let y = 0; y <= h; y++) {
        let color = 0x9b794a;
        if (y === 0) color = 0x4b4640;
        else if (y === h) {
          const j = Math.floor(hash2(x, z, seed + 5) * 18) - 9;
          color = tintColor(radial < 0.28 ? 0xb59c6b : 0xc8ae78, j);
        } else {
          color = tintColor(0x8c6d45, Math.floor(hash2(x, z, seed + y) * 14) - 7);
        }
        world.set(x, y, z, color);
      }
    }
  }

  // Central Sector B fortified sandbag ring & watch arches + mid-sightline monolith pillars
  const bRing = [
    [midX - 9, midZ - 9, midX - 3, midZ - 9],
    [midX + 3, midZ - 9, midX + 9, midZ - 9],
    [midX - 9, midZ + 9, midX - 3, midZ + 9],
    [midX + 3, midZ + 9, midX + 9, midZ + 9],
    [midX - 9, midZ - 9, midX - 9, midZ - 3],
    [midX - 9, midZ + 3, midX - 9, midZ + 9],
    [midX + 9, midZ - 9, midX + 9, midZ - 3],
    [midX + 9, midZ + 3, midX + 9, midZ + 9],
  ];
  for (const [x0, z0, x1, z1] of bRing) {
    buildSandbagWall(world, x0, z0, x1, z1, 5, 3);
  }
  // Central stone ruins dividing Sector B sightlines
  world.fillBox(midX - 2, 4, midZ - 6, midX + 2, 10, midZ - 3, 0x8f7d63);
  world.fillBox(midX - 2, 4, midZ + 3, midX + 2, 10, midZ + 6, 0x8f7d63);
  // Corner step-ups into the central Sector B pit from all four sides
  for (const dir of [-1, 1]) {
    world.fillBox(midX - 2, 5, midZ + dir * 10, midX + 2, 5, midZ + dir * 11, 0xb59c6b);
    world.fillBox(midX + dir * 10, 5, midZ - 2, midX + dir * 11, 5, midZ + 2, 0xb59c6b);
  }

  // Sector A (North) and Sector C (South) pillboxes
  const sectorPillboxes = [
    [midX, 30],
    [midX, MAP_Z - 30],
  ];
  for (const [px, pz] of sectorPillboxes) {
    world.fillBox(px - 7, 6, pz - 7, px + 7, 6, pz + 7, 0x8d8272);
    buildSandbagWall(world, px - 6, pz - 6, px + 6, pz - 6, 7, 2);
    buildSandbagWall(world, px - 6, pz + 6, px + 6, pz + 6, 7, 2);
  }

  // Flanking trench walls & mudbrick bunkers breaking spawn sightlines
  for (let i = 0; i < 4; i++) {
    const zPos = 32 + i * 42;
    world.fillBox(54, 6, zPos - 3, 58, 10, zPos + 3, 0x9c8259);
    world.fillBox(MAP_X - 58, 6, zPos - 3, MAP_X - 54, 10, zPos + 3, 0x9c8259);
    buildSandbagWall(world, 58, zPos - 7, 58, zPos + 7, 6, 2);
    buildSandbagWall(world, MAP_X - 58, zPos - 7, MAP_X - 58, zPos + 7, 6, 2);
  }

  // Forward desert huts, mini-fortresses & lookout watchtowers across expanded Arena Pit
  buildMiniFort(world, 64, midZ - 34, world.getSurfaceY(64, midZ - 34), 0x8f7d63, 0x2563eb);
  buildMiniFort(world, 64, midZ + 34, world.getSurfaceY(64, midZ + 34), 0x8f7d63, 0x2563eb);
  buildMiniFort(world, MAP_X - 64, midZ - 34, world.getSurfaceY(MAP_X - 64, midZ - 34), 0x8f7d63, 0xdc2626);
  buildMiniFort(world, MAP_X - 64, midZ + 34, world.getSurfaceY(MAP_X - 64, midZ + 34), 0x8f7d63, 0xdc2626);
  buildMiniFort(world, midX - 28, midZ, world.getSurfaceY(midX - 28, midZ), 0x8f7d63, 0x9aa5b1);
  buildMiniFort(world, midX + 28, midZ, world.getSurfaceY(midX + 28, midZ), 0x8f7d63, 0x9aa5b1);
  buildHut(world, 82, 46, world.getSurfaceY(82, 46), 0xa88f64, 0x735c3a);
  buildHut(world, MAP_X - 82, 46, world.getSurfaceY(MAP_X - 82, 46), 0xa88f64, 0x735c3a);
  buildHut(world, 82, MAP_Z - 46, world.getSurfaceY(82, MAP_Z - 46), 0xa88f64, 0x735c3a);
  buildHut(world, MAP_X - 82, MAP_Z - 46, world.getSurfaceY(MAP_X - 82, MAP_Z - 46), 0xa88f64, 0x735c3a);
  buildWatchtower(world, 40, midZ - 26, world.getSurfaceY(40, midZ - 26));
  buildWatchtower(world, MAP_X - 40, midZ + 26, world.getSurfaceY(MAP_X - 40, midZ + 26));

  // Blue & Red spawn bunkers with wide central doorway gaps in sandbag berms
  buildSandbagWall(world, 22, midZ - 12, 22, midZ - 3, 8, 2);
  buildSandbagWall(world, 22, midZ + 3, 22, midZ + 12, 8, 2);
  buildSandbagWall(world, MAP_X - 22, midZ - 12, MAP_X - 22, midZ - 3, 8, 2);
  buildSandbagWall(world, MAP_X - 22, midZ + 3, MAP_X - 22, midZ + 12, 8, 2);
  world.fillBox(10, 8, midZ - 6, 18, 12, midZ + 6, 0x7e7669);
  world.fillBox(11, 8, midZ - 5, 18, 11, midZ + 5, 0);
  world.fillBox(MAP_X - 18, 8, midZ - 6, MAP_X - 10, 12, midZ + 6, 0x7e7669);
  world.fillBox(MAP_X - 18, 8, midZ - 5, MAP_X - 11, 11, midZ + 5, 0);

  // Sparse dry scrub trees breaking mid sightlines
  const spots = [
    [32, 24], [38, MAP_Z - 24], [MAP_X - 38, 24], [MAP_X - 32, MAP_Z - 24],
    [72, 54], [MAP_X - 72, 54], [72, MAP_Z - 54], [MAP_X - 72, MAP_Z - 54],
    [midX - 18, midZ - 20], [midX + 18, midZ + 20], [midX - 18, midZ + 20], [midX + 18, midZ - 20],
  ];
  spots.forEach(([x, z], idx) => placeTree(world, x, z, 'cypress', seed + idx * 13));

  return {
    intel: [],
    tents: [
      { id: 'tc_a', label: 'Sector A', x: midX + 0.5, y: 7, z: 30.5, team: 'neutral', progress: 0 },
      { id: 'tc_b', label: 'Sector B', x: midX + 0.5, y: 5, z: midZ + 0.5, team: 'neutral', progress: 0 },
      { id: 'tc_c', label: 'Sector C', x: midX + 0.5, y: 7, z: MAP_Z - 29.5, team: 'neutral', progress: 0 },
    ],
    blueSpawns: [
      { x: 20.5, z: midZ - 2 },
      { x: 20.5, z: midZ + 2 },
      { x: 20.5, z: midZ - 9 },
      { x: 20.5, z: midZ + 9 },
    ],
    greenSpawns: [
      { x: MAP_X - 20.5, z: midZ - 2 },
      { x: MAP_X - 20.5, z: midZ + 2 },
      { x: MAP_X - 20.5, z: midZ - 9 },
      { x: MAP_X - 20.5, z: midZ + 9 },
    ],
    targets: [],
  };
}

export function generateMap(mapId: MapId, world: VoxelWorld): GeneratedMapData {
  world.clear();
  if (mapId === 'hallway') return generateHallway(world);
  if (mapId === 'arena') return generateArena(world);
  return generateBabel(world);
}
