import * as THREE from 'three';
import { TEAM_COLORS } from '../shared/constants';
import type { TeamId, ToolId, WeaponId } from '../shared/types';

function makeVoxelBox(
  w: number,
  h: number,
  d: number,
  color: number,
  roughness = 0.72,
  metalness = 0.05
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mat = new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function makeNameTagSprite(name: string, team: TeamId): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 56;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = 'rgba(15, 23, 34, 0.72)';
  ctx.fillRect(16, 8, 224, 34);
  ctx.fillStyle = team === 'blue' ? '#3b82f6' : '#ef4444';
  ctx.fillRect(16, 8, 224, 4);

  ctx.font = 'bold 21px "DM Sans", sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name.slice(0, 16), 128, 26);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.2, 0.48, 1);
  return sprite;
}

function makeCarrierBeaconSprite(flagTeam: TeamId): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const flagColor = flagTeam === 'blue' ? '#3b82f6' : '#ef4444';
  const darkBg = 'rgba(15, 23, 34, 0.92)';

  // Outer glowing pill badge
  ctx.fillStyle = darkBg;
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.roundRect(24, 14, 208, 72, 16);
  ctx.fill();
  ctx.stroke();

  // Small flag icon inside badge
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(46, 30, 6, 40);
  ctx.fillStyle = flagColor;
  ctx.beginPath();
  ctx.moveTo(52, 30);
  ctx.lineTo(82, 40);
  ctx.lineTo(52, 52);
  ctx.closePath();
  ctx.fill();

  // Bold FLAG label
  ctx.font = '900 34px "Barlow Condensed", "DM Sans", sans-serif';
  ctx.fillStyle = '#fde047';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('FLAG', 98, 52);

  // Downward pointer chevron
  ctx.fillStyle = '#facc15';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(100, 96);
  ctx.lineTo(156, 96);
  ctx.lineTo(128, 146);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(3.2, 2.0, 1);
  sprite.renderOrder = 999;
  return sprite;
}

function makeEnemyArrowSprite(team: TeamId): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 96, 96);

  ctx.fillStyle = team === 'blue' ? '#3b82f6' : '#ef4444';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 7;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(16, 18);
  ctx.lineTo(80, 18);
  ctx.lineTo(48, 76);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Inner bright highlight
  ctx.fillStyle = team === 'blue' ? '#93c5fd' : '#fca5a5';
  ctx.beginPath();
  ctx.moveTo(30, 26);
  ctx.lineTo(66, 26);
  ctx.lineTo(48, 58);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.35, 1.35, 1);
  sprite.renderOrder = 995;
  return sprite;
}

export interface SoldierRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  armGroup: THREE.Group;
  intelBack: THREE.Group;
  backFlagPivot: THREE.Group;
  carrierBeacon: THREE.Sprite;
  uavArrow: THREE.Sprite;
  nameSprite: THREE.Sprite;
  gunMeshes: Record<WeaponId | 'spade' | 'block' | 'grenade', THREE.Group>;
  blockMesh: THREE.Mesh;
}

