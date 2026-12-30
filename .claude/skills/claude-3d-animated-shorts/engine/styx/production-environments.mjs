import * as THREE from 'three';

export const STYX_ENVIRONMENT_PRESETS = Object.freeze({
  'filipino-village-day': Object.freeze({ kind: 'village', lighting: 'daylight' }),
  'filipino-village-sunset': Object.freeze({ kind: 'village', lighting: 'golden-dream' }),
  'filipino-village-night': Object.freeze({ kind: 'village', lighting: 'filipino-night' }),
  'submarine-interior': Object.freeze({ kind: 'submarine', lighting: 'submarine-interior' }),
  'submarine-underwater': Object.freeze({ kind: 'underwater', lighting: 'submarine-underwater' }),
});

const sharedGeometry = {
  box: new THREE.BoxGeometry(1, 1, 1),
  leaf: new THREE.IcosahedronGeometry(1, 1),
  sphere: new THREE.SphereGeometry(1, 12, 8),
  cylinder: new THREE.CylinderGeometry(1, 1, 1, 10),
  treeTrunk: new THREE.CylinderGeometry(0.58, 0.82, 1, 8),
  torus: new THREE.TorusGeometry(1, 0.09, 8, 32),
  grass: new THREE.ConeGeometry(0.055, 0.24, 4),
  plane: new THREE.PlaneGeometry(1, 1),
};
const materials = new Map();
let soilTexture;

function material(color, { roughness = 0.86, metalness = 0, emissive = '#000000', emissiveIntensity = 0 } = {}) {
  const key = [color, roughness, metalness, emissive, emissiveIntensity].join('|');
  if (!materials.has(key)) {
    materials.set(key, new THREE.MeshStandardMaterial({ color, roughness, metalness, emissive, emissiveIntensity }));
  }
  return materials.get(key);
}

function makeMesh(parent, geometry, mat, position, scale, { shadow = true, rotation = null } = {}) {
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.position.set(...position);
  mesh.scale.set(...scale);
  if (rotation) mesh.rotation.set(...rotation);
  mesh.castShadow = shadow;
  mesh.receiveShadow = shadow;
  parent.add(mesh);
  return mesh;
}

function seeded(index, seed) {
  const value = Math.sin(index * 127.1 + seed * 311.7 + 74.7) * 43758.5453;
  return value - Math.floor(value);
}

function getSoilTexture() {
  if (soilTexture) return soilTexture;
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = (y * size + x) * 4;
      const broad = seeded(Math.floor(x / 8) + Math.floor(y / 8) * 16, 29);
      const grain = seeded(x + y * size, 47);
      const variation = (broad - 0.5) * 38 + (grain - 0.5) * 28;
      data[index] = Math.max(0, Math.min(255, 112 + variation));
      data[index + 1] = Math.max(0, Math.min(255, 84 + variation * 0.82));
      data[index + 2] = Math.max(0, Math.min(255, 53 + variation * 0.58));
      data[index + 3] = 255;
    }
  }
  soilTexture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  soilTexture.colorSpace = THREE.SRGBColorSpace;
  soilTexture.wrapS = THREE.RepeatWrapping;
  soilTexture.wrapT = THREE.RepeatWrapping;
  soilTexture.repeat.set(8, 8);
  soilTexture.magFilter = THREE.LinearFilter;
  soilTexture.minFilter = THREE.LinearMipmapLinearFilter;
  soilTexture.generateMipmaps = true;
  soilTexture.needsUpdate = true;
  return soilTexture;
}

function soilMaterial() {
  return material('#ffffff', { roughness: 1 });
}

