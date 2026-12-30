import test from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateCost, parseScriptText, sectionCacheKey, validateProject, wordsFromAlignment,
} from './voiceover.mjs';

test('imports plain paragraphs as scenes and preserves the dialogue text', () => {
  const scenes = parseScriptText('The first line stays intact.\n\nMia: Wait for me!\n');
  assert.equal(scenes.length, 2);
  assert.equal(scenes[0].blocks[0].text, 'The first line stays intact.');
  assert.equal(scenes[1].blocks[0].speakerName, 'Mia');
  assert.equal(scenes[1].blocks[0].text, 'Wait for me!');
});

test('explicit headings group paragraphs into scenes without splitting sentences', () => {
  const scenes = parseScriptText('## Opening\nFirst thought.\nSecond thought.\n\n## Reveal\nA final sentence.');
  assert.deepEqual(scenes.map(scene => scene.title), ['Opening', 'Reveal']);
  assert.equal(scenes[0].blocks.length, 1);
  assert.equal(scenes[0].blocks[0].text, 'First thought.\nSecond thought.');
});

test('parses adjacent speaker turns as separate dialogue sections', () => {
  const scene = parseScriptText('Mia: Wait here.\nNoah: I will be right back.')[0];
  assert.deepEqual(scene.blocks.map(block => [block.speakerId, block.text]), [
    ['mia', 'Wait here.'], ['noah', 'I will be right back.'],
  ]);
});

test('converts Unicode character alignment into exact word spans', () => {
  const words = wordsFromAlignment('Hi, 世界!', {
    character_start_times_seconds: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
    character_end_times_seconds: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7],
  });
  assert.deepEqual(words, [
    { text: 'Hi,', start: 0, end: 0.3 },
    { text: '世界!', start: 0.4, end: 0.7 },
  ]);
});

test('cache identity changes for voice, delivery, speed, or script edits', () => {
  const base = { provider: 'elevenlabs', model: 'eleven_multilingual_v2', voiceId: 'voice-a', language: 'fil', speed: 1, text: 'Kumusta.' };
  const key = sectionCacheKey(base);
  assert.notEqual(sectionCacheKey({ ...base, voiceId: 'voice-b' }), key);
  assert.notEqual(sectionCacheKey({ ...base, speed: 1.1 }), key);
  assert.notEqual(sectionCacheKey({ ...base, text: 'Kumusta po.' }), key);
});

test('estimates model pricing and leaves unknown Google models unpriced', () => {
  assert.equal(estimateCost('elevenlabs', 'eleven_multilingual_v2', 1000).amount, 0.08);
  assert.equal(estimateCost('google', 'en-US-Chirp3-HD-Leda', 1_000_000).amount, 30);
  assert.equal(estimateCost('google', 'future-voice', 100), null);
});

test('validates required narrator settings and stable scene/section identifiers', () => {
  const project = {
    version: 1,
    title: 'Voice test',
    provider: 'elevenlabs',
    settings: { voiceId: 'voice-id', speed: 1 },
    scenes: [{ id: 'opening-1', title: 'Opening', blocks: [{ id: 'line-1', speakerId: 'narrator', text: 'Hello.' }] }],
  };
  assert.equal(validateProject(project), project);
  assert.throws(() => validateProject({ ...project, settings: { ...project.settings, speed: 3 } }), /Speaking speed/u);
  assert.throws(() => validateProject({ ...project, scenes: [{ ...project.scenes[0], id: '../unsafe' }] }), /Scene IDs/u);
});