export function buildWeaponMesh(kind: WeaponId | 'spade' | 'block' | 'grenade'): THREE.Group {
  const g = new THREE.Group();
  const darkSteel = 0x2c3238;
  const midSteel = 0x4b535c;
  const wood = 0x7c4e2a;
  const woodDark = 0x5c371c;

  if (kind === 'rifle') {
    // Classic M1 Garand-inspired AoS voxel rifle
    const stock = makeVoxelBox(0.11, 0.14, 0.44, wood, 0.85, 0);
    stock.position.set(0, -0.04, 0.24);
    const body = makeVoxelBox(0.1, 0.13, 0.48, woodDark, 0.82, 0);
    body.position.set(0, 0.01, -0.14);
    const receiver = makeVoxelBox(0.11, 0.11, 0.24, darkSteel, 0.35, 0.72);
    receiver.position.set(0, 0.06, -0.02);
    const barrel = makeVoxelBox(0.05, 0.055, 0.56, midSteel, 0.3, 0.82);
    barrel.position.set(0, 0.06, -0.52);
    const sightRear = makeVoxelBox(0.08, 0.045, 0.03, darkSteel, 0.3, 0.78);
    sightRear.position.set(0, 0.125, 0.06);
    const sightFront = makeVoxelBox(0.022, 0.055, 0.022, darkSteel, 0.3, 0.78);
    sightFront.position.set(0, 0.105, -0.76);
    g.add(stock, body, receiver, barrel, sightRear, sightFront);
  } else if (kind === 'smg') {
    // Compact voxel SMG
    const receiver = makeVoxelBox(0.12, 0.15, 0.38, darkSteel, 0.38, 0.72);
    receiver.position.set(0, 0.03, -0.04);
    const shroud = makeVoxelBox(0.085, 0.085, 0.28, midSteel, 0.34, 0.78);
    shroud.position.set(0, 0.05, -0.34);
    const mag = makeVoxelBox(0.065, 0.26, 0.08, 0x22262b, 0.42, 0.65);
    mag.position.set(0, -0.14, -0.14);
    mag.rotation.x = 0.18;
    const grip = makeVoxelBox(0.075, 0.16, 0.08, 0x2b2d30, 0.78, 0.1);
    grip.position.set(0, -0.1, 0.09);
    grip.rotation.x = -0.22;
    const stock = makeVoxelBox(0.06, 0.08, 0.22, midSteel, 0.4, 0.72);
    stock.position.set(0, 0.02, 0.24);
    const sight = makeVoxelBox(0.075, 0.045, 0.025, darkSteel, 0.32, 0.8);
    sight.position.set(0, 0.12, 0.08);
    g.add(receiver, shroud, mag, grip, stock, sight);
  } else if (kind === 'shotgun') {
    // Classic pump-action voxel shotgun
    const stock = makeVoxelBox(0.11, 0.15, 0.36, wood, 0.84, 0);
    stock.position.set(0, -0.04, 0.25);
    const receiver = makeVoxelBox(0.125, 0.15, 0.28, darkSteel, 0.35, 0.75);
    receiver.position.set(0, 0.04, 0.0);
    const barrel = makeVoxelBox(0.08, 0.08, 0.56, midSteel, 0.28, 0.85);
    barrel.position.set(0, 0.08, -0.38);
    const tube = makeVoxelBox(0.065, 0.06, 0.48, darkSteel, 0.34, 0.78);
    tube.position.set(0, 0.015, -0.34);
    const pump = makeVoxelBox(0.105, 0.09, 0.2, woodDark, 0.8, 0);
    pump.position.set(0, 0.005, -0.36);
    const bead = makeVoxelBox(0.022, 0.03, 0.022, 0xd8a832, 0.22, 0.9);
    bead.position.set(0, 0.13, -0.64);
    g.add(stock, receiver, barrel, tube, pump, bead);
  } else if (kind === 'pistol') {
    // Compact semi-auto voxel pistol
    const slide = makeVoxelBox(0.075, 0.085, 0.34, darkSteel, 0.34, 0.78);
    slide.position.set(0, 0.06, -0.14);
    const frame = makeVoxelBox(0.07, 0.045, 0.28, midSteel, 0.4, 0.7);
    frame.position.set(0, 0.005, -0.12);
    const barrel = makeVoxelBox(0.04, 0.04, 0.12, 0x1f2429, 0.28, 0.85);
    barrel.position.set(0, 0.055, -0.34);
    const grip = makeVoxelBox(0.065, 0.22, 0.095, 0x26292e, 0.82, 0.08);
    grip.position.set(0, -0.1, -0.02);
    grip.rotation.x = -0.24;
    const sightF = makeVoxelBox(0.02, 0.025, 0.02, 0xe8edf2, 0.4, 0.4);
    sightF.position.set(0, 0.115, -0.28);
    const sightR = makeVoxelBox(0.065, 0.025, 0.025, darkSteel, 0.35, 0.7);
    sightR.position.set(0, 0.112, 0.01);
    g.add(slide, frame, barrel, grip, sightF, sightR);
  } else if (kind === 'sniper') {
    // Heavy anti-materiel scoped sniper rifle
    const stock = makeVoxelBox(0.11, 0.16, 0.48, 0x2a2f35, 0.72, 0.2);
    stock.position.set(0, -0.04, 0.28);
    const cheekRest = makeVoxelBox(0.12, 0.06, 0.22, 0x3b424a, 0.75, 0.1);
    cheekRest.position.set(0, 0.06, 0.24);
    const receiver = makeVoxelBox(0.12, 0.13, 0.44, darkSteel, 0.34, 0.78);
    receiver.position.set(0, 0.03, -0.08);
    const boltHandle = makeVoxelBox(0.09, 0.03, 0.03, 0x9aa3ab, 0.28, 0.85);
    boltHandle.position.set(0.09, 0.06, 0.0);
    const barrel = makeVoxelBox(0.055, 0.055, 0.92, midSteel, 0.28, 0.86);
    barrel.position.set(0, 0.055, -0.74);
    const muzzleBrake = makeVoxelBox(0.09, 0.085, 0.14, 0x1e2226, 0.32, 0.84);
    muzzleBrake.position.set(0, 0.055, -1.2);
    const scopeMountA = makeVoxelBox(0.06, 0.07, 0.05, darkSteel, 0.3, 0.8);
    scopeMountA.position.set(0, 0.115, 0.04);
    const scopeMountB = makeVoxelBox(0.06, 0.07, 0.05, darkSteel, 0.3, 0.8);
    scopeMountB.position.set(0, 0.115, -0.2);
    const scopeTube = makeVoxelBox(0.08, 0.08, 0.46, 0x1b1f24, 0.28, 0.82);
    scopeTube.position.set(0, 0.175, -0.08);
    const scopeBell = makeVoxelBox(0.105, 0.105, 0.12, 0x252b32, 0.25, 0.85);
    scopeBell.position.set(0, 0.175, -0.32);
    const scopeLens = makeVoxelBox(0.085, 0.085, 0.02, 0xf59e0b, 0.12, 0.95);
    scopeLens.position.set(0, 0.175, -0.382);
    const mag = makeVoxelBox(0.07, 0.22, 0.13, 0x22262b, 0.42, 0.65);
    mag.position.set(0, -0.11, -0.16);
    g.add(
      stock,
      cheekRest,
      receiver,
      boltHandle,
      barrel,
      muzzleBrake,
      scopeMountA,
      scopeMountB,
      scopeTube,
      scopeBell,
      scopeLens,
      mag
    );
  } else if (kind === 'spade') {
    const shaft = makeVoxelBox(0.065, 0.065, 0.66, wood, 0.86, 0);
    shaft.position.set(0, -0.02, -0.08);
    const grip = makeVoxelBox(0.22, 0.06, 0.06, woodDark, 0.86, 0);
    grip.position.set(0, -0.02, 0.26);
    const collar = makeVoxelBox(0.085, 0.085, 0.12, darkSteel, 0.35, 0.75);
    collar.position.set(0, -0.02, -0.4);
    const blade = makeVoxelBox(0.28, 0.04, 0.34, 0x8d99a6, 0.28, 0.85);
    blade.position.set(0, -0.02, -0.6);
    g.add(shaft, grip, collar, blade);
  } else if (kind === 'block') {
    const cube = makeVoxelBox(0.32, 0.32, 0.32, 0x8a5e34, 0.85, 0);
    cube.name = 'heldBlockCube';
    cube.position.set(0, 0, -0.2);
    g.add(cube);
  } else if (kind === 'grenade') {
    const body = makeVoxelBox(0.16, 0.2, 0.16, 0x4b5d34, 0.78, 0.12);
    body.position.set(0, -0.02, -0.14);
    const cap = makeVoxelBox(0.09, 0.07, 0.09, 0x7b838a, 0.32, 0.82);
    cap.position.set(0, 0.1, -0.14);
    const lever = makeVoxelBox(0.04, 0.18, 0.08, 0x9aa3ab, 0.28, 0.85);
    lever.position.set(0, 0.04, -0.05);
    const ring = makeVoxelBox(0.06, 0.06, 0.02, 0xd4b24c, 0.25, 0.9);
    ring.position.set(0.07, 0.1, -0.14);
    g.add(body, cap, lever, ring);
  }
  return g;
}