function makeGrass(parent, seed) {
  const grass = new THREE.InstancedMesh(
    sharedGeometry.grass,
    material('#42683b', { roughness: 1 }),
    620,
  );
  grass.name = 'instanced grass tufts';
  const marker = new THREE.Object3D();
  let placed = 0;
  for (let i = 0; i < grass.count * 2 && placed < grass.count; i++) {
    const x = (seeded(i, seed) - 0.5) * 25;
    const z = (seeded(i + 180, seed) - 0.5) * 22;
    if (Math.abs(x) < 1.05 && Math.abs(z) < 12) continue;
    marker.position.set(x, 0.12, z);
    marker.rotation.set(0, seeded(i + 360, seed) * Math.PI, (seeded(i + 540, seed) - 0.5) * 0.3);
    const s = 0.45 + seeded(i + 720, seed) * 1.1;
    marker.scale.set(s, s, s);
    marker.updateMatrix();
    grass.setMatrixAt(placed++, marker.matrix);
  }
  grass.count = placed;
  grass.instanceMatrix.needsUpdate = true;
  grass.receiveShadow = true;
  parent.add(grass);

  const stones = new THREE.InstancedMesh(
    sharedGeometry.leaf,
    material('#777064', { roughness: 0.98 }),
    108,
  );
  stones.name = 'instanced ground stones';
  let stoneCount = 0;
  for (let i = 0; i < 324 && stoneCount < stones.count; i++) {
    const x = (seeded(i + 920, seed) - 0.5) * 25;
    const z = (seeded(i + 1200, seed) - 0.5) * 22;
    if (Math.abs(x) < 1.5 && Math.abs(z) < 12) continue;
    const size = 0.08 + seeded(i + 1450, seed) * 0.25;
    marker.position.set(x, size * 0.35, z);
    marker.rotation.set(
      seeded(i + 1650, seed) * 0.35,
      seeded(i + 1800, seed) * Math.PI,
      seeded(i + 1950, seed) * 0.24,
    );
    marker.scale.set(size * 1.6, size * 0.7, size);
    marker.updateMatrix();
    stones.setMatrixAt(stoneCount++, marker.matrix);
  }
  stones.count = stoneCount;
  stones.instanceMatrix.needsUpdate = true;
  stones.castShadow = true;
  stones.receiveShadow = true;
  parent.add(stones);
}

