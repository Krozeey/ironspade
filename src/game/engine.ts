import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  AIRSTRIKE_RADIUS,
  AOS_PALETTE,
  BUILD_REACH,
  CHUNKS_X,
  CHUNKS_Z,
  CHUNK_SIZE,
  DEFAULT_BLOCK_COLOR_INDEX,
  DIG_REACH,
  EYE_HEIGHT_CROUCH,
  EYE_HEIGHT_STAND,
  getMapConfig,
  GRAVITY,
  GRENADE_FUSE_SEC,
  JUMP_SPEED,
  MAP_X,
  MAP_Y,
  MAP_Z,
  MAX_BLOCKS,
  MAX_GRENADES,
  MAX_LINE_BUILD,
  MOVE_SPEED_CROUCH,
  MOVE_SPEED_SPRINT,
  MOVE_SPEED_WALK,
  MOVE_SPEED_WATER,
  PLAYER_HALF_WIDTH,
  PLAYER_HEIGHT_CROUCH,
  PLAYER_HEIGHT_STAND,
  STARTING_BLOCKS,
  STARTING_GRENADES,
  WATER_Y,
  WEAPONS,
} from '../shared/constants';
import { generateMap } from '../shared/mapGenerator';
import type {
  AircraftSnapshot,
  ClientMessage,
  GrenadeSnapshot,
  IntelState,
  KillstreakId,
  MapId,
  PlayerSnapshot,
  TargetDummyState,
  TeamId,
  TentState,
  ToolId,
  Vec3,
  VoxelEdit,
  WeaponId,
} from '../shared/types';
import { VoxelWorld } from '../shared/voxelMap';
import { soundEngine } from './audio';
import {
  buildAirstrikeJetModel,
  buildHeliModel,
  buildIntelModel,
  buildNukeModel,
  buildRangeTargetModel,
  buildTentModel,
  buildUAVModel,
  buildViewmodelSet,
  createSoldierRig,
  type SoldierRig,
} from './models';
import { buildChunkGeometry } from './voxelMesher';

export interface HudSnapshot {
  hp: number;
  tool: ToolId;
  weapon: WeaponId;
  ammoMag: number;
  ammoReserve: number;
  reloading: boolean;
  blocks: number;
  grenades: number;
  cookingFuse: number | null; // 0..1 fraction left
  paletteIndex: number;
  selectedColor: number;
  aiming: boolean;
  crouching: boolean;
  pointerLocked: boolean;
  inTentRange: boolean;
  carryingIntel: boolean;
  playerX: number;
  playerZ: number;
  playerYaw: number;
  hitMarker: { headshot: boolean; killed: boolean; damage: number; at: number } | null;
  damageFlashAt: number;
  attackerAngle: number | null;
  spreadVisual: number;
  lineBuildCount: number;
  cash: number;
  ownedWeapons: WeaponId[];
  uavActive: boolean;
  airstrikeTargeting: boolean;
  mode: 'orbit' | 'play' | 'dead';
  targetLookText: string;
}

interface DebrisParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  rotSpeedX: number;
  rotSpeedZ: number;
  life: number;
  maxLife: number;
  gravity: number;
  scale: number;
}

interface TracerBeam {
  group: THREE.Group;
  start: THREE.Vector3;
  dir: THREE.Vector3;
  dist: number;
  traveled: number;
  speed: number;
  tailLen: number;
}

interface ClientGrenade extends GrenadeSnapshot {
  mesh: THREE.Mesh;
}

export class GameEngine {
  private container: HTMLElement;
  private onSend: (msg: ClientMessage) => void;
  private onHud: (snap: HudSnapshot) => void;
  private onMapCanvasUpdate: () => void;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;
  private frameId = 0;
  private disposed = false;
  private lastFrameTime = performance.now();

  readonly world = new VoxelWorld();
  private mapId: MapId = 'babel';
  private chunkGroup = new THREE.Group();
  private chunkMeshes: (THREE.Mesh | null)[][] = [];
  private chunkMaterial: THREE.MeshStandardMaterial;
  private waterMesh: THREE.Mesh;
  private cloudsGroup = new THREE.Group();
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;