export function buildIntelModel(team: TeamId): THREE.Group {
  const g = new THREE.Group();
  const teamCol = TEAM_COLORS[team];
  const caseBody = makeVoxelBox(0.76, 0.5, 0.26, teamCol, 0.45, 0.22);
  caseBody.position.y = 0.28;
  const trim = makeVoxelBox(0.78, 0.07, 0.28, 0xe8edf2, 0.25, 0.82);
  trim.position.y = 0.28;
  const handle = makeVoxelBox(0.28, 0.1, 0.07, 0x22262b, 0.4, 0.6);
  handle.position.y = 0.58;
  const latchL = makeVoxelBox(0.09, 0.1, 0.3, 0xe2c044, 0.28, 0.88);
  latchL.position.set(-0.22, 0.42, 0);
  const latchR = makeVoxelBox(0.09, 0.1, 0.3, 0xe2c044, 0.28, 0.88);
  latchR.position.set(0.22, 0.42, 0);

  g.add(caseBody, trim, handle, latchL, latchR);
  return g;
}

export function createSoldierRig(name: string, team: TeamId, isTeammate: boolean): SoldierRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const uniformCol = team === 'blue' ? 0x2563eb : 0xdc2626;
  const darkUniform = team === 'blue' ? 0x1d4ed8 : 0x991b1b;
  const skin = 0xe3ba96;
  const boot = 0x2c2824;
  const belt = 0x4b3b2a;

  // Legs (articulated at hip y=0.95)
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.2, 0.96, 0);
  const llThigh = makeVoxelBox(0.32, 0.72, 0.32, darkUniform, 0.82, 0);
  llThigh.position.y = -0.36;
  const llBoot = makeVoxelBox(0.34, 0.24, 0.4, boot, 0.78, 0.05);
  llBoot.position.set(0, -0.84, -0.04);
  leftLeg.add(llThigh, llBoot);

  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.2, 0.96, 0);
  const rlThigh = makeVoxelBox(0.32, 0.72, 0.32, darkUniform, 0.82, 0);
  rlThigh.position.y = -0.36;
  const rlBoot = makeVoxelBox(0.34, 0.24, 0.4, boot, 0.78, 0.05);
  rlBoot.position.set(0, -0.84, -0.04);
  rightLeg.add(rlThigh, rlBoot);

  // Torso
  const torso = makeVoxelBox(0.82, 0.96, 0.46, uniformCol, 0.8, 0);
  torso.position.y = 1.44;
  const waistBelt = makeVoxelBox(0.86, 0.14, 0.5, belt, 0.72, 0.08);
  waistBelt.position.y = 1.04;
  const pack = makeVoxelBox(0.56, 0.58, 0.24, darkUniform, 0.84, 0);
  pack.position.set(0, 1.48, 0.32);

  // Head + Helmet
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.98, 0);
  const head = makeVoxelBox(0.54, 0.54, 0.54, skin, 0.78, 0);
  head.position.y = 0.28;
  const eyes = makeVoxelBox(0.34, 0.08, 0.04, 0x1e2226, 0.6, 0);
  eyes.position.set(0, 0.3, -0.27);
  const helmet = makeVoxelBox(0.64, 0.34, 0.66, darkUniform, 0.55, 0.15);
  helmet.position.set(0, 0.5, 0.01);
  const brim = makeVoxelBox(0.7, 0.08, 0.74, uniformCol, 0.55, 0.15);
  brim.position.set(0, 0.38, -0.01);
  headGroup.add(head, eyes, helmet, brim);

  // Articulated arms holding active tool
  const armGroup = new THREE.Group();
  armGroup.position.set(0, 1.66, -0.08);
  const leftArm = makeVoxelBox(0.26, 0.26, 0.62, uniformCol, 0.8, 0);
  leftArm.position.set(-0.42, -0.06, -0.26);
  leftArm.rotation.y = -0.35;
  const rightArm = makeVoxelBox(0.26, 0.26, 0.64, uniformCol, 0.8, 0);
  rightArm.position.set(0.42, -0.06, -0.26);
  const hand = makeVoxelBox(0.2, 0.2, 0.2, skin, 0.78, 0);
  hand.position.set(0.34, -0.08, -0.56);
  armGroup.add(leftArm, rightArm, hand);

  const gunHolder = new THREE.Group();
  gunHolder.position.set(0.26, -0.06, -0.58);
  armGroup.add(gunHolder);

  const gunMeshes: SoldierRig['gunMeshes'] = {
    pistol: buildWeaponMesh('pistol'),
    smg: buildWeaponMesh('smg'),
    shotgun: buildWeaponMesh('shotgun'),
    rifle: buildWeaponMesh('rifle'),
    sniper: buildWeaponMesh('sniper'),
    spade: buildWeaponMesh('spade'),
    block: buildWeaponMesh('block'),
    grenade: buildWeaponMesh('grenade'),
  };
  for (const m of Object.values(gunMeshes)) {
    m.visible = false;
    gunHolder.add(m);
  }
  const blockMesh = gunMeshes.block.getObjectByName('heldBlockCube') as THREE.Mesh;

  // Carried enemy flag & intel strapped to back (ONLY visible when carryingIntel is true!)
  const enemyFlagTeam: TeamId = team === 'blue' ? 'green' : 'blue';
  const enemyFlagCol = enemyFlagTeam === 'blue' ? 0x2563eb : 0xdc2626;
  const intelBack = buildIntelModel(enemyFlagTeam);
  intelBack.scale.setScalar(0.82);
  intelBack.position.set(0, 1.25, 0.54);
  intelBack.visible = false;

  const poleGroup = new THREE.Group();
  poleGroup.position.set(0.24, 0.48, -0.05);
  const pole = makeVoxelBox(0.08, 3.05, 0.08, 0x2c3238, 0.45, 0.65);
  pole.position.y = 1.5;
  const finial = makeVoxelBox(0.16, 0.16, 0.16, 0xfacc15, 0.25, 0.85);
  finial.position.y = 3.06;
  const backFlagPivot = new THREE.Group();
  backFlagPivot.position.set(0, 2.55, 0.04);
  const flagCloth = makeVoxelBox(0.08, 0.78, 1.28, enemyFlagCol, 0.72, 0.04);
  flagCloth.position.set(0, 0, 0.64);
  const flagStripe = makeVoxelBox(0.1, 0.16, 1.3, 0xf8fafc, 0.65, 0.02);
  flagStripe.position.set(0, 0, 0.64);
  backFlagPivot.add(flagCloth, flagStripe);
  poleGroup.add(pole, finial, backFlagPivot);
  intelBack.add(poleGroup);

  bodyGroup.add(leftLeg, rightLeg, torso, waistBelt, pack, headGroup, armGroup, intelBack);

  const nameSprite = makeNameTagSprite(name, team);
  nameSprite.position.set(0, 3.25, 0);
  nameSprite.visible = isTeammate;
  root.add(nameSprite);

  const carrierBeacon = makeCarrierBeaconSprite(enemyFlagTeam);
  carrierBeacon.position.set(0, 5.15, 0);
  carrierBeacon.visible = false;
  root.add(carrierBeacon);

  const uavArrow = makeEnemyArrowSprite(team);
  uavArrow.position.set(0, 3.65, 0);
  uavArrow.visible = false;
  root.add(uavArrow);

  return {
    root,
    bodyGroup,
    headGroup,
    leftLeg,
    rightLeg,
    armGroup,
    intelBack,
    backFlagPivot,
    carrierBeacon,
    uavArrow,
    nameSprite,
    gunMeshes,
    blockMesh,
  };
}

