import { MAP_X, MAP_Y, MAP_Z } from './constants';
import type { Vec3, VoxelEdit } from './types';

export interface RaycastHit {
  hit: boolean;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  distance: number;
  color: number; // 0xRRGGBB
}

export class VoxelWorld {
  readonly sizeX = MAP_X;
  readonly sizeY = MAP_Y;
  readonly sizeZ = MAP_Z;
  // 0 = air, otherwise (1 << 24) | (color & 0xFFFFFF)
  readonly data: Uint32Array;
  // Tracks damage dealt by bullets to individual voxels before breaking
  readonly voxelDamage = new Map<number, number>();
  // Normalized wear (0..1) for darkening weakened blocks during chunk meshing
  readonly voxelWear = new Map<number, number>();

  constructor() {
    this.data = new Uint32Array(this.sizeX * this.sizeY * this.sizeZ);
  }

  inBounds(x: number, y: number, z: number): boolean {
    return x >= 0 && x < this.sizeX && y >= 0 && y < this.sizeY && z >= 0 && z < this.sizeZ;
  }

  index(x: number, y: number, z: number): number {
    return x + z * this.sizeX + y * this.sizeX * this.sizeZ;
  }

  getRaw(x: number, y: number, z: number): number {
    if (!this.inBounds(x, y, z)) return 0;
    return this.data[this.index(x, y, z)];
  }

  isSolid(x: number, y: number, z: number): boolean {
    if (x < 0 || x >= this.sizeX || z < 0 || z >= this.sizeZ || y < 0) return true;
    if (y >= this.sizeY) return false;
    return this.data[this.index(x, y, z)] !== 0;
  }

  isSolidStrict(x: number, y: number, z: number): boolean {
    if (!this.inBounds(x, y, z)) return false;
    return this.data[this.index(x, y, z)] !== 0;
  }

  getColor(x: number, y: number, z: number): number {
    if (!this.inBounds(x, y, z)) return 0;
    const raw = this.data[this.index(x, y, z)];
    return raw === 0 ? 0 : raw & 0xffffff;
  }

  set(x: number, y: number, z: number, color: number): boolean {
    if (!this.inBounds(x, y, z)) return false;
    // Protect bottom bedrock layer (y === 0) so players can't fall into the void
    if (y === 0 && color === 0) return false;
    const idx = this.index(x, y, z);
    const next = color === 0 ? 0 : (0x01000000 | (color & 0xffffff)) >>> 0;
    if (this.data[idx] === next) return false;
    this.data[idx] = next;
    this.voxelDamage.delete(idx);
    this.voxelWear.delete(idx);
    return true;
  }

  clear(): void {
    this.data.fill(0);
    this.voxelDamage.clear();
    this.voxelWear.clear();
  }

  fillBox(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number): void {
    const minX = Math.max(0, Math.min(x0, x1));
    const maxX = Math.min(this.sizeX - 1, Math.max(x0, x1));
    const minY = Math.max(0, Math.min(y0, y1));
    const maxY = Math.min(this.sizeY - 1, Math.max(y0, y1));
    const minZ = Math.max(0, Math.min(z0, z1));
    const maxZ = Math.min(this.sizeZ - 1, Math.max(z0, z1));
    const packed = color === 0 ? 0 : (0x01000000 | (color & 0xffffff)) >>> 0;
    for (let y = minY; y <= maxY; y++) {
      const yOff = y * this.sizeX * this.sizeZ;
      for (let z = minZ; z <= maxZ; z++) {
        const zOff = yOff + z * this.sizeX;
        for (let x = minX; x <= maxX; x++) {
          this.data[zOff + x] = packed;
        }
      }
    }
  }

  damageVoxel(x: number, y: number, z: number, hitsToBreak: number): { broken: boolean; wear: number } {
    if (!this.inBounds(x, y, z) || y === 0) return { broken: false, wear: 0 };
    const idx = this.index(x, y, z);
    if (this.data[idx] === 0) return { broken: false, wear: 0 };
    const nextDmg = (this.voxelDamage.get(idx) ?? 0) + 1;
    if (nextDmg >= hitsToBreak) {
      this.data[idx] = 0;
      this.voxelDamage.delete(idx);
      this.voxelWear.delete(idx);
      return { broken: true, wear: 0 };
    }
    const wear = Math.min(0.92, nextDmg / hitsToBreak);
    this.voxelDamage.set(idx, nextDmg);
    this.voxelWear.set(idx, wear);
    return { broken: false, wear };
  }