function makeTropicalTree(parent, x, z, seed) {
  const root = new THREE.Group();
  root.position.set(x, 0, z);
  parent.add(root);
  root.name = 'large tropical shade tree';
  makeMesh(root, sharedGeometry.treeTrunk, material('#503725', { roughness: 1 }), [0, 2.35, 0], [0.62, 4.7, 0.62]);

  const branches = new THREE.Group();
  branches.name = 'tree branches';
  root.add(branches);
  const branchMat = material('#59402b', { roughness: 1 });
  const branchCount = 7;
  for (let i = 0; i < branchCount; i++) {
    const angle = i * Math.PI * 2 / branchCount + seeded(i, seed) * 0.35;
    const length = 1.55 + seeded(i + 12, seed) * 0.9;
    const rise = 0.65 + seeded(i + 28, seed) * 0.65;
    const start = new THREE.Vector3(Math.cos(angle) * 0.13, 3.2 + seeded(i + 44, seed) * 0.65, Math.sin(angle) * 0.13);
    const end = new THREE.Vector3(Math.cos(angle) * length, start.y + rise, Math.sin(angle) * length);
    const direction = end.clone().sub(start);
    const branch = new THREE.Mesh(sharedGeometry.cylinder, branchMat);
    branch.position.copy(start).add(end).multiplyScalar(0.5);
    branch.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.clone().normalize());
    branch.scale.set(0.18, direction.length(), 0.18);
    branch.castShadow = true;
    branch.receiveShadow = true;
    branches.add(branch);
  }

  const leafA = new THREE.InstancedMesh(sharedGeometry.leaf, material('#315c35'), 48);
  const leafB = new THREE.InstancedMesh(sharedGeometry.leaf, material('#568243'), 42);
  leafA.name = 'dark canopy foliage';
  leafB.name = 'sunlit canopy foliage';
  const marker = new THREE.Object3D();
  for (const [mesh, offset] of [[leafA, 0], [leafB, 19]]) {
    for (let i = 0; i < mesh.count; i++) {
      const n = i + offset;
      const angle = seeded(n, seed) * Math.PI * 2;
      const radius = 0.65 + seeded(n + 50, seed) * 3.1;
      marker.position.set(Math.cos(angle) * radius, 4.0 + seeded(n + 90, seed) * 2.5, Math.sin(angle) * radius * 0.8);
      const size = 0.58 + seeded(n + 120, seed) * 0.8;
      marker.scale.set(size * 1.25, size * 0.82, size * 1.08);
      marker.rotation.set(0, angle, 0);
      marker.updateMatrix();
      mesh.setMatrixAt(i, marker.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
  }
  return root;
}

function makeHut(parent) {
  const hut = new THREE.Group();
  hut.position.set(-4.4, 0, -4.7);
  parent.add(hut);
  const wood = material('#8a5a35');
  const bamboo = material('#c49a5d', { roughness: 0.94 });
  const roof = material('#5e442b', { roughness: 1 });
  const dark = material('#392a22');

  for (const x of [-2, 2]) for (const z of [-1.4, 1.4]) {
    makeMesh(hut, sharedGeometry.box, wood, [x, 0.75, z], [0.16, 1.5, 0.16]);
  }
  makeMesh(hut, sharedGeometry.box, bamboo, [0, 1.55, 0], [4.3, 0.2, 3.2]);
  makeMesh(hut, sharedGeometry.box, bamboo, [0, 2.48, -1.48], [4, 1.8, 0.14]);
  for (const x of [-1.95, 1.95]) makeMesh(hut, sharedGeometry.box, bamboo, [x, 2.48, 0], [0.14, 1.8, 2.9]);
  for (let i = 0; i < 13; i++) {
    const y = 1.78 + i * 0.115;
    makeMesh(hut, sharedGeometry.box, wood, [0, y, 1.47], [3.8, 0.055, 0.08], { shadow: false });
  }
  makeMesh(hut, sharedGeometry.box, dark, [0, 2.15, 1.42], [0.8, 1.15, 0.1]);

  const roofLeft = makeMesh(hut, sharedGeometry.box, roof, [-1.05, 3.75, 0], [2.65, 0.2, 3.9]);
  roofLeft.rotation.z = -0.5;
  const roofRight = makeMesh(hut, sharedGeometry.box, roof, [1.05, 3.75, 0], [2.65, 0.2, 3.9]);
  roofRight.rotation.z = 0.5;
  makeMesh(hut, sharedGeometry.box, wood, [0, 4.5, 0], [0.24, 0.24, 4.1]);
  return hut;
}

function makeMarketStall(parent) {
  const stall = new THREE.Group();
  stall.position.set(2.4, 0, -2.0);
  parent.add(stall);
  const wood = material('#70472d');
  const canvasA = material('#d7b568');
  const canvasB = material('#a94f3d');
  for (const x of [-1.2, 1.2]) {
    makeMesh(stall, sharedGeometry.box, wood, [x, 1.35, 0], [0.12, 2.7, 0.12]);
  }
  makeMesh(stall, sharedGeometry.box, wood, [0, 0.88, 0], [2.7, 0.12, 1.35]);
  makeMesh(stall, sharedGeometry.box, canvasA, [-0.62, 2.75, 0], [1.3, 0.12, 1.65]);
  makeMesh(stall, sharedGeometry.box, canvasB, [0.62, 2.75, 0], [1.3, 0.12, 1.65]);
  makeMesh(stall, sharedGeometry.box, wood, [0, 1.55, 0.55], [2.35, 0.34, 0.6]);
  return stall;
}

function makeFire(parent, dynamicMaterials) {
  const fire = new THREE.Group();
  fire.name = 'campfire with deterministic flame and light';
  fire.position.set(1.35, 0, 1.0);
  fire.scale.setScalar(0.48);
  parent.add(fire);
  const stone = material('#70675a', { roughness: 1 });
  const log = material('#593b29');
  for (let i = 0; i < 9; i++) {
    const angle = (i / 9) * Math.PI * 2;
    const rock = makeMesh(fire, sharedGeometry.leaf, stone, [Math.cos(angle) * 0.52, 0.14, Math.sin(angle) * 0.52], [0.24, 0.2, 0.24]);
    rock.rotation.y = angle;
  }
  for (const angle of [0.6, -0.65]) {
    const stick = makeMesh(fire, sharedGeometry.cylinder, log, [0, 0.28, 0], [0.12, 1.25, 0.12]);
    stick.rotation.z = Math.PI / 2;
    stick.rotation.y = angle;
  }

  const flames = [];
  for (let i = 0; i < 4; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: i % 2 ? '#ff7a28' : '#ffd34f',
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    dynamicMaterials.push(mat);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.22 - i * 0.02, 0.74 - i * 0.07, 7), mat);
    flame.name = 'campfire flame ' + i;
    flame.position.set((i % 2 ? -1 : 1) * 0.13, 0.68 + (i % 2) * 0.12, (i - 1.5) * 0.08);
    flame.castShadow = false;
    fire.add(flame);
    flames.push({ flame, phase: i * 1.7 });
  }
  const light = new THREE.PointLight('#ff8c35', 2.1, 8, 2);
  light.position.set(0, 1.0, 0);
  fire.add(light);
  return {
    update(seconds) {
      for (const { flame, phase } of flames) {
        const flicker = 0.82 + Math.sin(seconds * 12 + phase) * 0.12 + Math.sin(seconds * 21 + phase * 0.7) * 0.06;
        flame.scale.y = flicker;
        flame.rotation.z = Math.sin(seconds * 8 + phase) * 0.1;
      }
      light.intensity = 1.85 + Math.sin(seconds * 11) * 0.2 + Math.sin(seconds * 17) * 0.1;
    },
  };
}