export function buildTentModel(team: TeamId | 'neutral', label: string): THREE.Group {
  const g = new THREE.Group();
  const canvasColor = team === 'blue' ? 0x2563eb : team === 'green' ? 0xdc2626 : 0xa3a9b0;
  const trimColor = 0xe9eef2;

  // Ground sandbag pad
  const floor = makeVoxelBox(5.2, 0.14, 5.2, 0x8d826e, 0.92, 0);
  floor.position.y = 0.07;
  g.add(floor);

  // Corner wooden posts
  const corners = [
    [-2.1, -2.1],
    [2.1, -2.1],
    [-2.1, 2.1],
    [2.1, 2.1],
  ];
  for (const [cx, cz] of corners) {
    const post = makeVoxelBox(0.24, 2.2, 0.24, 0x694726, 0.88, 0);
    post.position.set(cx, 1.1, cz);
    g.add(post);
  }

  // Pitched canvas roof
  const leftSlope = makeVoxelBox(2.9, 0.18, 4.9, canvasColor, 0.85, 0);
  leftSlope.position.set(-1.12, 2.68, 0);
  leftSlope.rotation.z = 0.48;
  const rightSlope = makeVoxelBox(2.9, 0.18, 4.9, canvasColor, 0.85, 0);
  rightSlope.position.set(1.12, 2.68, 0);
  rightSlope.rotation.z = -0.48;
  const ridge = makeVoxelBox(0.32, 0.32, 5.0, 0x694726, 0.86, 0);
  ridge.position.set(0, 3.3, 0);
  g.add(leftSlope, rightSlope, ridge);

  // White cross medical emblem on front roof slope (iconic AoS tent!)
  const crossV = makeVoxelBox(0.95, 0.22, 0.34, trimColor, 0.72, 0);
  crossV.position.set(-1.12, 2.75, 0);
  crossV.rotation.z = 0.48;
  const crossH = makeVoxelBox(0.34, 0.22, 0.95, trimColor, 0.72, 0);
  crossH.position.set(-1.12, 2.75, 0);
  crossH.rotation.z = 0.48;
  g.add(crossV, crossH);

  // Tall flag pole so bases are readable from across the map
  const pole = makeVoxelBox(0.14, 7.2, 0.14, 0x4b535c, 0.4, 0.7);
  pole.position.set(2.3, 3.6, -2.3);
  const flag = makeVoxelBox(1.8, 1.0, 0.1, canvasColor, 0.75, 0);
  flag.position.set(3.2, 6.6, -2.3);
  flag.name = 'tentFlag';
  g.add(pole, flag);

  // Floating subtle sector label sprite for TC
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(15, 23, 34, 0.72)';
  ctx.fillRect(28, 12, 200, 40);
  ctx.font = 'bold 24px "Barlow Condensed", sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label.toUpperCase(), 128, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  spr.scale.set(3.4, 0.85, 1);
  spr.position.set(0, 7.8, 0);
  g.add(spr);

  return g;
}