  // Dynamic entities
  private remotePlayers = new Map<string, { data: PlayerSnapshot; rig: SoldierRig; lastX: number; lastZ: number; walkCycle: number }>();
  private intelMeshes = new Map<TeamId, THREE.Group>();
  private intelState: IntelState[] = [];
  private tentMeshes = new Map<string, THREE.Group>();
  private tentState: TentState[] = [];
  private targetMeshes = new Map<string, THREE.Group>();
  private targetState: TargetDummyState[] = [];
  private targetsEnabled = true;
  private grenades = new Map<number, ClientGrenade>();
  private aircraftMap = new Map<
    number,
    {
      data: AircraftSnapshot;
      mesh: THREE.Group;
      rotorMain?: THREE.Group;
      rotorTail?: THREE.Group;
      hpBar?: { group: THREE.Group; fill: THREE.Mesh };
      warningRing?: THREE.Group;
      smokeTimer: number;
    }
  >();
  private airstrikeTargeting = false;
  private airstrikeTargetPos = new THREE.Vector3(MAP_X / 2, 8, MAP_Z / 2);
  private airstrikeRing: THREE.Group;
  private particles: DebrisParticle[] = [];
  private tracers: TracerBeam[] = [];
  private debrisGeo = new THREE.BoxGeometry(0.32, 0.32, 0.32);
  private debrisMatCache = new Map<number, THREE.MeshBasicMaterial>();
  private tracerCoreGeo = new THREE.BoxGeometry(0.13, 0.13, 0.95);
  private tracerTailGeo = new THREE.BoxGeometry(0.08, 0.08, 1);
  private tracerCoreMat = new THREE.MeshBasicMaterial({ color: 0xffe48a, transparent: true, opacity: 0.95 });
  private tracerSniperCoreMat = new THREE.MeshBasicMaterial({ color: 0xfff7b8, transparent: true, opacity: 0.98 });
  private tracerTailBlueMat = new THREE.MeshBasicMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.78 });
  private tracerTailRedMat = new THREE.MeshBasicMaterial({ color: 0xff6b6b, transparent: true, opacity: 0.78 });
  private dirtyChunks = new Set<string>();
  private minimapDirty = false;
  private lastShadowFollowX = -999;
  private lastShadowFollowZ = -999;

  // Ghost block highlight for digging / building / drag-line
  private highlightBox: THREE.LineSegments;
  private linePreviewGroup = new THREE.Group();
  private linePreviewBoxes: THREE.Mesh[] = [];
  private lineBuildStart: Vec3 | null = null;
  private lineBuildEnd: Vec3 | null = null;

  // Viewmodel attached to camera
  private viewmodel: ReturnType<typeof buildViewmodelSet>;
  private vmRecoil = 0;
  private vmSwing = 0;
  private vmWalkPhase = 0;
  private muzzleFlashTimer = 0;
  private vmAdsBlend = 0;

  // Local player state
  private yourId = '';
  private team: TeamId = 'blue';
  private weapon: WeaponId = 'pistol';
  private tool: ToolId = 'weapon';
  private ammoMag = WEAPONS.pistol.magSize;
  private ammoReserve = WEAPONS.pistol.reserveAmmo;
  private reloading = false;
  private reloadTimer = 0;
  private fireCooldown = 0;
  private blocks = STARTING_BLOCKS;
  private grenadesLeft = STARTING_GRENADES;
  private paletteIndex = DEFAULT_BLOCK_COLOR_INDEX;
  private cash = 500;
  private ownedWeapons: WeaponId[] = ['pistol'];

  private px = 20;
  private py = 12;
  private pz = 64;
  private vx = 0;
  private vy = 0;
  private vz = 0;
  private yaw = -Math.PI / 2;
  private pitch = 0;
  private onGround = false;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private eyeHeight = EYE_HEIGHT_STAND;
  private maxFallVy = 0;
  private crouching = false;
  private toggleCrouch = false;
  private sprinting = false;
  private aiming = false;
  private hp = 100;
  private alive = false;
  private mode: 'orbit' | 'play' | 'dead' = 'orbit';
  private carryingIntel = false;

  // Grenade cooking
  private cookingGrenade = false;
  private cookElapsed = 0;
  private lastTickBeep = -1;

  // Feedback
  private hitMarker: HudSnapshot['hitMarker'] = null;
  private damageFlashAt = 0;
  private attackerAngle: number | null = null;
  private stepDist = 0;
  private spreadVisual = 0;
  private deathLookAt = new THREE.Vector3(64, 10, 64);

  // Input flags
  private keys = new Set<string>();
  private mouseLeft = false;
  private mouseRight = false;
  private inputBlocked = false;
  private pointerLocked = false;
  private lastPointerLockExitAt = 0;

  // Timers
  private orbitAngle = 0;
  private lastMoveSend = 0;
  private lastHudPush = 0;
  private hudDirty = true;
  private clockElapsed = 0;

  // Cinematic trailer recording support
  private trailerCaptureMode = false;
  private trailerManualRender = false;
  private cinematicCamera: { pos: THREE.Vector3; lookAt: THREE.Vector3; fov: number } | null = null;
  private preRenderHook: (() => void) | null = null;
  private postRenderHook: (() => void) | null = null;
  private trailerHeli: { group: THREE.Group; rotorMain: THREE.Group; rotorTail: THREE.Group } | null = null;
  private trailerJet: THREE.Group | null = null;
  private trailerUav: THREE.Group | null = null;
  private trailerUavActive = false;
  private trailerViewmodelState: {
    item: WeaponId | 'radio' | 'designator';
    ads: boolean;
    recoil: number;
    muzzleFlash: boolean;
    radioProgress: number;
    targetRingPos?: Vec3 | null;
  } | null = null;
  private trailerPlayersCache: PlayerSnapshot[] = [];
  private trailerActorRigs = new Map<
    string,
    {
      rig: SoldierRig;
      team: TeamId;
      x: number;
      y: number;
      z: number;
      yaw: number;
      walkCycle: number;
      alive: boolean;
      deathFrac: number;
      weapon: WeaponId;
    }
  >();

  // Player radio pull-out animation + Tactical Nuke 3D visuals
  private pendingRadioCall: {
    streak: KillstreakId;
    startedAt: number;
    durationMs: number;
    dispatched: boolean;
  } | null = null;
  private activeNukeVisual: {
    mesh: THREE.Group;
    team: TeamId;
    targetX: number;
    targetZ: number;
    targetY: number;
    startY: number;
    startAt: number;
    impactAt: number;
    elapsedMs: number;
    totalMs: number;
    smokeTimer: number;
  } | null = null;
  private nukeCloudVisual: {
    group: THREE.Group;
    shockwave: THREE.Mesh;
    cap: THREE.Group;
    stem: THREE.Mesh;
    startedAt: number;
    elapsedMs: number;
    durationMs: number;
  } | null = null;

  // Top-down minimap offscreen canvas
  readonly minimapCanvas: HTMLCanvasElement;
  private minimapCtx: CanvasRenderingContext2D;

  // Pre-allocated temp vectors (zero GC in loop)
  private _fwd = new THREE.Vector3();
  private _right = new THREE.Vector3();
  private _rayDir = new THREE.Vector3();

  constructor(
    container: HTMLElement,
    onSend: (msg: ClientMessage) => void,
    onHud: (snap: HudSnapshot) => void,
    onMapCanvasUpdate: () => void
  ) {
    this.container = container;
    this.onSend = onSend;
    this.onHud = onHud;
    this.onMapCanvasUpdate = onMapCanvasUpdate;

    // Detect software WebGL strictly for rendering cost tuning
    this.isSoftwareGl = (() => {
      const probe = document.createElement('canvas');
      const gl = probe.getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      74,
      (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight),
      0.1,
      195
    );
    this.scene.add(this.camera);

    // Environment reflection for metallic gun barrels and latches
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // Warm sunlight + cool sky hemisphere fill (classic bright AoS daylight)
    this.hemiLight = new THREE.HemisphereLight(0xcbe5ff, 0x6b604e, 0.95);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4df, 1.35);
    this.sunLight.position.set(130, 110, 52);
    this.sunLight.castShadow = !this.isSoftwareGl;
    if (!this.isSoftwareGl) {
      this.sunLight.shadow.mapSize.set(1024, 1024);
      this.sunLight.shadow.camera.near = 10;
      this.sunLight.shadow.camera.far = 220;
      this.sunLight.shadow.camera.left = -64;
      this.sunLight.shadow.camera.right = 64;
      this.sunLight.shadow.camera.top = 64;
      this.sunLight.shadow.camera.bottom = -64;
      this.sunLight.shadow.bias = -0.0008;
    }
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    this.sunLight.target.position.set(MAP_X / 2, 6, MAP_Z / 2);

    // Voxel terrain material (vertexColors + baked AO)
    this.chunkMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.02,
    });
    this.scene.add(this.chunkGroup);

    // Init chunk mesh matrix
    for (let cz = 0; cz < CHUNKS_Z; cz++) {
      this.chunkMeshes[cz] = [];
      for (let cx = 0; cx < CHUNKS_X; cx++) {
        this.chunkMeshes[cz][cx] = null;
      }
    }

    // Translucent water sheet extending slightly to horizon so no floating island edges
    const waterGeo = new THREE.PlaneGeometry(MAP_X * 3.5, MAP_Z * 3.5);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x347cb8,
      roughness: 0.24,
      metalness: 0.15,
      transparent: true,
      opacity: 0.78,
    });
    this.waterMesh = new THREE.Mesh(waterGeo, waterMat);
    this.waterMesh.position.set(MAP_X / 2, WATER_Y + 0.04, MAP_Z / 2);
    this.scene.add(this.waterMesh);

    // Classic blocky clouds drifting high overhead
    this.buildClouds();
    this.scene.add(this.cloudsGroup);

    // Wireframe block selector ghost
    const hlGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.02, 1.02, 1.02));
    this.highlightBox = new THREE.LineSegments(
      hlGeo,
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 })
    );
    this.highlightBox.visible = false;
    this.scene.add(this.highlightBox);

    // Line-build preview boxes
    this.scene.add(this.linePreviewGroup);
    const prevGeo = new THREE.BoxGeometry(0.98, 0.98, 0.98);
    const prevMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.45,
      wireframe: false,
    });
    for (let i = 0; i < MAX_LINE_BUILD; i++) {
      const m = new THREE.Mesh(prevGeo, prevMat);
      m.visible = false;
      this.linePreviewBoxes.push(m);
      this.linePreviewGroup.add(m);
    }

    // Viewmodel
    this.viewmodel = buildViewmodelSet();
    this.camera.add(this.viewmodel.root);
    this.viewmodel.root.visible = false;
    this.syncViewmodelColor();

    // Glowing ground targeting circle for calling in airstrikes (Shift+2)
    this.airstrikeRing = this.createTargetRingGroup(AIRSTRIKE_RADIUS, 0xf59e0b);
    this.airstrikeRing.visible = false;
    this.scene.add(this.airstrikeRing);

    // Minimap canvas
    this.minimapCanvas = document.createElement('canvas');
    this.minimapCanvas.width = MAP_X;
    this.minimapCanvas.height = MAP_Z;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;

    // Load immediate default Babel Crossing map for the live server browser backdrop
    const initial = generateMap('babel', this.world);
    this.applyAtmosphere('babel');
    this.rebuildAllChunks();
    this.updateObjectives(undefined, initial.intel, initial.tents);
    this.updateTargets(initial.targets, true);
    this.rebuildMinimapTerrain();

    this.bindEvents();
    this.startLoop();
  }

  private buildClouds(): void {
    const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.88 });
    for (let i = 0; i < 18; i++) {
      const g = new THREE.Group();
      const blocks = 3 + (i % 3);
      for (let b = 0; b < blocks; b++) {
        const w = 8 + ((i * 7 + b * 3) % 10);
        const d = 6 + ((i * 5 + b * 4) % 9);
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, 2.2, d), cloudMat);
        m.position.set(b * 5 - 5, (b % 2) * 1.1, (b % 3) * 2.5 - 2.5);
        g.add(m);
      }
      g.position.set((i * 23) % (MAP_X + 60) - 30, 38 + (i % 4) * 3.5, (i * 31) % (MAP_Z + 60) - 30);
      this.cloudsGroup.add(g);
    }
  }

  private applyAtmosphere(mapId: MapId): void {
    this.mapId = mapId;
    const cfg = getMapConfig(mapId);
    this.scene.background = new THREE.Color(cfg.skyHorizon);
    this.scene.fog = new THREE.Fog(cfg.fogColor, cfg.fogNear, cfg.fogFar);
    (this.waterMesh.material as THREE.MeshStandardMaterial).color.setHex(cfg.waterColor);
  }

  loadMapFromRLE(
    mapId: MapId,
    rle: number[],
    intel: IntelState[],
    tents: TentState[],
    targets: TargetDummyState[],
    targetsEnabled: boolean,
    yourId: string
  ): void {
    this.yourId = yourId;
    this.world.decodeRLE(rle);
    this.applyAtmosphere(mapId);
    this.clearRemoteEntities();
    this.rebuildAllChunks();
    this.updateObjectives(undefined, intel, tents);
    this.updateTargets(targets, targetsEnabled);
    this.rebuildMinimapTerrain();
  }

  private clearRemoteEntities(): void {
    for (const r of this.remotePlayers.values()) {
      this.scene.remove(r.rig.root);
    }
    this.remotePlayers.clear();
    for (const g of this.grenades.values()) {
      this.scene.remove(g.mesh);
    }
    this.grenades.clear();
    for (const m of this.intelMeshes.values()) {
      this.scene.remove(m);
    }
    this.intelMeshes.clear();
    for (const m of this.tentMeshes.values()) {
      this.scene.remove(m);
    }
    this.tentMeshes.clear();
    for (const m of this.targetMeshes.values()) {
      this.scene.remove(m);
    }
    this.targetMeshes.clear();
    for (const ac of this.aircraftMap.values()) {
      this.scene.remove(ac.mesh);
      if (ac.warningRing) this.scene.remove(ac.warningRing);
    }
    this.aircraftMap.clear();
    this.airstrikeTargeting = false;
    this.airstrikeRing.visible = false;
    this.pendingRadioCall = null;
    this.clearNukeVisuals();
    for (const tr of this.tracers) {
      this.scene.remove(tr.group);
    }
    this.tracers = [];
    this.dirtyChunks.clear();
    this.minimapDirty = false;
  }

  private createTargetRingGroup(radius: number, color: number): THREE.Group {
    const g = new THREE.Group();
    const outerGeo = new THREE.RingGeometry(radius - 0.55, radius, 40);
    outerGeo.rotateX(-Math.PI / 2);
    const outerMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const innerGeo = new THREE.RingGeometry(radius * 0.45 - 0.25, radius * 0.45, 32);
    innerGeo.rotateX(-Math.PI / 2);
    const innerMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.6,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const fillGeo = new THREE.CircleGeometry(radius, 36);
    fillGeo.rotateX(-Math.PI / 2);
    const fillMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beamGeo = new THREE.CylinderGeometry(0.18, 0.45, 28, 8, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.y = 14;
    g.add(new THREE.Mesh(fillGeo, fillMat), new THREE.Mesh(outerGeo, outerMat), new THREE.Mesh(innerGeo, innerMat), beam);
    return g;
  }

  private rebuildChunk(cx: number, cz: number): void {
    if (cx < 0 || cx >= CHUNKS_X || cz < 0 || cz >= CHUNKS_Z) return;
    const old = this.chunkMeshes[cz][cx];
    if (old) {
      this.chunkGroup.remove(old);
      old.geometry.dispose();
      this.chunkMeshes[cz][cx] = null;
    }
    const geo = buildChunkGeometry(this.world, cx, cz);
    if (!geo) return;
    const mesh = new THREE.Mesh(geo, this.chunkMaterial);
    mesh.receiveShadow = true;
    mesh.castShadow = !this.isSoftwareGl;
    this.chunkMeshes[cz][cx] = mesh;
    this.chunkGroup.add(mesh);
  }

  private rebuildAllChunks(): void {
    for (let cz = 0; cz < CHUNKS_Z; cz++) {
      for (let cx = 0; cx < CHUNKS_X; cx++) {
        this.rebuildChunk(cx, cz);
      }
    }
  }

  applyVoxelEdits(edits: VoxelEdit[], spawnDebris = true): void {
    let debrisCount = 0;

    for (const e of edits) {
      const prevColor = this.world.getColor(e.x, e.y, e.z);
      const changed = this.world.set(e.x, e.y, e.z, e.color);
      if (!changed) continue;

      if (spawnDebris && e.color === 0 && prevColor !== 0 && debrisCount < 14) {
        const dSq = (e.x - this.px) ** 2 + (e.z - this.pz) ** 2;
        if (dSq < 64 * 64) {
          this.spawnDebris(e.x + 0.5, e.y + 0.5, e.z + 0.5, prevColor, 1);
          debrisCount++;
        }
      }

      const cx = Math.floor(e.x / CHUNK_SIZE);
      const cz = Math.floor(e.z / CHUNK_SIZE);
      this.dirtyChunks.add(`${cx},${cz}`);
      const lx = e.x % CHUNK_SIZE;
      const lz = e.z % CHUNK_SIZE;
      if (lx === 0 && cx > 0) this.dirtyChunks.add(`${cx - 1},${cz}`);
      if (lx === CHUNK_SIZE - 1 && cx < CHUNKS_X - 1) this.dirtyChunks.add(`${cx + 1},${cz}`);
      if (lz === 0 && cz > 0) this.dirtyChunks.add(`${cx},${cz - 1}`);
      if (lz === CHUNK_SIZE - 1 && cz < CHUNKS_Z - 1) this.dirtyChunks.add(`${cx},${cz + 1}`);

      this.updateMinimapPixel(e.x, e.z);
      this.minimapDirty = true;
    }
  }

  applyVoxelDamage(updates: Array<{ x: number; y: number; z: number; wear: number }>): void {
    for (const u of updates) {
      this.world.setWear(u.x, u.y, u.z, u.wear);
      const cx = Math.floor(u.x / CHUNK_SIZE);
      const cz = Math.floor(u.z / CHUNK_SIZE);
      this.dirtyChunks.add(`${cx},${cz}`);
    }
  }

  private flushDirtyChunks(): void {
    if (this.dirtyChunks.size === 0) return;
    const playerCx = this.px / CHUNK_SIZE;
    const playerCz = this.pz / CHUNK_SIZE;
    const sorted = Array.from(this.dirtyChunks).sort((a, b) => {
      const [ax, az] = a.split(',').map(Number);
      const [bx, bz] = b.split(',').map(Number);
      return (ax - playerCx) ** 2 + (az - playerCz) ** 2 - ((bx - playerCx) ** 2 + (bz - playerCz) ** 2);
    });
    const budget = this.isSoftwareGl ? 2 : 4;
    for (let i = 0; i < Math.min(budget, sorted.length); i++) {
      const key = sorted[i];
      this.dirtyChunks.delete(key);
      const [cxStr, czStr] = key.split(',');
      this.rebuildChunk(Number(cxStr), Number(czStr));
    }
    if (this.minimapDirty) {
      this.minimapDirty = false;
      this.onMapCanvasUpdate();
    }
  }

  private rebuildMinimapTerrain(): void {
    const img = this.minimapCtx.createImageData(MAP_X, MAP_Z);
    const data = img.data;
    for (let z = 0; z < MAP_Z; z++) {
      for (let x = 0; x < MAP_X; x++) {
        let topY = -1;
        let col = 0x347cb8;
        for (let y = MAP_Y - 1; y >= 0; y--) {
          const raw = this.world.data[this.world.index(x, y, z)];
          if (raw !== 0) {
            topY = y;
            col = raw & 0xffffff;
            break;
          }
        }
        const i = (z * MAP_X + x) * 4;
        if (topY <= WATER_Y - 1) {
          data[i] = 52;
          data[i + 1] = 124;
          data[i + 2] = 184;
          data[i + 3] = 255;
        } else {
          const shade = 0.72 + Math.min(0.45, topY * 0.025);
          data[i] = Math.min(255, ((col >> 16) & 255) * shade);
          data[i + 1] = Math.min(255, ((col >> 8) & 255) * shade);
          data[i + 2] = Math.min(255, (col & 255) * shade);
          data[i + 3] = 255;
        }
      }
    }
    this.minimapCtx.putImageData(img, 0, 0);
    this.onMapCanvasUpdate();
  }

  private updateMinimapPixel(x: number, z: number): void {
    if (x < 0 || x >= MAP_X || z < 0 || z >= MAP_Z) return;
    let topY = -1;
    let col = 0x347cb8;
    for (let y = MAP_Y - 1; y >= 0; y--) {
      const raw = this.world.data[this.world.index(x, y, z)];
      if (raw !== 0) {
        topY = y;
        col = raw & 0xffffff;
        break;
      }
    }
    if (topY <= WATER_Y - 1) {
      this.minimapCtx.fillStyle = '#347cb8';
    } else {
      const shade = 0.72 + Math.min(0.45, topY * 0.025);
      const r = Math.min(255, Math.round(((col >> 16) & 255) * shade));
      const g = Math.min(255, Math.round(((col >> 8) & 255) * shade));
      const b = Math.min(255, Math.round((col & 255) * shade));
      this.minimapCtx.fillStyle = `rgb(${r},${g},${b})`;
    }
    this.minimapCtx.fillRect(x, z, 1, 1);
  }

  updateObjectives(_scores: { blue: number; green: number; limit: number } | undefined, intel: IntelState[], tents: TentState[]): void {
    this.intelState = intel;
    this.tentState = tents;

    // Sync Intel briefcase meshes
    const seenTeams = new Set<TeamId>();
    for (const item of intel) {
      seenTeams.add(item.team);
      let mesh = this.intelMeshes.get(item.team);
      if (!mesh) {
        mesh = buildIntelModel(item.team);
        this.intelMeshes.set(item.team, mesh);
        this.scene.add(mesh);
      }
      mesh.visible = item.carrierId === null;
      mesh.position.set(item.x, item.y + 0.3, item.z);
    }
    for (const [t, mesh] of this.intelMeshes.entries()) {
      if (!seenTeams.has(t)) {
        this.scene.remove(mesh);
        this.intelMeshes.delete(t);
      }
    }

    // Sync Command Post / Tent meshes
    const seenTents = new Set<string>();
    for (const tent of tents) {
      seenTents.add(tent.id);
      let mesh = this.tentMeshes.get(tent.id);
      if (!mesh || mesh.userData.team !== tent.team) {
        if (mesh) this.scene.remove(mesh);
        mesh = buildTentModel(tent.team, tent.label);
        mesh.userData.team = tent.team;
        this.tentMeshes.set(tent.id, mesh);
        this.scene.add(mesh);
      }
      mesh.position.set(tent.x, tent.y - 1, tent.z);
    }
    for (const [id, mesh] of this.tentMeshes.entries()) {
      if (!seenTents.has(id)) {
        this.scene.remove(mesh);
        this.tentMeshes.delete(id);
      }
    }
  }

  updateTargets(targets: TargetDummyState[], enabled: boolean): void {
    this.targetState = targets;
    this.targetsEnabled = enabled;
    const seen = new Set<string>();
    for (const t of targets) {
      seen.add(t.id);
      let mesh = this.targetMeshes.get(t.id);
      if (!mesh) {
        mesh = buildRangeTargetModel();
        this.targetMeshes.set(t.id, mesh);
        this.scene.add(mesh);
      }
      mesh.visible = enabled && t.alive;
      mesh.position.set(t.x, t.y, t.z);
      mesh.rotation.y = t.yaw;
    }
    for (const [id, mesh] of this.targetMeshes.entries()) {
      if (!seen.has(id)) {
        this.scene.remove(mesh);
        this.targetMeshes.delete(id);
      }
    }
  }

  syncPlayers(players: PlayerSnapshot[]): void {
    const seen = new Set<string>();
    for (const p of players) {
      if (p.id === this.yourId) {
        this.carryingIntel = p.carryingIntel;
        continue;
      }
      seen.add(p.id);
      let entry = this.remotePlayers.get(p.id);
      if (!entry || entry.data.team !== p.team) {
        if (entry) this.scene.remove(entry.rig.root);
        const rig = createSoldierRig(p.name, p.team, p.team === this.team);
        this.scene.add(rig.root);
        entry = { data: p, rig, lastX: p.x, lastZ: p.z, walkCycle: 0 };
        this.remotePlayers.set(p.id, entry);
      }
      entry.data = p;
      entry.rig.nameSprite.visible = p.alive && p.team === this.team && !this.trailerCaptureMode;
      entry.rig.root.visible = p.alive && !this.trailerCaptureMode;
      entry.rig.intelBack.visible = p.carryingIntel;
      entry.rig.carrierBeacon.visible = p.alive && p.carryingIntel && !this.trailerCaptureMode;

      // Update held weapon/tool visibility
      const activeKey = p.tool === 'weapon' ? p.weapon : p.tool;
      for (const [k, m] of Object.entries(entry.rig.gunMeshes)) {
        m.visible = k === activeKey;
      }
      if (p.tool === 'block' && entry.rig.blockMesh) {
        (entry.rig.blockMesh.material as THREE.MeshStandardMaterial).color.setHex(p.blockColor);
      }
    }

    for (const [id, entry] of this.remotePlayers.entries()) {
      if (!seen.has(id)) {
        this.scene.remove(entry.rig.root);
        this.remotePlayers.delete(id);
      }
    }
    this.trailerPlayersCache = players;
  }

  getRemotePlayers(): PlayerSnapshot[] {
    return Array.from(this.remotePlayers.values()).map((r) => r.data);
  }

  getIntelState(): IntelState[] {
    return this.intelState;
  }

  getTentState(): TentState[] {
    return this.tentState;
  }

  spawnLocalPlayer(p: PlayerSnapshot): void {
    this.team = p.team;
    this.weapon = p.weapon;
    this.cash = p.cash;
    this.ownedWeapons = [...p.ownedWeapons];
    this.px = p.x;
    this.py = p.y;
    this.pz = p.z;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.yaw = p.yaw;
    this.pitch = 0;
    this.camera.up.set(0, 1, 0);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(0, this.yaw, 0);
    this.hp = 100;
    this.alive = true;
    this.mode = 'play';
    this.carryingIntel = false;
    this.crouching = false;
    this.toggleCrouch = false;
    this.aiming = false;
    this.cookingGrenade = false;
    this.tool = 'weapon';
    this.ammoMag = WEAPONS[this.weapon].magSize;
    this.ammoReserve = WEAPONS[this.weapon].reserveAmmo;
    this.reloading = false;
    this.blocks = STARTING_BLOCKS;
    this.grenadesLeft = STARTING_GRENADES;
    this.viewmodel.root.visible = true;
    this.refreshViewmodelTool();
    this.hudDirty = true;

    // Refresh teammate name tags for new team
    for (const r of this.remotePlayers.values()) {
      r.rig.nameSprite.visible = r.data.alive && r.data.team === this.team;
    }
  }

  setDeadState(killerX?: number, killerZ?: number): void {
    this.alive = false;
    this.mode = 'dead';
    this.aiming = false;
    this.airstrikeTargeting = false;
    this.airstrikeRing.visible = false;
    this.pendingRadioCall = null;
    this.cookingGrenade = false;
    this.viewmodel.root.visible = false;
    this.highlightBox.visible = false;
    this.deathLookAt.set(killerX ?? this.px, this.py + 1.5, killerZ ?? this.pz);
    this.exitPointerLock();
    this.hudDirty = true;
  }

  setOrbitMode(): void {
    this.mode = 'orbit';
    this.alive = false;
    this.viewmodel.root.visible = false;
    this.highlightBox.visible = false;
    this.exitPointerLock();
    this.hudDirty = true;
  }

  setInputBlocked(blocked: boolean): void {
    this.inputBlocked = blocked;
    if (blocked) {
      this.keys.clear();
      this.mouseLeft = false;
      this.mouseRight = false;
      this.aiming = false;
      this.lineBuildStart = null;
    }
  }

  requestPointerLock(fromGesture = false): void {
    soundEngine.unlock();
    if (this.mode !== 'play' || !this.renderer.domElement.requestPointerLock) return;
    if (document.pointerLockElement === this.renderer.domElement) return;
    if (!fromGesture && performance.now() - this.lastPointerLockExitAt < 1350) {
      return;
    }
    try {
      const maybePromise = this.renderer.domElement.requestPointerLock() as unknown;
      if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
        (maybePromise as Promise<void>).catch(() => {
          // Ignore browser cooldown / gesture rejection after exiting pointer lock
        });
      }
    } catch {
      // Ignore synchronous rejection when triggered indirectly
    }
  }

  exitPointerLock(): void {
    if (document.pointerLockElement && document.exitPointerLock) {
      try {
        const maybePromise = document.exitPointerLock() as unknown;
        if (maybePromise && typeof (maybePromise as Promise<void>).catch === 'function') {
          (maybePromise as Promise<void>).catch(() => {
            // Ignore
          });
        }
      } catch {
        // Ignore
      }
    }
  }

  handleResupply(hp: number): void {
    const needed =
      this.hp < hp ||
      this.blocks < MAX_BLOCKS ||
      this.grenadesLeft < MAX_GRENADES ||
      this.ammoReserve < WEAPONS[this.weapon].reserveAmmo;
    this.hp = hp;
    this.blocks = MAX_BLOCKS;
    this.grenadesLeft = MAX_GRENADES;
    this.ammoReserve = WEAPONS[this.weapon].reserveAmmo;
    if (needed) soundEngine.playResupply();
    this.hudDirty = true;
  }

  handleDamageTaken(hp: number, attackerX: number, attackerZ: number): void {
    this.hp = hp;
    this.damageFlashAt = performance.now();
    this.attackerAngle = Math.atan2(attackerX - this.px, attackerZ - this.pz) - this.yaw;
    soundEngine.playDamage();
    this.hudDirty = true;
  }

  handleHitConfirm(headshot: boolean, killed: boolean, damage = 0): void {
    this.hitMarker = { headshot, killed, damage, at: performance.now() };
    soundEngine.playHit(headshot, killed);
    this.hudDirty = true;
    this.lastHudPush = 0; // force immediate HUD update for snappy hitmarkers
  }

  applyCashUpdate(cash: number, ownedWeapons: WeaponId[], equippedWeapon: WeaponId, delta?: number): void {
    const weaponChanged = equippedWeapon !== this.weapon;
    this.cash = cash;
    this.ownedWeapons = [...ownedWeapons];
    if (weaponChanged) {
      this.weapon = equippedWeapon;
      this.ammoMag = WEAPONS[this.weapon].magSize;
      this.ammoReserve = WEAPONS[this.weapon].reserveAmmo;
      this.reloading = false;
      this.aiming = false;
      this.tool = 'weapon';
      this.refreshViewmodelTool();
    }
    if (delta && delta < 0) {
      soundEngine.playBuy();
    }
    this.hudDirty = true;
    this.lastHudPush = 0;
  }

  addGrenade(g: GrenadeSnapshot): void {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.26, 0.34, 0.26),
      new THREE.MeshStandardMaterial({ color: 0x4b5d34, roughness: 0.72, metalness: 0.15 })
    );
    mesh.position.set(g.x, g.y, g.z);
    this.scene.add(mesh);
    this.grenades.set(g.id, { ...g, mesh });
  }

  explodeGrenadeVisual(id: number, x: number, y: number, z: number, edits: VoxelEdit[]): void {
    const g = this.grenades.get(id);
    if (g) {
      this.scene.remove(g.mesh);
      this.grenades.delete(id);
    }
    this.applyVoxelEdits(edits, true);
    const dist = Math.hypot(x - this.px, y - this.py, z - this.pz);
    soundEngine.playExplosion(dist);

    if (dist < 110) {
      // Explosion fireball + rising dark smoke puffs
      this.spawnDebris(x, y + 0.4, z, 0xffaa33, 8, 1.8);
      this.spawnDebris(x, y + 0.5, z, 0x3b3d40, 10, 2.2);
      this.spawnDebris(x, y + 0.3, z, 0x6e5339, 8, 1.1);
    }
  }

  hasFriendlyUav(): boolean {
    for (const ac of this.aircraftMap.values()) {
      if (ac.data.kind === 'uav' && ac.data.team === this.team) return true;
    }
    return false;
  }

  toggleAirstrikeTargeting(enable?: boolean): void {
    const next = enable !== undefined ? enable : !this.airstrikeTargeting;
    if (!this.alive && next) return;
    this.airstrikeTargeting = next;
    this.aiming = false;
    this.cookingGrenade = false;
    this.lineBuildStart = null;
    this.airstrikeRing.visible = next;
    this.refreshViewmodelTool();
    this.hudDirty = true;
  }

  syncAircraft(list: AircraftSnapshot[]): void {
    const seen = new Set<number>();
    for (const ac of list) {
      seen.add(ac.id);
      let entry = this.aircraftMap.get(ac.id);
      if (!entry) {
        if (ac.kind === 'uav') {
          const built = buildUAVModel(ac.team);
          built.group.position.set(ac.x, ac.y, ac.z);
          this.scene.add(built.group);
          entry = { data: ac, mesh: built.group, hpBar: built.hpBar, smokeTimer: 0 };
        } else if (ac.kind === 'heli') {
          const built = buildHeliModel(ac.team);
          built.group.position.set(ac.x, ac.y, ac.z);
          this.scene.add(built.group);
          entry = {
            data: ac,
            mesh: built.group,
            rotorMain: built.rotorMain,
            rotorTail: built.rotorTail,
            hpBar: built.hpBar,
            smokeTimer: 0,
          };
        } else {
          const jet = buildAirstrikeJetModel(ac.team);
          jet.position.set(ac.x, ac.y, ac.z);
          jet.rotation.y = ac.yaw;
          this.scene.add(jet);
          const warningRing = this.createTargetRingGroup(ac.radius ?? AIRSTRIKE_RADIUS, 0xef4444);
          const tx = ac.targetX ?? MAP_X / 2;
          const tz = ac.targetZ ?? MAP_Z / 2;
          const ty = Math.max(2, this.world.getSurfaceY(tx, tz));
          warningRing.position.set(tx, ty + 0.15, tz);
          this.scene.add(warningRing);
          soundEngine.playJetFlyby();
          entry = { data: ac, mesh: jet, warningRing, smokeTimer: 0 };
        }
        this.aircraftMap.set(ac.id, entry);
      } else {
        entry.data = ac;
      }

      if (entry.hpBar) {
        const frac = Math.max(0.05, Math.min(1, ac.hp / Math.max(1, ac.maxHp)));
        entry.hpBar.fill.scale.x = frac;
        entry.hpBar.fill.position.x = -(1 - frac) * 2.6;
        (entry.hpBar.fill.material as THREE.MeshBasicMaterial).color.setHex(
          frac > 0.55 ? 0x22c55e : frac > 0.25 ? 0xf59e0b : 0xef4444
        );
      }
      if (entry.warningRing) {
        entry.warningRing.visible = !ac.dropped;
      }
    }

    for (const [id, entry] of this.aircraftMap.entries()) {
      if (!seen.has(id)) {
        this.scene.remove(entry.mesh);
        if (entry.warningRing) this.scene.remove(entry.warningRing);
        this.aircraftMap.delete(id);
      }
    }
    this.hudDirty = true;
  }

  handleAircraftDestroy(_id: number, _kind: KillstreakId, x: number, y: number, z: number): void {
    const dist = Math.hypot(x - this.px, y - this.py, z - this.pz);
    soundEngine.playAircraftBoom(dist);
    this.spawnDebris(x, y, z, 0xff9f1c, 16, 2.8);
    this.spawnDebris(x, y, z, 0x2f3542, 16, 3.0);
  }

  handleAirstrikeBomb(x: number, y: number, z: number, edits: VoxelEdit[]): void {
    this.applyVoxelEdits(edits, true);
    const dist = Math.hypot(x - this.px, y - this.py, z - this.pz);
    soundEngine.playExplosion(dist * 0.72);
    this.spawnDebris(x, y + 0.8, z, 0xff9800, 12, 2.6);
    this.spawnDebris(x, y + 1.2, z, 0x2b2d30, 12, 2.8);
    this.spawnDebris(x, y + 0.5, z, 0x6e5339, 10, 1.4);
  }

  spawnTracer(from: Vec3, to: Vec3, team: TeamId, weapon: WeaponId, ownerId: string): void {
    if (this.trailerCaptureMode && ownerId !== 'trailer' && ownerId !== 'trailer-heli') {
      return;
    }
    const start = new THREE.Vector3(from.x, from.y, from.z);
    const end = new THREE.Vector3(to.x, to.y, to.z);
    const dist = start.distanceTo(end);
    if (dist < 0.25) return;
    if (this.tracers.length > 56) {
      const oldest = this.tracers.shift()!;
      this.scene.remove(oldest.group);
    }

    const dir = end.clone().sub(start).normalize();
    const isSniper = weapon === 'sniper';
    const isShotgun = weapon === 'shotgun';
    const speed = isSniper ? 185 : isShotgun ? 115 : weapon === 'rifle' ? 150 : 128;
    const tailLen = Math.min(dist, isSniper ? 11.5 : isShotgun ? 3.8 : 6.2);

    const group = new THREE.Group();
    const coreMesh = new THREE.Mesh(
      this.tracerCoreGeo,
      isSniper ? this.tracerSniperCoreMat : this.tracerCoreMat
    );
    group.add(coreMesh);

    const tailMesh = new THREE.Mesh(
      this.tracerTailGeo,
      team === 'blue' ? this.tracerTailBlueMat : this.tracerTailRedMat
    );
    tailMesh.scale.set(isSniper ? 1.2 : 1, isSniper ? 1.2 : 1, tailLen);
    tailMesh.position.z = -tailLen * 0.5;
    group.add(tailMesh);

    group.position.copy(start);
    group.lookAt(end);
    this.scene.add(group);

    this.tracers.push({
      group,
      start,
      dir,
      dist,
      traveled: 0,
      speed,
      tailLen,
    });

    if (ownerId !== this.yourId && ownerId !== 'trailer' && ownerId !== 'trailer-heli') {
      const soundDist = Math.hypot(from.x - this.px, from.y - this.py, from.z - this.pz);
      soundEngine.playShot(weapon, soundDist);
    }
  }

  startRadioCallIn(streak: 'heli' | 'nuke' | 'uav'): void {
    if (!this.alive || this.pendingRadioCall) return;
    if (this.airstrikeTargeting) {
      this.airstrikeTargeting = false;
      this.airstrikeRing.visible = false;
    }
    this.aiming = false;
    this.cookingGrenade = false;
    this.lineBuildStart = null;
    this.reloading = false;
    this.pendingRadioCall = {
      streak,
      startedAt: performance.now(),
      durationMs: 920,
      dispatched: false,
    };
    soundEngine.playRadioCall(streak);
    this.refreshViewmodelTool();
    this.hudDirty = true;
  }

  spawnNukeIncoming(team: TeamId, impactAt: number, targetX: number, targetZ: number): void {
    if (this.activeNukeVisual) {
      this.scene.remove(this.activeNukeVisual.mesh);
    }
    const mesh = buildNukeModel(team);
    const targetY = Math.max(3, this.world.getSurfaceY(targetX, targetZ));
    const startY = 148;
    const nowMs = Date.now();
    mesh.position.set(targetX, startY, targetZ);
    this.scene.add(mesh);
    this.activeNukeVisual = {
      mesh,
      team,
      targetX,
      targetZ,
      targetY,
      startY,
      startAt: nowMs,
      impactAt,
      elapsedMs: 0,
      totalMs: Math.max(500, impactAt - nowMs),
      smokeTimer: 0,
    };
  }

  detonateNukeVisual(x: number, y: number, z: number, edits: VoxelEdit[]): void {
    if (edits.length > 0) {
      this.applyVoxelEdits(edits, true);
    }
    if (this.activeNukeVisual) {
      this.scene.remove(this.activeNukeVisual.mesh);
      this.activeNukeVisual = null;
    }
    if (this.nukeCloudVisual) {
      this.scene.remove(this.nukeCloudVisual.group);
      this.nukeCloudVisual = null;
    }
    if (!this.trailerCaptureMode) {
      soundEngine.playNukeDetonation();
    }
    this.spawnDebris(x, y + 2, z, 0xffaa33, 24, 3.8);
    this.spawnDebris(x, y + 3, z, 0xfef08a, 18, 3.4);
    this.spawnDebris(x, y + 2, z, 0x374151, 20, 3.6);

    const group = new THREE.Group();
    group.position.set(x, y, z);

    const ringGeo = new THREE.RingGeometry(2.4, 4.2, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const shockwave = new THREE.Mesh(ringGeo, ringMat);
    shockwave.position.y = 0.6;
    group.add(shockwave);

    const stemMat = new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.92 });
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 4.4, 24, 12), stemMat);
    stem.position.y = 12;
    group.add(stem);

    const cap = new THREE.Group();
    cap.position.y = 24;
    const innerGlow = new THREE.Mesh(
      new THREE.DodecahedronGeometry(9.5, 1),
      new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.95 })
    );
    const midFire = new THREE.Mesh(
      new THREE.DodecahedronGeometry(12.2, 1),
      new THREE.MeshBasicMaterial({ color: 0xea580c, transparent: true, opacity: 0.85 })
    );
    midFire.scale.set(1.25, 0.72, 1.25);
    const outerSmoke = new THREE.Mesh(
      new THREE.DodecahedronGeometry(14.5, 1),
      new THREE.MeshBasicMaterial({ color: 0x374151, transparent: true, opacity: 0.72 })
    );
    outerSmoke.scale.set(1.35, 0.62, 1.35);
    outerSmoke.position.y = 3.2;
    cap.add(outerSmoke, midFire, innerGlow);
    group.add(cap);

    this.scene.add(group);
    this.nukeCloudVisual = {
      group,
      shockwave,
      cap,
      stem,
      startedAt: performance.now(),
      elapsedMs: 0,
      durationMs: 5600,
    };
  }

  clearNukeVisuals(): void {
    if (this.activeNukeVisual) {
      this.scene.remove(this.activeNukeVisual.mesh);
      this.activeNukeVisual = null;
    }
    if (this.nukeCloudVisual) {
      this.scene.remove(this.nukeCloudVisual.group);
      this.nukeCloudVisual = null;
    }
  }

  getWebGLCanvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  setTrailerCaptureMode(active: boolean): void {
    this.trailerCaptureMode = active;
    if (active) {
      this.sunLight.castShadow = false;
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(1280, 720, false);
      this.camera.aspect = 1280 / 720;
      this.camera.updateProjectionMatrix();
      for (const tr of this.tracers) {
        this.scene.remove(tr.group);
      }
      this.tracers.length = 0;
      for (const entry of this.remotePlayers.values()) {
        entry.rig.root.visible = false;
      }
    } else {
      this.trailerCaptureMode = false;
      this.setTrailerManualRender(false);
      this.clearTrailerActors();
      this.trailerViewmodelState = null;
      this.trailerUavActive = false;
      this.sunLight.castShadow = !this.isSoftwareGl;
      this.renderer.shadowMap.autoUpdate = true;
      this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.5));
      for (const entry of this.remotePlayers.values()) {
        entry.rig.root.visible = entry.data.alive;
        entry.rig.nameSprite.visible = entry.data.alive && entry.data.team === this.team;
      }
      this.onResize();
    }
  }

  setTrailerManualRender(active: boolean): void {
    if (this.trailerManualRender === active) return;
    this.trailerManualRender = active;
    if (active) {
      cancelAnimationFrame(this.frameId);
      clearTimeout(this.frameId);
      this.frameId = 0;
    } else if (!this.disposed) {
      this.lastFrameTime = performance.now();
      this.startLoop();
    }
  }

  renderTrailerStep(dt: number): void {
    if (this.disposed) return;
    if (this.preRenderHook) {
      this.preRenderHook();
    }
    this.applyCameraOrPhysicsStep(dt);
    this.updateWorldVisuals(dt);
    this.renderer.render(this.scene, this.camera);
    if (this.postRenderHook) {
      this.postRenderHook();
    }
  }

  setPreRenderHook(fn: (() => void) | null): void {
    this.preRenderHook = fn;
  }

  setPostRenderHook(fn: (() => void) | null): void {
    this.postRenderHook = fn;
  }

  setCinematicCamera(pos: Vec3 | null, lookAt?: Vec3, fov = 58): void {
    if (!pos || !lookAt) {
      this.cinematicCamera = null;
      this.trailerViewmodelState = null;
      this.camera.fov = 74;
      this.camera.updateProjectionMatrix();
      return;
    }
    this.cinematicCamera = {
      pos: new THREE.Vector3(pos.x, pos.y, pos.z),
      lookAt: new THREE.Vector3(lookAt.x, lookAt.y, lookAt.z),
      fov,
    };
  }

  setTrailerViewmodel(
    state: {
      item: WeaponId | 'radio' | 'designator';
      ads?: boolean;
      recoil?: number;
      muzzleFlash?: boolean;
      radioProgress?: number;
      targetRingPos?: Vec3 | null;
    } | null
  ): void {
    if (!state) {
      this.trailerViewmodelState = null;
      return;
    }
    this.trailerViewmodelState = {
      item: state.item,
      ads: Boolean(state.ads),
      recoil: state.recoil ?? 0,
      muzzleFlash: Boolean(state.muzzleFlash),
      radioProgress: state.radioProgress ?? 0,
      targetRingPos: state.targetRingPos ?? null,
    };
  }

  setTrailerUavOverlay(active: boolean): void {
    this.trailerUavActive = active;
  }

  getTrailerSceneData(): { players: PlayerSnapshot[] } {
    if (this.trailerActorRigs.size > 0) {
      const list: PlayerSnapshot[] = [];
      for (const [id, a] of this.trailerActorRigs.entries()) {
        if (!a.rig.root.visible) continue;
        list.push({
          id,
          name: id,
          team: a.team,
          weapon: a.weapon,
          tool: 'weapon',
          x: a.x,
          y: a.y,
          z: a.z,
          yaw: a.yaw,
          pitch: 0,
          crouching: false,
          sprinting: true,
          aiming: false,
          alive: a.alive,
          hp: a.alive ? 100 : 0,
          kills: 0,
          deaths: 0,
          score: 0,
          ping: 12,
          blockColor: 0,
          carryingIntel: false,
          cash: 0,
          ownedWeapons: [a.weapon],
          respawnAt: 0,
        });
      }
      return { players: list };
    }
    return {
      players: this.trailerPlayersCache,
    };
  }

  syncTrailerActors(
    actors: Array<{
      id: string;
      name: string;
      team: TeamId;
      weapon: WeaponId;
      x: number;
      y: number;
      z: number;
      yaw: number;
      alive: boolean;
      crouching?: boolean;
      moving?: boolean;
      visible?: boolean;
    }>,
    dt: number
  ): void {
    const seen = new Set<string>();
    for (const a of actors) {
      seen.add(a.id);
      let entry = this.trailerActorRigs.get(a.id);
      if (!entry || entry.team !== a.team) {
        if (entry) this.scene.remove(entry.rig.root);
        const rig = createSoldierRig(a.name, a.team, a.team === 'blue');
        this.scene.add(rig.root);
        entry = {
          rig,
          team: a.team,
          x: a.x,
          y: a.y,
          z: a.z,
          yaw: a.yaw,
          walkCycle: (a.x + a.z) * 0.4,
          alive: a.alive,
          deathFrac: a.alive ? 0 : 1,
          weapon: a.weapon,
        };
        this.trailerActorRigs.set(a.id, entry);
      }

      const vis = a.visible !== false;
      entry.rig.root.visible = vis;
      entry.x = a.x;
      entry.y = a.y;
      entry.z = a.z;
      entry.yaw = a.yaw;
      entry.alive = a.alive;
      entry.weapon = a.weapon;

      for (const [k, m] of Object.entries(entry.rig.gunMeshes)) {
        m.visible = k === a.weapon;
      }
      entry.rig.nameSprite.visible = vis && a.alive && a.team === 'blue';

      if (!a.alive) {
        entry.deathFrac = Math.min(1, entry.deathFrac + dt * 4.5);
      } else {
        entry.deathFrac = 0;
      }

      entry.rig.root.position.set(a.x, a.y + entry.deathFrac * 0.25, a.z);
      entry.rig.root.rotation.order = 'YXZ';
      entry.rig.root.rotation.y = a.yaw;
      entry.rig.root.rotation.x = -entry.deathFrac * (Math.PI * 0.48);

      const crouchScale = a.crouching ? 0.74 : 1.0;
      entry.rig.bodyGroup.scale.y = THREE.MathUtils.damp(entry.rig.bodyGroup.scale.y, crouchScale, 14, dt);

      if (a.alive && a.moving !== false) {
        entry.walkCycle += dt * 11.5;
      } else {
        entry.walkCycle *= 0.82;
      }
      const swing = a.alive ? Math.sin(entry.walkCycle) * 0.58 : 0;
      entry.rig.leftLeg.rotation.x = swing;
      entry.rig.rightLeg.rotation.x = -swing;

      entry.rig.uavArrow.visible = vis && this.trailerUavActive && a.alive && a.team === 'green';
      if (entry.rig.uavArrow.visible) {
        const dist = this.camera.position.distanceTo(entry.rig.root.position);
        const distScale = Math.max(1.15, Math.min(3.5, dist / 24));
        entry.rig.uavArrow.position.y = 3.7 + Math.sin(this.clockElapsed * 6.0 + a.x) * 0.22;
        entry.rig.uavArrow.scale.set(1.4 * distScale, 1.4 * distScale, 1);
      }
    }

    for (const [id, entry] of this.trailerActorRigs.entries()) {
      if (!seen.has(id)) {
        this.scene.remove(entry.rig.root);
        this.trailerActorRigs.delete(id);
      }
    }
  }

  clearTrailerActors(): void {
    for (const entry of this.trailerActorRigs.values()) {
      this.scene.remove(entry.rig.root);
    }
    this.trailerActorRigs.clear();
  }

  updateTrailerUav(x: number, y: number, z: number, yaw: number, visible: boolean): void {
    if (!this.trailerUav) {
      const built = buildUAVModel('blue');
      built.hpBar.group.visible = false;
      this.scene.add(built.group);
      this.trailerUav = built.group;
    }
    this.trailerUav.visible = visible;
    this.trailerUav.position.set(x, y, z);
    this.trailerUav.rotation.y = yaw;
  }

  updateTrailerHeli(x: number, y: number, z: number, yaw: number, visible: boolean): void {
    if (!this.trailerHeli) {
      const built = buildHeliModel('blue');
      built.hpBar.group.visible = false;
      this.scene.add(built.group);
      this.trailerHeli = { group: built.group, rotorMain: built.rotorMain, rotorTail: built.rotorTail };
    }
    this.trailerHeli.group.visible = visible;
    this.trailerHeli.group.position.set(x, y, z);
    this.trailerHeli.group.rotation.y = yaw;
    this.trailerHeli.rotorMain.rotation.y = this.clockElapsed * 26;
    this.trailerHeli.rotorTail.rotation.x = this.clockElapsed * 34;
  }

  updateTrailerJet(x: number, y: number, z: number, yaw: number, visible: boolean): void {
    if (!this.trailerJet) {
      this.trailerJet = buildAirstrikeJetModel('blue');
      this.scene.add(this.trailerJet);
    }
    this.trailerJet.visible = visible;
    this.trailerJet.position.set(x, y, z);
    this.trailerJet.rotation.y = yaw;
  }

  triggerTrailerHitSpark(x: number, y: number, z: number, color = 0xfef08a): void {
    this.spawnDebris(x, y, z, color, 5, 0.72);
  }

  triggerTrailerKillBurst(x: number, y: number, z: number): void {
    this.spawnDebris(x, y + 1.25, z, 0xef4444, 14, 1.9);
    this.spawnDebris(x, y + 1.45, z, 0x991b1b, 8, 1.5);
  }

  triggerTrailerExplosion(x: number, y: number, z: number): void {
    const sy = y > 1 ? y : Math.max(2, this.world.getSurfaceY(x, z));
    this.spawnDebris(x, sy + 0.9, z, 0xff9800, 14, 2.8);
    this.spawnDebris(x, sy + 1.4, z, 0x2b2d30, 12, 3.0);
    this.spawnDebris(x, sy + 0.5, z, 0xfef08a, 8, 1.9);
  }

  clearTrailerAircraft(): void {
    if (this.trailerUav) {
      this.scene.remove(this.trailerUav);
      this.trailerUav = null;
    }
    if (this.trailerHeli) {
      this.scene.remove(this.trailerHeli.group);
      this.trailerHeli = null;
    }
    if (this.trailerJet) {
      this.scene.remove(this.trailerJet);
      this.trailerJet = null;
    }
    this.clearTrailerActors();
    this.trailerViewmodelState = null;
    this.trailerUavActive = false;
    this.clearNukeVisuals();
  }

  private getDebrisMaterial(color: number): THREE.MeshBasicMaterial {
    let mat = this.debrisMatCache.get(color);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color });
      if (this.debrisMatCache.size > 64) {
        const firstKey = this.debrisMatCache.keys().next().value;
        if (firstKey !== undefined) {
          this.debrisMatCache.get(firstKey)?.dispose();
          this.debrisMatCache.delete(firstKey);
        }
      }
      this.debrisMatCache.set(color, mat);
    }
    return mat;
  }

  private spawnDebris(x: number, y: number, z: number, color: number, count: number, scale = 0.8): void {
    if (this.particles.length > 84) return;
    const mat = this.getDebrisMaterial(color);
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.debrisGeo, mat);
      m.position.set(x + (Math.random() - 0.5) * 0.6, y + (Math.random() - 0.5) * 0.6, z + (Math.random() - 0.5) * 0.6);
      m.scale.setScalar((0.5 + Math.random() * 0.8) * scale);
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        vx: (Math.random() - 0.5) * 9,
        vy: 3 + Math.random() * 6,
        vz: (Math.random() - 0.5) * 9,
        rotSpeedX: (Math.random() - 0.5) * 10,
        rotSpeedZ: (Math.random() - 0.5) * 10,
        life: 0.45 + Math.random() * 0.35,
        maxLife: 0.8,
        gravity: 22,
        scale: m.scale.x,
      });
    }
  }

  selectTool(tool: ToolId): void {
    if (this.airstrikeTargeting) {
      this.airstrikeTargeting = false;
      this.airstrikeRing.visible = false;
    }
    if (this.tool === tool) {
      this.refreshViewmodelTool();
      this.hudDirty = true;
      return;
    }
    this.tool = tool;
    this.aiming = false;
    this.cookingGrenade = false;
    this.lineBuildStart = null;
    this.reloading = false;
    this.refreshViewmodelTool();
    this.hudDirty = true;
  }

  selectPaletteIndex(idx: number): void {
    this.paletteIndex = Math.max(0, Math.min(AOS_PALETTE.length - 1, idx));
    this.syncViewmodelColor();
    this.hudDirty = true;
  }

  private syncViewmodelColor(): void {
    const col = AOS_PALETTE[this.paletteIndex];
    (this.viewmodel.blockMesh.material as THREE.MeshStandardMaterial).color.setHex(col);
  }

  private refreshViewmodelTool(): void {
    for (const m of Object.values(this.viewmodel.items)) {
      m.visible = false;
    }
    if (this.pendingRadioCall) {
      this.viewmodel.items.radio.visible = true;
      return;
    }
    if (this.airstrikeTargeting) {
      this.viewmodel.items.designator.visible = true;
      return;
    }
    if (this.tool === 'weapon') {
      this.viewmodel.items[this.weapon].visible = true;
    } else {
      this.viewmodel.items[this.tool].visible = true;
    }
    this.syncViewmodelColor();
  }

  private startReload(): void {
    const spec = WEAPONS[this.weapon];
    if (this.tool !== 'weapon' || this.reloading) return;
    if (this.ammoMag >= spec.magSize || this.ammoReserve <= 0) return;
    this.reloading = true;
    this.aiming = false;
    this.reloadTimer = spec.reloadTime;
    soundEngine.playReload();
    this.hudDirty = true;
  }

  private getEyeDir(): THREE.Vector3 {
    this.camera.getWorldDirection(this._rayDir);
    return this._rayDir;
  }

  private tryPrimaryAction(): void {
    if (!this.alive || this.inputBlocked) return;

    if (this.airstrikeTargeting) {
      this.onSend({
        type: 'call_streak',
        streak: 'airstrike',
        targetX: this.airstrikeTargetPos.x,
        targetZ: this.airstrikeTargetPos.z,
      });
      this.toggleAirstrikeTargeting(false);
      return;
    }

    if (this.tool === 'weapon') {
      this.tryShoot();
    } else if (this.tool === 'spade') {
      this.trySpadeAction(false);
    } else if (this.tool === 'block') {
      this.tryPlaceSingleBlock();
    } else if (this.tool === 'grenade' && !this.cookingGrenade && this.grenadesLeft > 0) {
      this.cookingGrenade = true;
      this.cookElapsed = 0;
      this.lastTickBeep = 0;
      soundEngine.playGrenadePin();
      this.hudDirty = true;
    }
  }

  private trySecondaryAction(): void {
    if (!this.alive || this.inputBlocked) return;

    if (this.airstrikeTargeting) {
      this.toggleAirstrikeTargeting(false);
      return;
    }

    if (this.tool === 'weapon') {
      if (!this.reloading) {
        this.aiming = true;
        this.hudDirty = true;
      }
    } else if (this.tool === 'spade') {
      this.trySpadeAction(true);
    } else if (this.tool === 'block') {
      const hit = this.world.raycast(this.camera.position, this.getEyeDir(), BUILD_REACH);
      if (hit.hit) {
        this.lineBuildStart = { x: hit.x + hit.nx, y: hit.y + hit.ny, z: hit.z + hit.nz };
        this.lineBuildEnd = { ...this.lineBuildStart };
      }
    }
  }

  private releaseSecondaryAction(): void {
    if (this.tool === 'weapon') {
      this.aiming = false;
      this.hudDirty = true;
    } else if (this.tool === 'block' && this.lineBuildStart && this.lineBuildEnd) {
      const line = VoxelWorld.rasterizeLine(this.lineBuildStart, this.lineBuildEnd, Math.min(MAX_LINE_BUILD, this.blocks));
      const edits: VoxelEdit[] = [];
      const col = AOS_PALETTE[this.paletteIndex];
      for (const pos of line) {
        if (this.blocks <= 0) break;
        if (!this.world.inBounds(pos.x, pos.y, pos.z) || this.world.getRaw(pos.x, pos.y, pos.z) !== 0) continue;
        if (this.intersectsSelfBox(pos.x, pos.y, pos.z)) continue;
        edits.push({ x: pos.x, y: pos.y, z: pos.z, color: col });
        this.blocks--;
      }
      if (edits.length > 0) {
        this.applyVoxelEdits(edits, false);
        this.onSend({ type: 'voxel_edit', edits, action: 'build' });
        soundEngine.playBuild();
        this.vmSwing = 1;
        this.hudDirty = true;
      }
      this.lineBuildStart = null;
      this.lineBuildEnd = null;
    }
  }

  private releaseGrenade(): void {
    if (!this.cookingGrenade) return;
    this.cookingGrenade = false;
    if (this.grenadesLeft <= 0 || !this.alive) return;
    this.grenadesLeft--;
    const fuseLeft = Math.max(0.25, GRENADE_FUSE_SEC - this.cookElapsed);
    const dir = this.getEyeDir();
    this.onSend({
      type: 'grenade_throw',
      origin: {
        x: this.camera.position.x + dir.x * 0.5,
        y: this.camera.position.y + dir.y * 0.5,
        z: this.camera.position.z + dir.z * 0.5,
      },
      vel: {
        x: dir.x * 16.5 + this.vx * 0.25,
        y: dir.y * 16.5 + 3.2 + this.vy * 0.25,
        z: dir.z * 16.5 + this.vz * 0.25,
      },
      fuseLeft,
    });
    this.vmSwing = 1;
    this.hudDirty = true;
  }

  private tryShoot(): void {
    if (this.fireCooldown > 0 || this.reloading) return;
    const spec = WEAPONS[this.weapon];
    if (this.ammoMag <= 0) {
      this.startReload();
      return;
    }

    this.ammoMag--;
    this.fireCooldown = spec.fireDelay;
    this.vmRecoil = 1.0;
    this.muzzleFlashTimer = 0.045;
    this.spreadVisual = Math.min(1, this.spreadVisual + 0.5);

    const origin: Vec3 = {
      x: this.camera.position.x,
      y: this.camera.position.y,
      z: this.camera.position.z,
    };
    const d = this.getEyeDir();
    const dir: Vec3 = { x: d.x, y: d.y, z: d.z };
    const seed = Math.floor(Math.random() * 0xffffffff);

    this.onSend({
      type: 'shoot',
      origin,
      dir,
      weapon: this.weapon,
      aiming: this.aiming,
      seed,
    });

    // Immediate client visual tracer & sound
    const hit = this.world.raycast(origin, dir, spec.maxRange);
    const endPos: Vec3 = hit.hit
      ? { x: origin.x + dir.x * hit.distance, y: origin.y + dir.y * hit.distance, z: origin.z + dir.z * hit.distance }
      : { x: origin.x + dir.x * spec.maxRange, y: origin.y + dir.y * spec.maxRange, z: origin.z + dir.z * spec.maxRange };
    this.spawnTracer(
      { x: origin.x + dir.x * 0.8, y: origin.y + dir.y * 0.8 - 0.14, z: origin.z + dir.z * 0.8 },
      endPos,
      this.team,
      this.weapon,
      this.yourId
    );
    if (hit.hit) {
      this.spawnDebris(endPos.x, endPos.y, endPos.z, hit.color, 3, 0.55);
    }

    soundEngine.playShot(this.weapon, 0);
    if (this.weapon === 'rifle' && this.ammoMag === 0) {
      soundEngine.playClipPing();
    }

    // Crisp weapon recoil kick
    this.pitch = Math.min(1.52, this.pitch + spec.recoilPitch * (this.aiming ? 0.65 : 1));
    this.yaw += (Math.random() - 0.5) * spec.recoilYaw;

    if (this.ammoMag === 0 && this.ammoReserve > 0) {
      this.startReload();
    }
    this.hudDirty = true;
  }

  private trySpadeAction(tripleDig: boolean): void {
    if (this.fireCooldown > 0) return;
    this.fireCooldown = tripleDig ? 0.42 : 0.25;
    this.vmSwing = 1.0;

    const dir = this.getEyeDir();
    // Classic AoS spade melee check
    if (!tripleDig) {
      this.onSend({
        type: 'melee',
        origin: { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
        dir: { x: dir.x, y: dir.y, z: dir.z },
      });
    }

    const hit = this.world.raycast(this.camera.position, dir, DIG_REACH);
    if (!hit.hit || hit.y <= 0) return;

    const edits: VoxelEdit[] = [];
    if (tripleDig) {
      // Iconic AoS 3-block vertical tunnel dig!
      for (let dy = -1; dy <= 1; dy++) {
        const ty = hit.y + dy;
        if (ty <= 0 || ty >= MAP_Y) continue;
        if (this.world.isSolidStrict(hit.x, ty, hit.z)) {
          edits.push({ x: hit.x, y: ty, z: hit.z, color: 0 });
        }
      }
    } else {
      edits.push({ x: hit.x, y: hit.y, z: hit.z, color: 0 });
      if (this.blocks < MAX_BLOCKS) this.blocks++;
    }

    if (edits.length > 0) {
      this.applyVoxelEdits(edits, true);
      this.onSend({ type: 'voxel_edit', edits, action: tripleDig ? 'spade_triple' : 'dig' });
      soundEngine.playDig();
      this.hudDirty = true;
    }
  }

  private tryPlaceSingleBlock(): void {
    if (this.fireCooldown > 0 || this.blocks <= 0) return;
    const hit = this.world.raycast(this.camera.position, this.getEyeDir(), BUILD_REACH);
    if (!hit.hit) return;
    const bx = hit.x + hit.nx;
    const by = hit.y + hit.ny;
    const bz = hit.z + hit.nz;
    if (!this.world.inBounds(bx, by, bz) || this.world.getRaw(bx, by, bz) !== 0) return;
    if (this.intersectsSelfBox(bx, by, bz)) return;

    const col = AOS_PALETTE[this.paletteIndex];
    const edits: VoxelEdit[] = [{ x: bx, y: by, z: bz, color: col }];
    this.applyVoxelEdits(edits, false);
    this.onSend({ type: 'voxel_edit', edits, action: 'build' });
    this.blocks--;
    this.fireCooldown = 0.14;
    this.vmSwing = 1.0;
    soundEngine.playBuild();
    this.hudDirty = true;
  }

  private pickBlockColor(): void {
    if (!this.alive || this.inputBlocked) return;
    const hit = this.world.raycast(this.camera.position, this.getEyeDir(), 18);
    if (!hit.hit) return;
    // Match nearest swatch in AOS_PALETTE
    const r = (hit.color >> 16) & 255;
    const g = (hit.color >> 8) & 255;
    const b = hit.color & 255;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < AOS_PALETTE.length; i++) {
      const c = AOS_PALETTE[i];
      const dr = ((c >> 16) & 255) - r;
      const dg = ((c >> 8) & 255) - g;
      const db = (c & 255) - b;
      const d = dr * dr + dg * dg + db * db;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    this.selectPaletteIndex(bestIdx);
    soundEngine.playBuild();
  }

  private intersectsSelfBox(bx: number, by: number, bz: number): boolean {
    const h = this.crouching ? PLAYER_HEIGHT_CROUCH : PLAYER_HEIGHT_STAND;
    return (
      bx + 1 > this.px - PLAYER_HALF_WIDTH &&
      bx < this.px + PLAYER_HALF_WIDTH &&
      bz + 1 > this.pz - PLAYER_HALF_WIDTH &&
      bz < this.pz + PLAYER_HALF_WIDTH &&
      by + 1 > this.py &&
      by < this.py + h
    );
  }

  private collidesAt(x: number, y: number, z: number, height: number): boolean {
    const hw = PLAYER_HALF_WIDTH;
    const minX = Math.floor(x - hw);
    const maxX = Math.floor(x + hw);
    const minY = Math.floor(y + 0.02);
    const maxY = Math.floor(y + height - 0.04);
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

  private stepPhysics(dt: number): void {
    if (!this.alive) return;

    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.spreadVisual = Math.max(0, this.spreadVisual - dt * 2.4);

    if (this.reloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.reloading = false;
        const spec = WEAPONS[this.weapon];
        const needed = spec.magSize - this.ammoMag;
        const take = Math.min(needed, this.ammoReserve);
        this.ammoMag += take;
        this.ammoReserve -= take;
        this.hudDirty = true;
      }
    }

    if (this.cookingGrenade) {
      this.cookElapsed += dt;
      const beepStep = Math.floor(this.cookElapsed * 2);
      if (beepStep !== this.lastTickBeep) {
        this.lastTickBeep = beepStep;
        soundEngine.playGrenadeTick();
      }
      if (this.cookElapsed >= GRENADE_FUSE_SEC) {
        this.releaseGrenade();
      }
      this.hudDirty = true;
    }

    const wantCrouch = this.keys.has('ControlLeft') || this.keys.has('KeyC') || this.toggleCrouch;
    if (wantCrouch) {
      this.crouching = true;
    } else if (this.crouching && !this.collidesAt(this.px, this.py, this.pz, PLAYER_HEIGHT_STAND)) {
      this.crouching = false;
    }

    const inWater = this.py < WATER_Y - 0.15;
    this.sprinting =
      this.keys.has('ShiftLeft') &&
      !this.crouching &&
      !this.aiming &&
      !inWater &&
      (this.keys.has('KeyW') || this.keys.has('KeyA') || this.keys.has('KeyS') || this.keys.has('KeyD'));

    const speed = this.crouching
      ? MOVE_SPEED_CROUCH
      : inWater
        ? MOVE_SPEED_WATER
        : this.sprinting
          ? MOVE_SPEED_SPRINT
          : MOVE_SPEED_WALK;

    // Input movement vector relative to yaw
    let fIn = 0;
    let rIn = 0;
    if (!this.inputBlocked) {
      if (this.keys.has('KeyW')) fIn += 1;
      if (this.keys.has('KeyS')) fIn -= 1;
      if (this.keys.has('KeyD')) rIn += 1;
      if (this.keys.has('KeyA')) rIn -= 1;
    }

    this._fwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this._right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    let moveX = this._fwd.x * fIn + this._right.x * rIn;
    let moveZ = this._fwd.z * fIn + this._right.z * rIn;
    const moveLen = Math.hypot(moveX, moveZ);
    if (moveLen > 0) {
      moveX = (moveX / moveLen) * speed;
      moveZ = (moveZ / moveLen) * speed;
    }

    const accel = this.onGround ? 14 : 5;
    this.vx = THREE.MathUtils.damp(this.vx, moveX, accel, dt);
    this.vz = THREE.MathUtils.damp(this.vz, moveZ, accel, dt);

    // Jump with coyote time & input buffering for effortless platforming
    if (this.onGround || inWater) {
      this.coyoteTimer = 0.12;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }
    if (!this.inputBlocked && this.keys.has('Space')) {
      this.jumpBufferTimer = 0.12;
    } else {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    }
    if (this.jumpBufferTimer > 0 && (this.coyoteTimer > 0 || inWater)) {
      this.vy = inWater ? 9.8 : JUMP_SPEED;
      this.onGround = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
    }

    // Gravity
    this.vy -= (inWater ? GRAVITY * 0.42 : GRAVITY) * dt;
    if (this.vy < -32) this.vy = -32;

    const height = this.crouching ? PLAYER_HEIGHT_CROUCH : PLAYER_HEIGHT_STAND;

    // Move X (auto-step on ground OR forgiving ledge-vault while airborne)
    const nextX = Math.max(0.5, Math.min(MAP_X - 0.5, this.px + this.vx * dt));
    if (!this.collidesAt(nextX, this.py, this.pz, height)) {
      this.px = nextX;
    } else if (
      (this.onGround || this.vy > -10) &&
      !this.collidesAt(nextX, this.py + 1.12, this.pz, height)
    ) {
      this.px = nextX;
      this.py += 1.06;
      if (this.vy < 0) this.vy = 0;
    } else {
      this.vx = 0;
    }

    // Move Z (auto-step on ground OR forgiving ledge-vault while airborne)
    const nextZ = Math.max(0.5, Math.min(MAP_Z - 0.5, this.pz + this.vz * dt));
    if (!this.collidesAt(this.px, this.py, nextZ, height)) {
      this.pz = nextZ;
    } else if (
      (this.onGround || this.vy > -10) &&
      !this.collidesAt(this.px, this.py + 1.12, nextZ, height)
    ) {
      this.pz = nextZ;
      this.py += 1.06;
      if (this.vy < 0) this.vy = 0;
    } else {
      this.vz = 0;
    }

    // Move Y
    const nextY = this.py + this.vy * dt;
    if (!this.collidesAt(this.px, nextY, this.pz, height)) {
      this.py = nextY;
      this.onGround = false;
      if (this.vy < this.maxFallVy) this.maxFallVy = this.vy;
    } else {
      if (this.vy < 0) {
        if (this.maxFallVy < -21.0 && !inWater) {
          const dmg = Math.round((Math.abs(this.maxFallVy) - 20.0) * 7.0);
          if (dmg > 4) this.onSend({ type: 'fall_damage', damage: dmg });
        }
        this.onGround = true;
      }
      this.vy = 0;
      this.maxFallVy = 0;
    }

    // Smooth camera eye height
    const targetEye = this.crouching ? EYE_HEIGHT_CROUCH : EYE_HEIGHT_STAND;
    this.eyeHeight = THREE.MathUtils.damp(this.eyeHeight, targetEye, 14, dt);

    // Footsteps audio & walk bob
    const hSpeed = Math.hypot(this.vx, this.vz);
    if (this.onGround && hSpeed > 1.2) {
      this.stepDist += hSpeed * dt;
      this.vmWalkPhase += hSpeed * dt * 1.45;
      if (this.stepDist >= (this.sprinting ? 2.8 : 2.35)) {
        this.stepDist = 0;
        soundEngine.playFootstep(inWater);
      }
    }

    // Automatic weapon fire when holding LMB
    if (this.mouseLeft && !this.inputBlocked && this.tool === 'weapon' && WEAPONS[this.weapon].automatic) {
      this.tryShoot();
    }

    // Update block target highlight wireframe
    this.updateBlockHighlight();

    // Update camera transform
    this.camera.position.set(this.px, this.py + this.eyeHeight, this.pz);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(this.pitch, this.yaw, 0);

    // Smooth ADS FOV damping
    const targetFov =
      this.tool === 'weapon' && this.aiming
        ? WEAPONS[this.weapon].adsFov
        : this.sprinting
          ? 79
          : 74;
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 14, dt);
      this.camera.updateProjectionMatrix();
    }

    // Viewmodel kinematics
    this.vmRecoil = THREE.MathUtils.damp(this.vmRecoil, 0, 14, dt);
    this.vmSwing = THREE.MathUtils.damp(this.vmSwing, 0, 12, dt);
    this.vmAdsBlend = THREE.MathUtils.damp(this.vmAdsBlend, this.aiming && this.tool === 'weapon' ? 1 : 0, 15, dt);

    const bobX = Math.sin(this.vmWalkPhase) * 0.025 * (1 - this.vmAdsBlend * 0.78);
    const bobY = Math.abs(Math.cos(this.vmWalkPhase)) * 0.022 * (1 - this.vmAdsBlend * 0.78);
    const reloadDip = this.reloading ? Math.sin(Math.min(1, this.reloadTimer / WEAPONS[this.weapon].reloadTime) * Math.PI) * 0.35 : 0;

    const hipX = 0.28;
    const hipY = -0.24;
    const hipZ = -0.44;
    const adsX = 0.0;
    const adsY =
      this.weapon === 'rifle'
        ? -0.142
        : this.weapon === 'smg'
          ? -0.14
          : this.weapon === 'pistol'
            ? -0.132
            : this.weapon === 'sniper'
              ? -0.165
              : -0.148;
    const adsZ = -0.34;

    if (this.pendingRadioCall) {
      const p = Math.min(1, (performance.now() - this.pendingRadioCall.startedAt) / this.pendingRadioCall.durationMs);
      if (p >= 0.65 && !this.pendingRadioCall.dispatched) {
        this.pendingRadioCall.dispatched = true;
        this.onSend({ type: 'call_streak', streak: this.pendingRadioCall.streak });
      }
      const lift = Math.sin(Math.min(1, p / 0.25) * Math.PI * 0.5) * (p > 0.82 ? 1 - (p - 0.82) / 0.18 : 1);
      const pttBob = p > 0.32 && p < 0.72 ? Math.sin((p - 0.32) * Math.PI * 5) * 0.015 : 0;
      this.viewmodel.root.visible = this.alive;
      this.viewmodel.root.position.set(0.24 - lift * 0.06, -0.44 + lift * 0.27 + pttBob, -0.38);
      this.viewmodel.root.rotation.set(0.18 * lift, -0.35 * lift, 0.14 * lift);
      this.viewmodel.muzzleFlash.visible = false;
    } else {
      this.viewmodel.root.visible =
        this.alive && !(this.tool === 'weapon' && this.weapon === 'sniper' && this.aiming && this.vmAdsBlend > 0.45);

      this.viewmodel.root.position.set(
        THREE.MathUtils.lerp(hipX, adsX, this.vmAdsBlend) + bobX,
        THREE.MathUtils.lerp(hipY, adsY, this.vmAdsBlend) - bobY - reloadDip - this.vmSwing * 0.08,
        THREE.MathUtils.lerp(hipZ, adsZ, this.vmAdsBlend) + this.vmRecoil * 0.1 + this.vmSwing * 0.14
      );
      this.viewmodel.root.rotation.set(
        this.vmRecoil * 0.12 - this.vmSwing * 0.45 - reloadDip * 0.7,
        0,
        this.vmSwing * 0.15
      );

      if (this.muzzleFlashTimer > 0) {
        this.muzzleFlashTimer -= dt;
        this.viewmodel.muzzleFlash.visible = !(this.weapon === 'sniper' && this.aiming);
      } else {
        this.viewmodel.muzzleFlash.visible = false;
      }
    }

    if (this.pendingRadioCall && performance.now() - this.pendingRadioCall.startedAt >= this.pendingRadioCall.durationMs) {
      this.pendingRadioCall = null;
      this.refreshViewmodelTool();
    }

    // Send authoritative movement update at ~20Hz
    const now = performance.now();
    if (now - this.lastMoveSend >= 50) {
      this.lastMoveSend = now;
      this.onSend({
        type: 'move',
        x: this.px,
        y: this.py,
        z: this.pz,
        yaw: this.yaw,
        pitch: this.pitch,
        crouching: this.crouching,
        sprinting: this.sprinting,
        aiming: this.aiming,
        tool: this.tool,
        blockColor: AOS_PALETTE[this.paletteIndex],
      });
    }
  }

  private updateBlockHighlight(): void {
    // Hide line preview by default
    for (const m of this.linePreviewBoxes) m.visible = false;

    if (!this.alive || (this.tool !== 'spade' && this.tool !== 'block')) {
      this.highlightBox.visible = false;
      return;
    }

    const reach = this.tool === 'block' ? BUILD_REACH : DIG_REACH;
    const hit = this.world.raycast(this.camera.position, this.getEyeDir(), reach);
    if (!hit.hit) {
      this.highlightBox.visible = false;
      return;
    }

    if (this.tool === 'spade') {
      this.highlightBox.visible = true;
      this.highlightBox.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
      (this.highlightBox.material as THREE.LineBasicMaterial).color.setHex(0xffe066);
    } else {
      const tx = hit.x + hit.nx;
      const ty = hit.y + hit.ny;
      const tz = hit.z + hit.nz;
      if (this.lineBuildStart) {
        this.lineBuildEnd = { x: tx, y: ty, z: tz };
        const pts = VoxelWorld.rasterizeLine(this.lineBuildStart, this.lineBuildEnd, Math.min(MAX_LINE_BUILD, this.blocks));
        const col = AOS_PALETTE[this.paletteIndex];
        for (let i = 0; i < pts.length && i < this.linePreviewBoxes.length; i++) {
          const m = this.linePreviewBoxes[i];
          m.visible = true;
          m.position.set(pts[i].x + 0.5, pts[i].y + 0.5, pts[i].z + 0.5);
          (m.material as THREE.MeshBasicMaterial).color.setHex(col);
        }
        this.highlightBox.visible = false;
      } else {
        this.highlightBox.visible = true;
        this.highlightBox.position.set(tx + 0.5, ty + 0.5, tz + 0.5);
        (this.highlightBox.material as THREE.LineBasicMaterial).color.setHex(AOS_PALETTE[this.paletteIndex]);
      }
    }
  }

  private updateWorldVisuals(dt: number): void {
    this.clockElapsed += dt;

    // Gentle cloud drift
    for (let i = 0; i < this.cloudsGroup.children.length; i++) {
      const c = this.cloudsGroup.children[i];
      c.position.x += dt * (1.1 + (i % 3) * 0.35);
      if (c.position.x > MAP_X + 40) c.position.x = -40;
    }

    // Rotate & bob intel briefcases on ground
    for (const m of this.intelMeshes.values()) {
      if (m.visible) {
        m.rotation.y += dt * 1.4;
        m.position.y += Math.sin(this.clockElapsed * 3) * 0.002;
      }
    }

    // Animate remote players smoothly + show overhead UAV arrows on enemies when friendly UAV is active
    const uavActive = this.hasFriendlyUav() || this.trailerUavActive;
    for (const entry of this.remotePlayers.values()) {
      const p = entry.data;
      if (!p.alive) {
        entry.rig.uavArrow.visible = false;
        continue;
      }
      const rig = entry.rig;
      const distMoved = Math.hypot(p.x - entry.lastX, p.z - entry.lastZ);
      entry.lastX = p.x;
      entry.lastZ = p.z;

      rig.root.position.x = THREE.MathUtils.damp(rig.root.position.x, p.x, 16, dt);
      rig.root.position.y = THREE.MathUtils.damp(rig.root.position.y, p.y, 16, dt);
      rig.root.position.z = THREE.MathUtils.damp(rig.root.position.z, p.z, 16, dt);
      rig.root.rotation.y = p.yaw;
      rig.headGroup.rotation.x = p.pitch * 0.65;
      rig.armGroup.rotation.x = p.pitch * 0.7;

      const crouchScale = p.crouching ? 0.74 : 1.0;
      rig.bodyGroup.scale.y = THREE.MathUtils.damp(rig.bodyGroup.scale.y, crouchScale, 12, dt);

      if (distMoved > 0.005) {
        entry.walkCycle += dt * (p.sprinting ? 14 : 9);
      } else {
        entry.walkCycle *= 0.85;
      }
      const swing = Math.sin(entry.walkCycle) * 0.55;
      rig.leftLeg.rotation.x = swing;
      rig.rightLeg.rotation.x = -swing;

      const isEnemy = p.team !== this.team;
      rig.uavArrow.visible = uavActive && isEnemy && !p.carryingIntel;
      if (rig.uavArrow.visible) {
        const dist = this.camera.position.distanceTo(rig.root.position);
        const distScale = Math.max(1.0, Math.min(3.2, dist / 28));
        rig.uavArrow.position.y = 3.7 + Math.sin(this.clockElapsed * 6.0 + p.x) * 0.2;
        rig.uavArrow.scale.set(1.35 * distScale, 1.35 * distScale, 1);
      }

      // Gentle wind flutter on carried enemy flag & pulsing beacon over carrier's head
      if (p.carryingIntel) {
        rig.backFlagPivot.rotation.y = Math.sin(this.clockElapsed * 6.5 + p.x * 0.7) * 0.26;
        const pulse = 1 + Math.sin(this.clockElapsed * 5.2) * 0.1;
        rig.carrierBeacon.position.y = 5.15 + Math.sin(this.clockElapsed * 4.5) * 0.28;
        const dist = this.camera.position.distanceTo(rig.root.position);
        const distScale = Math.max(1, Math.min(3.4, dist / 24));
        rig.carrierBeacon.scale.set(3.0 * pulse * distScale, 1.88 * pulse * distScale, 1);
      }
    }

    // Update airstrike targeting circle projection on the ground where player aims
    if (this.cinematicCamera && this.trailerViewmodelState?.targetRingPos) {
      const tp = this.trailerViewmodelState.targetRingPos;
      const ty = tp.y > 0 ? tp.y : Math.max(2, this.world.getSurfaceY(tp.x, tp.z));
      this.airstrikeRing.position.set(tp.x, ty + 0.14, tp.z);
      this.airstrikeRing.rotation.y += dt * 1.6;
      const pulse = 0.96 + Math.sin(this.clockElapsed * 8) * 0.05;
      this.airstrikeRing.scale.set(pulse, 1, pulse);
      this.airstrikeRing.visible = true;
    } else if (this.alive && this.airstrikeTargeting) {
      const dir = this.getEyeDir();
      const hit = this.world.raycast(this.camera.position, dir, 165);
      let tx = this.px + dir.x * 45;
      let tz = this.pz + dir.z * 45;
      let ty = this.world.getSurfaceY(tx, tz);
      if (hit.hit) {
        tx = hit.x + 0.5;
        tz = hit.z + 0.5;
        ty = Math.max(1, hit.y + 1);
      }
      tx = Math.max(10, Math.min(MAP_X - 10, tx));
      tz = Math.max(10, Math.min(MAP_Z - 10, tz));
      this.airstrikeTargetPos.set(tx, ty, tz);
      this.airstrikeRing.position.set(tx, ty + 0.18, tz);
      this.airstrikeRing.rotation.y += dt * 1.4;
      const pulse = 0.96 + Math.sin(this.clockElapsed * 8) * 0.05;
      this.airstrikeRing.scale.set(pulse, 1, pulse);
      this.airstrikeRing.visible = true;
    } else {
      this.airstrikeRing.visible = false;
    }

    // Animate descending Tactical Nuke warhead
    if (this.activeNukeVisual) {
      const nv = this.activeNukeVisual;
      nv.elapsedMs += dt * 1000;
      const frac = this.trailerCaptureMode
        ? Math.max(0, Math.min(1, nv.elapsedMs / nv.totalMs))
        : Math.max(0, Math.min(1, (Date.now() - nv.startAt) / nv.totalMs));
      const ease = frac * frac * 0.65 + frac * 0.35;
      nv.mesh.position.y = THREE.MathUtils.lerp(nv.startY, nv.targetY, ease);
      nv.mesh.rotation.y += dt * 2.2;
      nv.smokeTimer += dt;
      if (nv.smokeTimer > 0.055) {
        nv.smokeTimer = 0;
        this.spawnDebris(nv.mesh.position.x, nv.mesh.position.y + 4.4, nv.mesh.position.z, 0xf97316, 2, 2.2);
      }
    }

    // Animate expanding Tactical Nuke shockwave + mushroom cloud
    if (this.nukeCloudVisual) {
      const nc = this.nukeCloudVisual;
      nc.elapsedMs += dt * 1000;
      const age = this.trailerCaptureMode ? nc.elapsedMs : performance.now() - nc.startedAt;
      const frac = Math.min(1, age / nc.durationMs);
      const ringScale = 1 + frac * 22;
      nc.shockwave.scale.set(ringScale, 1, ringScale);
      (nc.shockwave.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.92 * (1 - frac * 1.15));

      const rise = 0.55 + Math.sin(Math.min(1, frac * 1.5) * Math.PI * 0.5) * 1.4;
      nc.stem.scale.set(1 + frac * 0.5, rise, 1 + frac * 0.5);
      nc.stem.position.y = 12 * rise;
      nc.cap.position.y = 22 * rise + frac * 6;
      const capScale = 0.6 + Math.min(1.3, frac * 2.1);
      nc.cap.scale.setScalar(capScale);
      nc.cap.rotation.y += dt * 0.25;

      if (frac >= 1) {
        this.scene.remove(nc.group);
        this.nukeCloudVisual = null;
      }
    }

    // Animate circling UAVs, flying airstrike jets, and attack helicopters
    for (const ac of this.aircraftMap.values()) {
      const d = ac.data;
      ac.mesh.position.x = THREE.MathUtils.damp(ac.mesh.position.x, d.x, 12, dt);
      ac.mesh.position.y = THREE.MathUtils.damp(ac.mesh.position.y, d.y, 12, dt);
      ac.mesh.position.z = THREE.MathUtils.damp(ac.mesh.position.z, d.z, 12, dt);
      ac.mesh.rotation.y = d.yaw;
      if (ac.rotorMain) ac.rotorMain.rotation.y += dt * 26;
      if (ac.rotorTail) ac.rotorTail.rotation.x += dt * 34;
      if (ac.hpBar) ac.hpBar.group.lookAt(this.camera.position);
      if (ac.warningRing && ac.warningRing.visible) {
        ac.warningRing.rotation.y -= dt * 1.8;
      }
      if (d.kind !== 'airstrike' && d.hp < d.maxHp * 0.55) {
        ac.smokeTimer += dt;
        if (ac.smokeTimer > 0.2) {
          ac.smokeTimer = 0;
          this.spawnDebris(ac.mesh.position.x, ac.mesh.position.y, ac.mesh.position.z, 0x374151, 1, 1.4);
        }
      }
    }

    // Predict local grenade motion smoothly between server ticks
    for (const g of this.grenades.values()) {
      g.vy -= 22.0 * dt;
      const nx = g.x + g.vx * dt;
      const ny = g.y + g.vy * dt;
      const nz = g.z + g.vz * dt;
      if (this.world.isSolid(Math.floor(nx), Math.floor(g.y), Math.floor(g.z))) g.vx *= -0.45;
      else g.x = nx;
      if (this.world.isSolid(Math.floor(g.x), Math.floor(ny), Math.floor(g.z))) {
        g.vy *= -0.42;
        g.vx *= 0.72;
        g.vz *= 0.72;
      } else g.y = ny;
      if (this.world.isSolid(Math.floor(g.x), Math.floor(g.y), Math.floor(nz))) g.vz *= -0.45;
      else g.z = nz;
      g.mesh.position.set(g.x, g.y, g.z);
      g.mesh.rotation.x += dt * 7;
      g.mesh.rotation.z += dt * 5;
    }

    // Update debris particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this.particles.splice(i, 1);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += p.rotSpeedX * dt;
      p.mesh.rotation.z += p.rotSpeedZ * dt;
      if (p.mesh.position.y < WATER_Y) {
        p.mesh.position.y = WATER_Y;
        p.vy *= -0.2;
        p.vx *= 0.6;
        p.vz *= 0.6;
      }
      p.mesh.scale.setScalar(p.scale * (p.life / p.maxLife));
    }

    // Update flying bullet projectiles with pooled glowing heads & streaking tracer tails
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.traveled += tr.speed * dt;
      if (tr.traveled >= tr.dist + tr.tailLen * 0.35) {
        this.scene.remove(tr.group);
        this.tracers.splice(i, 1);
        continue;
      }
      const headDist = Math.min(tr.dist, tr.traveled);
      tr.group.position.copy(tr.start).addScaledVector(tr.dir, headDist);
    }

    // Keep directional shadow frustum tightly centered around the player (or cinematic camera target)
    const shadowX = this.cinematicCamera ? this.cinematicCamera.lookAt.x : this.px;
    const shadowZ = this.cinematicCamera ? this.cinematicCamera.lookAt.z : this.pz;
    if (!this.isSoftwareGl && Math.hypot(shadowX - this.lastShadowFollowX, shadowZ - this.lastShadowFollowZ) > 8) {
      this.lastShadowFollowX = shadowX;
      this.lastShadowFollowZ = shadowZ;
      this.sunLight.target.position.set(shadowX, 6, shadowZ);
      this.sunLight.position.set(shadowX + 50, 96, shadowZ - 36);
    }

    // Rebuild queued dirty voxel chunks smoothly (budgeted per frame to prevent FPS hitches)
    this.flushDirtyChunks();
  }

  private emitHudIfNeeded(now: number): void {
    if (!this.hudDirty && now - this.lastHudPush < 70) return;
    this.hudDirty = false;
    this.lastHudPush = now;

    const inTentRange = this.tentState.some(
      (t) => t.team === this.team && Math.hypot(t.x - this.px, t.z - this.pz) <= 4.4 && Math.abs(t.y - this.py) <= 3.5
    );

    this.onHud({
      hp: this.hp,
      tool: this.tool,
      weapon: this.weapon,
      ammoMag: this.ammoMag,
      ammoReserve: this.ammoReserve,
      reloading: this.reloading,
      blocks: this.blocks,
      grenades: this.grenadesLeft,
      cookingFuse: this.cookingGrenade ? Math.max(0, 1 - this.cookElapsed / GRENADE_FUSE_SEC) : null,
      paletteIndex: this.paletteIndex,
      selectedColor: AOS_PALETTE[this.paletteIndex],
      aiming: this.aiming,
      crouching: this.crouching,
      pointerLocked: this.pointerLocked,
      inTentRange,
      carryingIntel: this.carryingIntel,
      playerX: this.px,
      playerZ: this.pz,
      playerYaw: this.yaw,
      hitMarker: this.hitMarker && now - this.hitMarker.at < 380 ? this.hitMarker : null,
      damageFlashAt: this.damageFlashAt,
      attackerAngle: now - this.damageFlashAt < 900 ? this.attackerAngle : null,
      spreadVisual: this.spreadVisual,
      lineBuildCount:
        this.lineBuildStart && this.lineBuildEnd
          ? VoxelWorld.rasterizeLine(this.lineBuildStart, this.lineBuildEnd, Math.min(MAX_LINE_BUILD, this.blocks)).length
          : 0,
      cash: this.cash,
      ownedWeapons: this.ownedWeapons,
      uavActive: this.hasFriendlyUav(),
      airstrikeTargeting: this.airstrikeTargeting,
      mode: this.mode,
      targetLookText: this.targetsEnabled && this.targetState.some((t) => t.alive) ? '' : '',
    });
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private applyCameraOrPhysicsStep(dt: number): void {
    if (this.cinematicCamera) {
      this.highlightBox.visible = false;
      this.camera.up.set(0, 1, 0);
      this.camera.position.copy(this.cinematicCamera.pos);
      this.camera.lookAt(this.cinematicCamera.lookAt);
      if (Math.abs(this.camera.fov - this.cinematicCamera.fov) > 0.1) {
        this.camera.fov = this.cinematicCamera.fov;
        this.camera.updateProjectionMatrix();
      }
      if (this.trailerViewmodelState) {
        const tv = this.trailerViewmodelState;
        for (const [k, m] of Object.entries(this.viewmodel.items)) {
          m.visible = k === tv.item;
        }
        const adsBlend = tv.ads ? 1 : 0;
        const isSniperScoped = tv.item === 'sniper' && tv.ads;
        this.viewmodel.root.visible = !isSniperScoped;
        if (tv.item === 'radio') {
          const p = tv.radioProgress;
          const lift = Math.sin(Math.min(1, p / 0.25) * Math.PI * 0.5) * (p > 0.84 ? 1 - (p - 0.84) / 0.16 : 1);
          const pttBob = p > 0.3 && p < 0.75 ? Math.sin((p - 0.3) * Math.PI * 5) * 0.015 : 0;
          this.viewmodel.root.position.set(0.24 - lift * 0.06, -0.44 + lift * 0.27 + pttBob, -0.38);
          this.viewmodel.root.rotation.set(0.18 * lift, -0.35 * lift, 0.14 * lift);
          this.viewmodel.muzzleFlash.visible = false;
        } else {
          const bobX = Math.sin(this.clockElapsed * 6.5) * 0.014 * (1 - adsBlend * 0.8);
          const bobY = Math.abs(Math.cos(this.clockElapsed * 6.5)) * 0.012 * (1 - adsBlend * 0.8);
          this.viewmodel.root.position.set(
            THREE.MathUtils.lerp(0.28, 0.0, adsBlend) + bobX,
            THREE.MathUtils.lerp(-0.24, -0.142, adsBlend) - bobY,
            THREE.MathUtils.lerp(-0.44, -0.34, adsBlend) + tv.recoil * 0.09
          );
          this.viewmodel.root.rotation.set(tv.recoil * 0.12, 0, 0);
          this.viewmodel.muzzleFlash.visible = tv.muzzleFlash && !isSniperScoped;
        }
      } else {
        this.viewmodel.root.visible = false;
        this.viewmodel.muzzleFlash.visible = false;
      }
    } else if (this.mode === 'orbit') {
      this.orbitAngle += dt * 0.11;
      this.camera.position.set(
        MAP_X / 2 + Math.cos(this.orbitAngle) * 56,
        28 + Math.sin(this.orbitAngle * 1.3) * 3,
        MAP_Z / 2 + Math.sin(this.orbitAngle) * 56
      );
      this.camera.lookAt(MAP_X / 2, 7, MAP_Z / 2);
    } else if (this.mode === 'dead') {
      this.orbitAngle += dt * 0.55;
      this.camera.position.set(
        this.px + Math.cos(this.orbitAngle) * 6.5,
        this.py + 5.5,
        this.pz + Math.sin(this.orbitAngle) * 6.5
      );
      this.camera.lookAt(this.deathLookAt);
    } else {
      this.stepPhysics(dt);
    }
  }

  private startLoop(): void {
    const tick = () => {
      if (this.disposed || this.trailerManualRender) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
      this.lastFrameTime = now;

      if (this.preRenderHook) {
        this.preRenderHook();
      }

      this.applyCameraOrPhysicsStep(dt);

      this.updateWorldVisuals(dt);
      this.renderer.render(this.scene, this.camera);

      if (this.postRenderHook) {
        this.postRenderHook();
      }

      if (!this.trailerCaptureMode) {
        this.emitHudIfNeeded(now);
      }

      if (this.isSoftwareGl && !this.trailerCaptureMode) {
        this.afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };
    tick();
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.inputBlocked) return;
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      e.preventDefault();
    }
    this.keys.add(e.code);

    if (!e.shiftKey && e.code === 'Digit1') this.selectTool('weapon');
    else if (!e.shiftKey && e.code === 'Digit2') this.selectTool('spade');
    else if (!e.shiftKey && e.code === 'Digit3') this.selectTool('block');
    else if (!e.shiftKey && e.code === 'Digit4') this.selectTool('grenade');
    else if (e.code === 'KeyR') this.startReload();
    else if (e.code === 'KeyE') this.pickBlockColor();
    else if (e.code === 'KeyV') this.toggleCrouch = !this.toggleCrouch;
    else if (e.code === 'ArrowLeft') this.selectPaletteIndex((this.paletteIndex + 63) % 64);
    else if (e.code === 'ArrowRight') this.selectPaletteIndex((this.paletteIndex + 1) % 64);
    else if (e.code === 'ArrowUp') this.selectPaletteIndex((this.paletteIndex + 56) % 64);
    else if (e.code === 'ArrowDown') this.selectPaletteIndex((this.paletteIndex + 8) % 64);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (!this.pointerLocked || this.mode !== 'play' || this.inputBlocked) return;
    const sens = this.aiming ? (this.weapon === 'sniper' ? 0.00055 : 0.0012) : 0.0022;
    this.yaw -= e.movementX * sens;
    this.pitch = Math.max(-1.53, Math.min(1.53, this.pitch - e.movementY * sens));
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.mode !== 'play' || this.inputBlocked) return;
    soundEngine.unlock();
    if (!this.pointerLocked) {
      this.requestPointerLock(true);
      return;
    }
    if (e.button === 0) {
      this.mouseLeft = true;
      this.tryPrimaryAction();
    } else if (e.button === 1) {
      e.preventDefault();
      this.pickBlockColor();
    } else if (e.button === 2) {
      this.mouseRight = true;
      this.trySecondaryAction();
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) {
      this.mouseLeft = false;
      if (this.tool === 'grenade') this.releaseGrenade();
    } else if (e.button === 2) {
      this.mouseRight = false;
      this.releaseSecondaryAction();
    }
  };

  private onWheel = (e: WheelEvent): void => {
    if (this.mode !== 'play' || this.inputBlocked) return;
    const order: ToolId[] = ['weapon', 'spade', 'block', 'grenade'];
    const cur = order.indexOf(this.tool);
    const next = (cur + (e.deltaY > 0 ? 1 : order.length - 1)) % order.length;
    this.selectTool(order[next]);
  };

  private onContextMenu = (e: MouseEvent): void => {
    if (this.mode === 'play') e.preventDefault();
  };

  private onPointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    if (!this.pointerLocked) {
      this.lastPointerLockExitAt = performance.now();
      this.mouseLeft = false;
      this.mouseRight = false;
      this.aiming = false;
    }
    this.hudDirty = true;
  };

  private onPointerLockError = (): void => {
    this.pointerLocked = false;
    this.hudDirty = true;
  };

  private onResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    this.renderer.domElement.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    this.renderer.domElement.addEventListener('contextmenu', this.onContextMenu);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('pointerlockerror', this.onPointerLockError);
    window.addEventListener('resize', this.onResize);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    this.renderer.domElement.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('wheel', this.onWheel);
    this.renderer.domElement.removeEventListener('contextmenu', this.onContextMenu);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('pointerlockerror', this.onPointerLockError);
    window.removeEventListener('resize', this.onResize);
    this.renderer.dispose();
  }
}