function makeSmoke(parent, dynamicMaterials) {
  const puffs = [];
  for (let i = 0; i < 7; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: '#9ba6a7',
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    dynamicMaterials.push(mat);
    const puff = new THREE.Mesh(sharedGeometry.sphere, mat);
    puff.name = 'animated smoke puff ' + i;
    puff.position.set(1.05, 1.25, 1.1);
    puff.scale.setScalar(0.1);
    puff.renderOrder = 2;
    parent.add(puff);
    puffs.push({ puff, mat, phase: i / 7 });
  }
  return {
    update(seconds) {
      for (const { puff, mat, phase } of puffs) {
        const cycle = ((seconds * 0.28 + phase) % 1 + 1) % 1;
        puff.position.set(1.35 + Math.sin(seconds * 1.1 + phase * 7) * 0.1, 0.45 + cycle * 1.5, 1.0 + Math.cos(seconds + phase * 5) * 0.07);
        const size = 0.07 + cycle * 0.24;
        puff.scale.set(size * 1.08, size, size * 0.92);
        mat.opacity = Math.sin(Math.PI * cycle) * 0.2;
      }
    },
  };
}

function createVillage(parent, preset, seed, dynamicMaterials) {
  const group = new THREE.Group();
  group.name = 'FilipinoVillageEnvironment';
  parent.add(group);
  const groundMat = soilMaterial();
  groundMat.map = getSoilTexture();
  groundMat.needsUpdate = true;
  const ground = makeMesh(group, sharedGeometry.plane, groundMat, [0, -0.06, 0], [80, 80, 1], { shadow: false });
  ground.name = 'textured earth ground';
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  makeMesh(group, sharedGeometry.box, material('#b18a59', { roughness: 1 }), [0, 0.012, -0.2], [1.4, 0.025, 24], { shadow: false });
  makeGrass(group, seed);
  makeHut(group);
  makeMarketStall(group);
  const trees = [
    makeTropicalTree(group, -2.6, -2.5, seed + 3),
    makeTropicalTree(group, 2.7, -2.6, seed + 8),
    makeTropicalTree(group, -3.0, 1.7, seed + 13),
  ];
  const fire = makeFire(group, dynamicMaterials);
  const smoke = makeSmoke(group, dynamicMaterials);
  if (preset === 'filipino-village-night') {
    const lantern = new THREE.PointLight('#ffb55e', 1.25, 10, 2);
    lantern.position.set(-2.2, 3.2, -2.6);
    group.add(lantern);
  }
  return {
    group,
    lighting: STYX_ENVIRONMENT_PRESETS[preset].lighting,
    update(seconds) {
      fire.update(seconds);
      smoke.update(seconds);
      for (let i = 0; i < trees.length; i++) {
        trees[i].rotation.z = Math.sin(seconds * 0.55 + i * 1.4) * 0.025;
      }
    },
  };
}