  setWear(x: number, y: number, z: number, wear: number): void {
    if (!this.inBounds(x, y, z)) return;
    const idx = this.index(x, y, z);
    if (wear <= 0) this.voxelWear.delete(idx);
    else this.voxelWear.set(idx, Math.min(0.92, wear));
  }

  getWear(x: number, y: number, z: number): number {
    if (!this.inBounds(x, y, z)) return 0;
    return this.voxelWear.get(this.index(x, y, z)) ?? 0;
  }

  getSurfaceY(x: number, z: number): number {
    const ix = Math.max(0, Math.min(this.sizeX - 1, Math.floor(x)));
    const iz = Math.max(0, Math.min(this.sizeZ - 1, Math.floor(z)));
    for (let y = this.sizeY - 1; y >= 0; y--) {
      if (this.data[this.index(ix, y, iz)] !== 0) {
        return y + 1;
      }
    }
    return 1;
  }

  // Exact 3D DDA voxel raycast (Amanatides & Woo)
  raycast(origin: Vec3, dir: Vec3, maxDist: number): RaycastHit {
    let x = Math.floor(origin.x);
    let y = Math.floor(origin.y);
    let z = Math.floor(origin.z);

    const len = Math.hypot(dir.x, dir.y, dir.z);
    if (len < 1e-6) {
      return { hit: false, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, distance: maxDist, color: 0 };
    }
    const dx = dir.x / len;
    const dy = dir.y / len;
    const dz = dir.z / len;

    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

    const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Infinity;
    const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : Infinity;
    const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : Infinity;

    let tMaxX =
      stepX > 0
        ? (x + 1 - origin.x) * tDeltaX
        : stepX < 0
          ? (origin.x - x) * tDeltaX
          : Infinity;
    let tMaxY =
      stepY > 0
        ? (y + 1 - origin.y) * tDeltaY
        : stepY < 0
          ? (origin.y - y) * tDeltaY
          : Infinity;
    let tMaxZ =
      stepZ > 0
        ? (z + 1 - origin.z) * tDeltaZ
        : stepZ < 0
          ? (origin.z - z) * tDeltaZ
          : Infinity;

    let nx = 0;
    let ny = 0;
    let nz = 0;
    let t = 0;

    while (t <= maxDist) {
      if (this.inBounds(x, y, z)) {
        const raw = this.data[this.index(x, y, z)];
        if (raw !== 0 && t > 0) {
          return {
            hit: true,
            x,
            y,
            z,
            nx,
            ny,
            nz,
            distance: t,
            color: raw & 0xffffff,
          };
        }
      }

      if (tMaxX < tMaxY) {
        if (tMaxX < tMaxZ) {
          x += stepX;
          t = tMaxX;
          tMaxX += tDeltaX;
          nx = -stepX;
          ny = 0;
          nz = 0;
        } else {
          z += stepZ;
          t = tMaxZ;
          tMaxZ += tDeltaZ;
          nx = 0;
          ny = 0;
          nz = -stepZ;
        }
      } else {
        if (tMaxY < tMaxZ) {
          y += stepY;
          t = tMaxY;
          tMaxY += tDeltaY;
          nx = 0;
          ny = -stepY;
          nz = 0;
        } else {
          z += stepZ;
          t = tMaxZ;
          tMaxZ += tDeltaZ;
          nx = 0;
          ny = 0;
          nz = -stepZ;
        }
      }
    }

    return { hit: false, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, distance: maxDist, color: 0 };
  }

