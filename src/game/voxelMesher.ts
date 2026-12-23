import * as THREE from 'three';
import { CHUNK_SIZE, MAP_X, MAP_Y, MAP_Z } from '../shared/constants';
import { VoxelWorld } from '../shared/voxelMap';

interface FaceDef {
  dir: [number, number, number];
  corners: [number, number, number][];
  shade: number;
  aoAxes: [
    [[number, number, number], [number, number, number], [number, number, number]],
    [[number, number, number], [number, number, number], [number, number, number]],
    [[number, number, number], [number, number, number], [number, number, number]],
    [[number, number, number], [number, number, number], [number, number, number]]
  ];
}

// 6 voxel faces with exact CCW winding & neighbor AO offsets
const FACES: FaceDef[] = [
  // +Y (top - brightest sunlight)
  {
    dir: [0, 1, 0],
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
    ],
    shade: 1.0,
    aoAxes: [
      [[-1, 1, 0], [0, 1, 1], [-1, 1, 1]],
      [[1, 1, 0], [0, 1, 1], [1, 1, 1]],
      [[1, 1, 0], [0, 1, -1], [1, 1, -1]],
      [[-1, 1, 0], [0, 1, -1], [-1, 1, -1]],
    ],
  },
  // -Y (bottom - darkest)
  {
    dir: [0, -1, 0],
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
    shade: 0.52,
    aoAxes: [
      [[-1, -1, 0], [0, -1, -1], [-1, -1, -1]],
      [[1, -1, 0], [0, -1, -1], [1, -1, -1]],
      [[1, -1, 0], [0, -1, 1], [1, -1, 1]],
      [[-1, -1, 0], [0, -1, 1], [-1, -1, 1]],
    ],
  },
  // +X (east - warm side)
  {
    dir: [1, 0, 0],
    corners: [
      [1, 0, 1],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
    ],
    shade: 0.88,
    aoAxes: [
      [[1, -1, 0], [1, 0, 1], [1, -1, 1]],
      [[1, -1, 0], [1, 0, -1], [1, -1, -1]],
      [[1, 1, 0], [1, 0, -1], [1, 1, -1]],
      [[1, 1, 0], [1, 0, 1], [1, 1, 1]],
    ],
  },
  // -X (west - cooler side)
  {
    dir: [-1, 0, 0],
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
    shade: 0.74,
    aoAxes: [
      [[-1, -1, 0], [-1, 0, -1], [-1, -1, -1]],
      [[-1, -1, 0], [-1, 0, 1], [-1, -1, 1]],
      [[-1, 1, 0], [-1, 0, 1], [-1, 1, 1]],
      [[-1, 1, 0], [-1, 0, -1], [-1, 1, -1]],
    ],
  },
  // +Z (south)
  {
    dir: [0, 0, 1],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    shade: 0.82,
    aoAxes: [
      [[-1, 0, 1], [0, -1, 1], [-1, -1, 1]],
      [[1, 0, 1], [0, -1, 1], [1, -1, 1]],
      [[1, 0, 1], [0, 1, 1], [1, 1, 1]],
      [[-1, 0, 1], [0, 1, 1], [-1, 1, 1]],
    ],
  },
  // -Z (north)
  {
    dir: [0, 0, -1],
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
    shade: 0.7,
    aoAxes: [
      [[1, 0, -1], [0, -1, -1], [1, -1, -1]],
      [[-1, 0, -1], [0, -1, -1], [-1, -1, -1]],
      [[-1, 0, -1], [0, 1, -1], [-1, 1, -1]],
      [[1, 0, -1], [0, 1, -1], [1, 1, -1]],
    ],
  },
];

// Ambient occlusion brightness levels (classic crisp AoS corner darkening)
const AO_LEVELS = [0.56, 0.74, 0.88, 1.0];

