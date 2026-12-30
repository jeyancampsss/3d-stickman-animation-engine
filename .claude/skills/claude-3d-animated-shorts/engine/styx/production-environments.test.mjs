import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';
import { createStyxEnvironment, STYX_ENVIRONMENT_PRESETS } from './production-environments.mjs';
import { ENVIRONMENT_LIGHTING } from './environment.mjs';

test('production environment presets define all village and submarine lighting looks', () => {
  assert.deepEqual(Object.keys(STYX_ENVIRONMENT_PRESETS), [
    'filipino-village-day',
    'filipino-village-sunset',
    'filipino-village-night',
    'submarine-interior',
    'submarine-underwater',
  ]);
  for (const { lighting } of Object.values(STYX_ENVIRONMENT_PRESETS)) {
    assert.ok(ENVIRONMENT_LIGHTING[lighting]);
  }
});

test('village presets create shared 3D sets with deterministic frame updates and disposal', () => {
  const scene = new THREE.Scene();
  const a = createStyxEnvironment(scene, 'filipino-village-night', { seed: 12 });
  const b = createStyxEnvironment(scene, 'filipino-village-night', { seed: 12 });
  a.update(2.5);
  b.update(2.5);
  assert.equal(a.group.name, 'FilipinoVillageEnvironment');
  assert.equal(a.group.children.length, b.group.children.length);
  assert.equal(a.lighting, 'filipino-night');
  const ground = a.group.getObjectByName('textured earth ground');
  const grass = a.group.getObjectByName('instanced grass tufts');
  const stones = a.group.getObjectByName('instanced ground stones');
  const tree = a.group.getObjectByName('large tropical shade tree');
  assert.ok(ground.material.map instanceof THREE.DataTexture);
  assert.equal(ground.material.map.colorSpace, THREE.SRGBColorSpace);
  assert.ok(grass.count >= 500);
  assert.ok(stones.count >= 80);
  assert.deepEqual(Array.from(grass.instanceMatrix.array), Array.from(b.group.getObjectByName('instanced grass tufts').instanceMatrix.array));
  assert.deepEqual(Array.from(stones.instanceMatrix.array), Array.from(b.group.getObjectByName('instanced ground stones').instanceMatrix.array));
  assert.equal(tree.getObjectByName('dark canopy foliage').count, 48);
  assert.equal(tree.getObjectByName('sunlit canopy foliage').count, 42);
  assert.ok(tree.getObjectByName('tree branches').children.length >= 5);

  const flame = a.group.getObjectByName('campfire flame 0');
  const smoke = a.group.getObjectByName('animated smoke puff 0');
  assert.ok(smoke.material.opacity > 0.12);
  a.update(7);
  a.update(2.5);
  b.update(2.5);
  assert.deepEqual(flame.scale.toArray(), b.group.getObjectByName('campfire flame 0').scale.toArray());
  assert.equal(smoke.material.opacity,
    b.group.getObjectByName('animated smoke puff 0').material.opacity);
  a.dispose();
  a.dispose();
  assert.equal(a.group.parent, null);
  b.dispose();
});

test('submarine interior and underwater environments build distinct scene roots', () => {
  const scene = new THREE.Scene();
  const interior = createStyxEnvironment(scene, 'submarine-interior');
  const exterior = createStyxEnvironment(scene, 'submarine-underwater', { seed: 4 });
  interior.update(1);
  exterior.update(1);
  assert.equal(interior.group.name, 'SubmarineInteriorEnvironment');
  assert.equal(exterior.group.name, 'SubmarineUnderwaterEnvironment');
  assert.ok(interior.group.children.length >= 20);
  assert.ok(exterior.group.children.some((child) => child.isInstancedMesh));
  interior.dispose();
  exterior.dispose();
});

test('unknown environment IDs fail clearly', () => {
  assert.throws(() => createStyxEnvironment(new THREE.Scene(), 'not-a-location'), /Unknown Styx environment preset/);
});