function makePanel(parent, x, y, z, width, height, color = '#36546a') {
  makeMesh(parent, sharedGeometry.box, material(color, { roughness: 0.62, metalness: 0.42 }), [x, y, z], [width, height, 0.12]);
  makeMesh(parent, sharedGeometry.box, material('#173247', { roughness: 0.56, metalness: 0.5 }), [x, y, z + 0.08], [width * 0.86, height * 0.76, 0.035], { shadow: false });
}

function createSubmarine(parent) {
  const group = new THREE.Group();
  group.name = 'SubmarineInteriorEnvironment';
  parent.add(group);
  const steel = material('#3e5b6d', { roughness: 0.58, metalness: 0.6 });
  const floor = makeMesh(group, sharedGeometry.box, material('#344857', { roughness: 0.8, metalness: 0.35 }), [0, -0.1, 0], [14, 0.2, 12]);
  floor.receiveShadow = true;
  makeMesh(group, sharedGeometry.box, steel, [0, 2.3, -5.8], [14, 4.8, 0.32]);
  for (const x of [-6.8, 6.8]) makeMesh(group, sharedGeometry.box, steel, [x, 2.3, 0], [0.32, 4.8, 12]);
  for (const x of [-5, -2.5, 0, 2.5, 5]) {
    const rib = makeMesh(group, sharedGeometry.box, material('#5b7180', { roughness: 0.52, metalness: 0.65 }), [x, 2.3, -5.48], [0.11, 4.35, 0.17]);
    rib.castShadow = false;
  }

  const door = new THREE.Group();
  door.position.set(0, 2.15, -5.48);
  group.add(door);
  const ringMat = material('#a6b0ad', { roughness: 0.36, metalness: 0.78 });
  const ring = makeMesh(door, sharedGeometry.torus, ringMat, [0, 0, 0], [1.35, 1.35, 1]);
  ring.rotation.z = 0;
  const doorPlate = makeMesh(door, sharedGeometry.cylinder, material('#263d4c', { roughness: 0.54, metalness: 0.5 }), [0, 0, -0.08], [1.23, 0.16, 1.23]);
  doorPlate.rotation.x = Math.PI / 2;
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const bolt = makeMesh(door, sharedGeometry.sphere, material('#d0d5d0', { roughness: 0.36, metalness: 0.72 }), [Math.cos(angle) * 1.32, Math.sin(angle) * 1.32, 0.06], [0.09, 0.09, 0.09], { shadow: false });
    bolt.name = 'pressure-door bolt';
  }
  makeMesh(door, sharedGeometry.box, material('#58707b', { roughness: 0.55, metalness: 0.6 }), [0, 0, 0.03], [0.16, 1.15, 0.1]);

  const windowMat = material('#0b5b89', { roughness: 0.2, metalness: 0.16, emissive: '#0b5b89', emissiveIntensity: 0.85 });
  for (const x of [-4.3, 4.3]) {
    const porthole = makeMesh(group, sharedGeometry.cylinder, windowMat, [x, 2.45, -5.52], [0.88, 0.1, 0.88], { shadow: false });
    porthole.rotation.x = Math.PI / 2;
    const frame = makeMesh(group, sharedGeometry.torus, ringMat, [x, 2.45, -5.43], [0.98, 0.98, 1], { shadow: false });
    frame.rotation.z = 0;
  }

  makePanel(group, -3.4, 1.55, -4.95, 2.4, 1.5);
  makePanel(group, 3.3, 1.55, -4.95, 2.6, 1.5);
  const gauge = material('#f0c879', { roughness: 0.4, emissive: '#b87820', emissiveIntensity: 0.24 });
  for (const x of [-4, -3.1, 2.5, 3.4, 4.3]) {
    const dial = makeMesh(group, sharedGeometry.cylinder, gauge, [x, 2.15, -4.82], [0.22, 0.12, 0.22], { shadow: false });
    dial.rotation.x = Math.PI / 2;
  }
  for (let i = 0; i < 5; i++) {
    const pipe = makeMesh(group, sharedGeometry.cylinder, ringMat, [-6.0 + i * 0.18, 2.25, -5.18], [0.055, 4.2, 0.055], { shadow: false });
    pipe.rotation.z = 0.03 * (i - 2);
  }
  const workLight = new THREE.PointLight('#76b9dc', 1.0, 13, 2);
  workLight.position.set(0, 3.8, 0);
  group.add(workLight);
  const warmLight = new THREE.PointLight('#ffb563', 1.25, 10, 2);
  warmLight.position.set(0, 2.8, 1.0);
  group.add(warmLight);

  return { group, lighting: STYX_ENVIRONMENT_PRESETS['submarine-interior'].lighting, update() {} };
}