export function buildRangeTargetModel(): THREE.Group {
  const g = new THREE.Group();
  const wood = 0x7b5431;
  const stand = makeVoxelBox(0.9, 0.16, 0.65, wood, 0.9, 0);
  stand.position.y = 0.08;
  const post = makeVoxelBox(0.18, 1.9, 0.18, wood, 0.9, 0);
  post.position.y = 1.0;

  // Painted bullseye torso board
  const board = makeVoxelBox(0.96, 1.15, 0.12, 0xe8dcc0, 0.85, 0);
  board.position.y = 1.3;
  const ringRed = makeVoxelBox(0.68, 0.68, 0.14, 0xc93b2f, 0.82, 0);
  ringRed.position.y = 1.3;
  const ringWhite = makeVoxelBox(0.4, 0.4, 0.16, 0xf2f0eb, 0.82, 0);
  ringWhite.position.y = 1.3;
  const bull = makeVoxelBox(0.18, 0.18, 0.18, 0xd83226, 0.82, 0);
  bull.position.y = 1.3;

  // Head plate
  const head = makeVoxelBox(0.48, 0.5, 0.12, 0xe8dcc0, 0.85, 0);
  head.position.y = 2.12;
  const headBull = makeVoxelBox(0.24, 0.24, 0.14, 0xc93b2f, 0.82, 0);
  headBull.position.y = 2.12;

  g.add(stand, post, board, ringRed, ringWhite, bull, head, headBull);
  return g;
}

