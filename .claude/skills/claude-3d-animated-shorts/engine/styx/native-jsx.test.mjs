import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import * as THREE from 'three';
import {node, withCardTree} from './native-jsx.mjs';

test('creates an unnamed group when JSX supplies no props', () => {
  const cache = {groups: [], meshes: []};
  const group = withCardTree(cache, () => node('group', null));
  assert.ok(group instanceof THREE.Group);
  assert.equal(group.name, '');
});