function vertexAO(side1: boolean, side2: boolean, corner: boolean): number {
  if (side1 && side2) return 0;
  return 3 - ((side1 ? 1 : 0) + (side2 ? 1 : 0) + (corner ? 1 : 0));
}

// Fast subtle per-voxel brightness variation so walls look handcrafted, not flat
function voxelJitter(x: number, y: number, z: number): number {
  const h = ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) & 0xff;
  return 0.96 + (h / 255) * 0.08;
}

export function buildChunkGeometry(
  world: VoxelWorld,
  cx: number,
  cz: number
): THREE.BufferGeometry | null {
  const startX = cx * CHUNK_SIZE;
  const startZ = cz * CHUNK_SIZE;
  const endX = Math.min(MAP_X, startX + CHUNK_SIZE);
  const endZ = Math.min(MAP_Z, startZ + CHUNK_SIZE);

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  let vertCount = 0;

  for (let y = 0; y < MAP_Y; y++) {
    for (let z = startZ; z < endZ; z++) {
      for (let x = startX; x < endX; x++) {
        const vIdx = world.index(x, y, z);
        const raw = world.data[vIdx];
        if (raw === 0) continue;

        const rBase = ((raw >> 16) & 255) / 255;
        const gBase = ((raw >> 8) & 255) / 255;
        const bBase = (raw & 255) / 255;
        const wear = world.voxelWear.get(vIdx) ?? 0;
        const wearMul = 1 - wear * 0.62;
        const jitter = voxelJitter(x, y, z) * wearMul;

        for (let f = 0; f < 6; f++) {
          const face = FACES[f];
          const nx = x + face.dir[0];
          const ny = y + face.dir[1];
          const nz = z + face.dir[2];

          // Cull hidden internal faces (also cull bottom of y=0)
          if (ny < 0) continue;
          if (nx >= 0 && nx < MAP_X && nz >= 0 && nz < MAP_Z && ny < MAP_Y) {
            if (world.data[world.index(nx, ny, nz)] !== 0) continue;
          } else if (ny < MAP_Y && (nx < 0 || nx >= MAP_X || nz < 0 || nz >= MAP_Z)) {
            // Leave outer map skirt solid-feeling but skip if below surface
            continue;
          }

          const aoVals: [number, number, number, number] = [3, 3, 3, 3];
          for (let c = 0; c < 4; c++) {
            const [s1o, s2o, co] = face.aoAxes[c];
            const s1 = world.isSolidStrict(x + s1o[0], y + s1o[1], z + s1o[2]);
            const s2 = world.isSolidStrict(x + s2o[0], y + s2o[1], z + s2o[2]);
            const cr = world.isSolidStrict(x + co[0], y + co[1], z + co[2]);
            aoVals[c] = vertexAO(s1, s2, cr);
          }

          const faceShade = face.shade * jitter;
          for (let c = 0; c < 4; c++) {
            const corner = face.corners[c];
            positions.push(x + corner[0], y + corner[1], z + corner[2]);
            normals.push(face.dir[0], face.dir[1], face.dir[2]);
            const mul = faceShade * AO_LEVELS[aoVals[c]];
            // Convert sRGB-like authored color to linear for Three.js vertexColors
            colors.push(
              Math.pow(Math.min(1, rBase * mul), 2.1),
              Math.pow(Math.min(1, gBase * mul), 2.1),
              Math.pow(Math.min(1, bBase * mul), 2.1)
            );
          }

          // Flip quad diagonal based on AO to prevent ugly shading seams
          if (aoVals[0] + aoVals[2] > aoVals[1] + aoVals[3]) {
            indices.push(vertCount, vertCount + 1, vertCount + 2);
            indices.push(vertCount, vertCount + 2, vertCount + 3);
          } else {
            indices.push(vertCount + 1, vertCount + 2, vertCount + 3);
            indices.push(vertCount + 1, vertCount + 3, vertCount);
          }
          vertCount += 4;
        }
      }
    }
  }

  if (vertCount === 0) return null;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}