export function buildDesignatorModel(): THREE.Group {
  const g = new THREE.Group();
  const body = makeVoxelBox(0.24, 0.14, 0.34, 0x374151, 0.55, 0.35);
  body.position.set(0, 0, -0.1);
  const grip = makeVoxelBox(0.11, 0.22, 0.12, 0x1f2937, 0.78, 0.1);
  grip.position.set(0, -0.15, -0.02);
  grip.rotation.x = -0.2;
  const screen = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.1, 0.02),
    new THREE.MeshBasicMaterial({ color: 0xf59e0b })
  );
  screen.position.set(0, 0.05, 0.075);
  const lens = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.08, 0.06),
    new THREE.MeshBasicMaterial({ color: 0xef4444 })
  );
  lens.position.set(0, 0.01, -0.28);
  const antenna = makeVoxelBox(0.025, 0.28, 0.025, 0x9ca3af, 0.35, 0.8);
  antenna.position.set(0.08, 0.2, -0.02);
  g.add(body, grip, screen, lens, antenna);
  return g;
}

export function buildRadioModel(): THREE.Group {
  const g = new THREE.Group();
  const body = makeVoxelBox(0.16, 0.3, 0.1, 0x263238, 0.65, 0.25);
  body.position.set(0, -0.02, -0.05);
  const bumper = makeVoxelBox(0.18, 0.08, 0.115, 0x111827, 0.75, 0.15);
  bumper.position.set(0, -0.14, -0.05);
  const speaker = makeVoxelBox(0.11, 0.09, 0.02, 0x0f172a, 0.8, 0.1);
  speaker.position.set(0, 0.04, 0.005);
  const lcd = new THREE.Mesh(
    new THREE.BoxGeometry(0.105, 0.055, 0.015),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
  );
  lcd.position.set(0, -0.045, 0.006);
  const led = new THREE.Mesh(
    new THREE.BoxGeometry(0.026, 0.026, 0.026),
    new THREE.MeshBasicMaterial({ color: 0x22c55e })
  );
  led.position.set(-0.048, 0.115, 0.004);
  const pttBtn = makeVoxelBox(0.03, 0.08, 0.04, 0xef4444, 0.45, 0.2);
  pttBtn.position.set(-0.088, 0.01, -0.05);
  const knob = makeVoxelBox(0.035, 0.045, 0.035, 0x94a3b8, 0.35, 0.75);
  knob.position.set(0.035, 0.145, -0.05);
  const antenna = makeVoxelBox(0.022, 0.38, 0.022, 0x1e293b, 0.4, 0.65);
  antenna.position.set(0.055, 0.31, -0.07);
  g.add(body, bumper, speaker, lcd, led, pttBtn, knob, antenna);
  return g;
}

export function buildNukeModel(team: TeamId): THREE.Group {
  const g = new THREE.Group();
  const hull = 0x334155;
  const band = 0xfacc15;
  const teamCol = team === 'blue' ? 0x2563eb : 0xdc2626;

  const core = makeVoxelBox(1.8, 5.4, 1.8, hull, 0.38, 0.68);
  const nose = makeVoxelBox(1.25, 1.9, 1.25, 0x0f172a, 0.25, 0.8);
  nose.position.y = -3.4;
  const tip = makeVoxelBox(0.65, 1.1, 0.65, 0xef4444, 0.3, 0.5);
  tip.position.y = -4.6;
  const hazardBand = makeVoxelBox(1.92, 0.75, 1.92, band, 0.45, 0.2);
  hazardBand.position.y = -1.3;
  const teamBand = makeVoxelBox(1.92, 0.75, 1.92, teamCol, 0.45, 0.2);
  teamBand.position.y = 0.8;

  const finX = makeVoxelBox(4.2, 1.7, 0.25, teamCol, 0.45, 0.35);
  finX.position.y = 2.0;
  const finZ = makeVoxelBox(0.25, 1.7, 4.2, teamCol, 0.45, 0.35);
  finZ.position.y = 2.0;

  const flame = new THREE.Mesh(
    new THREE.BoxGeometry(1.2, 2.8, 1.2),
    new THREE.MeshBasicMaterial({ color: 0xff8c1a })
  );
  flame.position.y = 3.9;

  g.add(core, nose, tip, hazardBand, teamBand, finX, finZ, flame);
  return g;
}

export function buildAircraftHealthBar(): { group: THREE.Group; fill: THREE.Mesh } {
  const group = new THREE.Group();
  const bg = new THREE.Mesh(
    new THREE.BoxGeometry(5.6, 0.45, 0.12),
    new THREE.MeshBasicMaterial({ color: 0x0f172a })
  );
  const fill = new THREE.Mesh(
    new THREE.BoxGeometry(5.2, 0.28, 0.16),
    new THREE.MeshBasicMaterial({ color: 0x22c55e })
  );
  group.add(bg, fill);
  return { group, fill };
}