  // Classic AoS 3D integer line rasterization for drag-building walls/bridges
  static rasterizeLine(a: Vec3, b: Vec3, maxSteps = 10): Vec3[] {
    const out: Vec3[] = [];
    const x0 = Math.floor(a.x);
    const y0 = Math.floor(a.y);
    const z0 = Math.floor(a.z);
    const x1 = Math.floor(b.x);
    const y1 = Math.floor(b.y);
    const z1 = Math.floor(b.z);

    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const steps = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz));
    if (steps === 0) return [{ x: x0, y: y0, z: z0 }];

    const clampedSteps = Math.min(steps, maxSteps - 1);
    let lastKey = '';
    for (let i = 0; i <= clampedSteps; i++) {
      const t = i / steps;
      const vx = Math.round(x0 + dx * t);
      const vy = Math.round(y0 + dy * t);
      const vz = Math.round(z0 + dz * t);
      const key = `${vx},${vy},${vz}`;
      if (key !== lastKey) {
        out.push({ x: vx, y: vy, z: vz });
        lastKey = key;
      }
    }
    return out;
  }

  // Classic AoS floating block collapse: checks neighbors of removed blocks
  // and collapses any finite connected component not grounded to y === 0.
  findFloatingCollapses(removedBlocks: Vec3[], maxComponentSize = 260): VoxelEdit[] {
    const dirs = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ];
    const visitedGlobal = new Set<number>();
    const collapsed: VoxelEdit[] = [];

    for (const removed of removedBlocks) {
      for (const [dx, dy, dz] of dirs) {
        const sx = removed.x + dx;
        const sy = removed.y + dy;
        const sz = removed.z + dz;
        if (!this.inBounds(sx, sy, sz) || sy === 0) continue;
        const sIdx = this.index(sx, sy, sz);
        if (this.data[sIdx] === 0 || visitedGlobal.has(sIdx)) continue;

        // BFS to check if component reaches y === 0 (or exceeds maxComponentSize)
        const queue: number[] = [sIdx];
        const component: number[] = [sIdx];
        const seen = new Set<number>([sIdx]);
        let grounded = false;
        let qHead = 0;

        while (qHead < queue.length) {
          const cur = queue[qHead++];
          const cy = Math.floor(cur / (this.sizeX * this.sizeZ));
          if (cy <= 1) {
            grounded = true;
            break;
          }
          if (component.length >= maxComponentSize) {
            // Assume huge structures are grounded to prevent massive lag spikes
            grounded = true;
            break;
          }
          const rem = cur - cy * this.sizeX * this.sizeZ;
          const cz = Math.floor(rem / this.sizeX);
          const cx = rem - cz * this.sizeX;

          for (const [ox, oy, oz] of dirs) {
            const nx = cx + ox;
            const ny = cy + oy;
            const nz = cz + oz;
            if (!this.inBounds(nx, ny, nz)) continue;
            const nIdx = this.index(nx, ny, nz);
            if (this.data[nIdx] === 0 || seen.has(nIdx)) continue;
            seen.add(nIdx);
            queue.push(nIdx);
            component.push(nIdx);
          }
        }

        for (const cIdx of component) {
          visitedGlobal.add(cIdx);
        }

        if (!grounded) {
          for (const cIdx of component) {
            const cy = Math.floor(cIdx / (this.sizeX * this.sizeZ));
            const rem = cIdx - cy * this.sizeX * this.sizeZ;
            const cz = Math.floor(rem / this.sizeX);
            const cx = rem - cz * this.sizeX;
            const color = this.data[cIdx] & 0xffffff;
            this.data[cIdx] = 0;
            this.voxelDamage.delete(cIdx);
            collapsed.push({ x: cx, y: cy, z: cz, color: 0 });
            void color;
          }
        }
      }
    }

    return collapsed;
  }

  // Fast Run-Length Encoding for compact WebSocket initial sync
  encodeRLE(): number[] {
    const out: number[] = [];
    const data = this.data;
    const len = data.length;
    if (len === 0) return out;
    let current = data[0];
    let count = 1;
    for (let i = 1; i < len; i++) {
      const val = data[i];
      if (val === current) {
        count++;
      } else {
        out.push(count, current);
        current = val;
        count = 1;
      }
    }
    out.push(count, current);
    return out;
  }

  decodeRLE(rle: number[]): void {
    const data = this.data;
    let cursor = 0;
    for (let i = 0; i < rle.length; i += 2) {
      const count = rle[i];
      const val = rle[i + 1] >>> 0;
      const end = Math.min(data.length, cursor + count);
      data.fill(val, cursor, end);
      cursor = end;
      if (cursor >= data.length) break;
    }
    this.voxelDamage.clear();
  }
}