function createUnderwater(parent, seed) {
  const group = new THREE.Group();
  group.name = 'SubmarineUnderwaterEnvironment';
  parent.add(group);
  makeMesh(group, sharedGeometry.plane, material('#0b4972', { roughness: 0.95, emissive: '#06385c', emissiveIntensity: 0.12 }), [0, 0, -12], [50, 25, 1], { shadow: false });
  const sub = new THREE.Group();
  sub.position.set(0, 0, -4);
  group.add(sub);
  makeMesh(sub, sharedGeometry.sphere, material('#b8a574', { roughness: 0.48, metalness: 0.48 }), [0, 0, 0], [3.7, 1.12, 1.25]);
  makeMesh(sub, sharedGeometry.sphere, material('#bcae85', { roughness: 0.46, metalness: 0.5 }), [3.2, 0, 0], [0.9, 0.86, 0.9]);
  for (const x of [-1.4, -0.45, 0.5, 1.45]) {
    makeMesh(sub, sharedGeometry.torus, material('#283c4a', { roughness: 0.4, metalness: 0.7 }), [x, 0.18, 1.07], [0.24, 0.24, 1], { shadow: false });
  }
  makeMesh(sub, sharedGeometry.box, material('#9e916e', { roughness: 0.5, metalness: 0.5 }), [-3.6, -0.1, 0], [0.65, 0.16, 0.32]);
  makeMesh(sub, sharedGeometry.box, material('#9e916e', { roughness: 0.5, metalness: 0.5 }), [-4.0, 0.25, 0], [0.2, 0.65, 0.3]);
  const bubble = new THREE.InstancedMesh(sharedGeometry.sphere, material('#9bdcff', { roughness: 0.18, metalness: 0.06, emissive: '#1c78a7', emissiveIntensity: 0.25 }), 24);
  bubble.material.transparent = true;
  bubble.material.opacity = 0.58;
  bubble.material.depthWrite = false;
  const marker = new THREE.Object3D();
  group.add(bubble);
  function update(seconds) {
    for (let i = 0; i < bubble.count; i++) {
      const x = (seeded(i, seed) - 0.5) * 17;
      const z = -11 + seeded(i + 35, seed) * 16;
      const phase = seeded(i + 70, seed);
      const y = -4 + ((seconds * (0.28 + phase * 0.44) + phase * 11) % 10);
      const size = 0.045 + seeded(i + 105, seed) * 0.09;
      marker.position.set(x + Math.sin(seconds + i) * 0.12, y, z);
      marker.scale.setScalar(size);
      marker.updateMatrix();
      bubble.setMatrixAt(i, marker.matrix);
    }
    bubble.instanceMatrix.needsUpdate = true;
  }
  return { group, lighting: STYX_ENVIRONMENT_PRESETS['submarine-underwater'].lighting, update };
}

export function createStyxEnvironment(parent, preset, { seed = 0 } = {}) {
  if (!Object.hasOwn(STYX_ENVIRONMENT_PRESETS, preset)) {
    throw new RangeError('Unknown Styx environment preset: ' + preset);
  }
  const dynamicMaterials = [];
  const environment = STYX_ENVIRONMENT_PRESETS[preset];
  const built = environment.kind === 'village'
    ? createVillage(parent, preset, seed, dynamicMaterials)
    : environment.kind === 'submarine'
      ? createSubmarine(parent)
      : createUnderwater(parent, seed);
  let disposed = false;
  return {
    ...built,
    dispose() {
      if (disposed) return;
      disposed = true;
      built.group.removeFromParent();
      for (const mat of dynamicMaterials) mat.dispose();
    },
  };
}