export function buildUAVModel(team: TeamId): { group: THREE.Group; hpBar: { group: THREE.Group; fill: THREE.Mesh } } {
  const g = new THREE.Group();
  const bodyCol = 0xcbd5e1;
  const stripeCol = team === 'blue' ? 0x2563eb : 0xdc2626;
  const dark = 0x334155;

  const fuselage = makeVoxelBox(0.9, 0.55, 4.4, bodyCol, 0.45, 0.4);
  fuselage.castShadow = false;
  const nose = makeVoxelBox(0.75, 0.42, 1.1, dark, 0.35, 0.6);
  nose.position.set(0, -0.05, -2.5);
  nose.castShadow = false;
  const camPod = makeVoxelBox(0.48, 0.38, 0.48, 0x0f172a, 0.25, 0.7);
  camPod.position.set(0, -0.42, -1.3);
  const wing = makeVoxelBox(6.8, 0.18, 1.25, bodyCol, 0.5, 0.35);
  wing.position.set(0, 0.1, 0.1);
  wing.castShadow = false;
  const wingStripeL = makeVoxelBox(1.4, 0.22, 1.28, stripeCol, 0.55, 0.15);
  wingStripeL.position.set(-2.3, 0.1, 0.1);
  const wingStripeR = makeVoxelBox(1.4, 0.22, 1.28, stripeCol, 0.55, 0.15);
  wingStripeR.position.set(2.3, 0.1, 0.1);
  const tailL = makeVoxelBox(0.18, 1.1, 0.85, stripeCol, 0.5, 0.2);
  tailL.position.set(-0.65, 0.55, 1.9);
  tailL.rotation.z = 0.45;
  const tailR = makeVoxelBox(0.18, 1.1, 0.85, stripeCol, 0.5, 0.2);
  tailR.position.set(0.65, 0.55, 1.9);
  tailR.rotation.z = -0.45;
  const beacon = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 0.32, 0.32),
    new THREE.MeshBasicMaterial({ color: stripeCol })
  );
  beacon.position.set(0, -0.4, 1.4);

  const hpBar = buildAircraftHealthBar();
  hpBar.group.position.set(0, 2.2, 0);

  g.add(fuselage, nose, camPod, wing, wingStripeL, wingStripeR, tailL, tailR, beacon, hpBar.group);
  return { group: g, hpBar };
}

export function buildAirstrikeJetModel(team: TeamId): THREE.Group {
  const g = new THREE.Group();
  const hull = 0x475569;
  const stripe = team === 'blue' ? 0x3b82f6 : 0xef4444;
  const dark = 0x1e293b;

  const fuselage = makeVoxelBox(1.6, 1.1, 7.6, hull, 0.4, 0.65);
  fuselage.castShadow = false;
  const nose = makeVoxelBox(1.1, 0.72, 2.2, dark, 0.3, 0.75);
  nose.position.set(0, -0.1, -4.6);
  const canopy = makeVoxelBox(0.92, 0.55, 1.9, 0x38bdf8, 0.15, 0.9);
  canopy.position.set(0, 0.65, -2.0);
  const wings = makeVoxelBox(10.6, 0.28, 2.7, hull, 0.45, 0.55);
  wings.position.set(0, 0.05, 0.6);
  wings.castShadow = false;
  const stripeL = makeVoxelBox(1.8, 0.32, 2.76, stripe, 0.5, 0.2);
  stripeL.position.set(-3.4, 0.05, 0.6);
  const stripeR = makeVoxelBox(1.8, 0.32, 2.76, stripe, 0.5, 0.2);
  stripeR.position.set(3.4, 0.05, 0.6);
  const tailWing = makeVoxelBox(4.4, 0.24, 1.4, hull, 0.45, 0.5);
  tailWing.position.set(0, 0.25, 3.2);
  const finL = makeVoxelBox(0.24, 1.8, 1.5, stripe, 0.45, 0.3);
  finL.position.set(-0.9, 1.1, 3.1);
  const finR = makeVoxelBox(0.24, 1.8, 1.5, stripe, 0.45, 0.3);
  finR.position.set(0.9, 1.1, 3.1);
  const burnerL = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.55, 1.4),
    new THREE.MeshBasicMaterial({ color: 0xffa726 })
  );
  burnerL.position.set(-0.42, 0, 4.4);
  const burnerR = new THREE.Mesh(
    new THREE.BoxGeometry(0.55, 0.55, 1.4),
    new THREE.MeshBasicMaterial({ color: 0xffa726 })
  );
  burnerR.position.set(0.42, 0, 4.4);

  g.add(fuselage, nose, canopy, wings, stripeL, stripeR, tailWing, finL, finR, burnerL, burnerR);
  return g;
}

export function buildHeliModel(team: TeamId): {
  group: THREE.Group;
  rotorMain: THREE.Group;
  rotorTail: THREE.Group;
  hpBar: { group: THREE.Group; fill: THREE.Mesh };
} {
  const group = new THREE.Group();
  const hull = 0x3f4739;
  const dark = 0x1f2937;
  const stripe = team === 'blue' ? 0x2563eb : 0xdc2626;

  const cabin = makeVoxelBox(2.2, 1.8, 4.6, hull, 0.55, 0.45);
  cabin.castShadow = false;
  const canopy = makeVoxelBox(1.8, 1.15, 2.0, 0x1e293b, 0.15, 0.85);
  canopy.position.set(0, 0.25, -2.5);
  const gun = makeVoxelBox(0.32, 0.32, 1.8, 0x111827, 0.3, 0.8);
  gun.position.set(0, -0.95, -2.9);
  const boom = makeVoxelBox(0.82, 0.85, 5.2, hull, 0.55, 0.4);
  boom.position.set(0, 0.25, 4.5);
  const tailFin = makeVoxelBox(0.35, 1.9, 1.35, stripe, 0.5, 0.25);
  tailFin.position.set(0, 0.95, 6.8);
  const wingL = makeVoxelBox(2.6, 0.38, 1.4, stripe, 0.5, 0.3);
  wingL.position.set(-2.3, -0.25, -0.4);
  const wingR = makeVoxelBox(2.6, 0.38, 1.4, stripe, 0.5, 0.3);
  wingR.position.set(2.3, -0.25, -0.4);
  const podL = makeVoxelBox(0.75, 0.75, 1.9, dark, 0.4, 0.65);
  podL.position.set(-3.1, -0.65, -0.5);
  const podR = makeVoxelBox(0.75, 0.75, 1.9, dark, 0.4, 0.65);
  podR.position.set(3.1, -0.65, -0.5);
  const skidL = makeVoxelBox(0.24, 0.24, 4.2, dark, 0.4, 0.7);
  skidL.position.set(-1.1, -1.4, -0.4);
  const skidR = makeVoxelBox(0.24, 0.24, 4.2, dark, 0.4, 0.7);
  skidR.position.set(1.1, -1.4, -0.4);

  const rotorMain = new THREE.Group();
  rotorMain.position.set(0, 1.5, -0.2);
  const mast = makeVoxelBox(0.38, 0.8, 0.38, dark, 0.35, 0.75);
  mast.position.y = -0.35;
  const bladeA = makeVoxelBox(10.8, 0.14, 0.52, 0x111827, 0.4, 0.6);
  const bladeB = makeVoxelBox(0.52, 0.14, 10.8, 0x111827, 0.4, 0.6);
  rotorMain.add(mast, bladeA, bladeB);

  const rotorTail = new THREE.Group();
  rotorTail.position.set(0.45, 1.0, 6.8);
  const tBladeA = makeVoxelBox(0.14, 2.5, 0.28, 0x111827, 0.4, 0.6);
  const tBladeB = makeVoxelBox(0.14, 0.28, 2.5, 0x111827, 0.4, 0.6);
  rotorTail.add(tBladeA, tBladeB);

  const hpBar = buildAircraftHealthBar();
  hpBar.group.position.set(0, 3.0, 0);

  group.add(cabin, canopy, gun, boom, tailFin, wingL, wingR, podL, podR, skidL, skidR, rotorMain, rotorTail, hpBar.group);
  return { group, rotorMain, rotorTail, hpBar };
}

export function buildViewmodelSet(): {
  root: THREE.Group;
  items: Record<ToolId | WeaponId | 'designator' | 'radio', THREE.Group>;
  blockMesh: THREE.Mesh;
  muzzleFlash: THREE.Mesh;
} {
  const root = new THREE.Group();
  const items = {
    spade: buildWeaponMesh('spade'),
    block: buildWeaponMesh('block'),
    weapon: buildWeaponMesh('pistol'), // replaced dynamically or hidden
    pistol: buildWeaponMesh('pistol'),
    smg: buildWeaponMesh('smg'),
    shotgun: buildWeaponMesh('shotgun'),
    rifle: buildWeaponMesh('rifle'),
    sniper: buildWeaponMesh('sniper'),
    grenade: buildWeaponMesh('grenade'),
    designator: buildDesignatorModel(),
    radio: buildRadioModel(),
  };
  items.weapon.visible = false;

  for (const m of Object.values(items)) {
    m.visible = false;
    root.add(m);
  }

  const blockMesh = items.block.getObjectByName('heldBlockCube') as THREE.Mesh;

  const flashGeo = new THREE.BoxGeometry(0.16, 0.16, 0.26);
  const flashMat = new THREE.MeshBasicMaterial({ color: 0xffd15c, transparent: true, opacity: 0.92 });
  const muzzleFlash = new THREE.Mesh(flashGeo, flashMat);
  muzzleFlash.position.set(0, 0.06, -0.82);
  muzzleFlash.visible = false;
  root.add(muzzleFlash);

  return { root, items, blockMesh, muzzleFlash };
}
