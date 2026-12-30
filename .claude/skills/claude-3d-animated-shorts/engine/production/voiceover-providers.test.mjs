import test from 'node:test';
import assert from 'node:assert/strict';
import { createElevenLabsProvider, createGoogleTtsProvider, ProviderError } from './voiceover-providers.mjs';

const originalFetch = globalThis.fetch;

test('ElevenLabs requests timestamped MP3 and applies selected model and speed', async () => {
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options, body: JSON.parse(options.body) };
    return Response.json({
      audio_base64: Buffer.from('fake-mp3').toString('base64'),
      alignment: { character_start_times_seconds: [0, 0.1, 0.2], character_end_times_seconds: [0.1, 0.2, 0.3] },
    });
  };
  try {
    const result = await createElevenLabsProvider({ apiKey: 'secret' }).synthesize({
      text: 'Hi.', voiceId: 'voice-id', language: 'fil', model: 'eleven_multilingual_v2', speed: 0.9,
    });
    assert.match(captured.url, /with-timestamps/u);
    assert.match(captured.url, /mp3_44100_128/u);
    assert.equal(captured.options.headers['xi-api-key'], 'secret');
    assert.equal(captured.body.model_id, 'eleven_multilingual_v2');
    assert.equal(captured.body.language_code, 'fil');
    assert.equal(captured.body.voice_settings.speed, 0.9);
    assert.equal(result.audio.toString(), 'fake-mp3');
    assert.equal(result.alignmentKind, 'character');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('ElevenLabs maps supported emotion tags without losing the source-text offset', async () => {
  let requestText = '';
  globalThis.fetch = async (_url, options) => {
    requestText = JSON.parse(options.body).text;
    return Response.json({
      audio_base64: Buffer.from('fake-mp3').toString('base64'),
      alignment: { character_start_times_seconds: Array.from(requestText, (_, i) => i), character_end_times_seconds: Array.from(requestText, (_, i) => i + 1) },
    });
  };
  try {
    const text = '[excited] Wait!';
    const result = await createElevenLabsProvider({ apiKey: 'secret' }).synthesize({
      text, voiceId: 'voice-id', model: 'eleven_v4', emotion: 'excited',
    });
    assert.ok(requestText.startsWith('[excited] '));
    assert.equal(result.alignmentTextOffset, Array.from('[excited] ').length);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Google synthesizes MP3 with a selected voice and returns word-start timepoints', async () => {
  let captured;
  globalThis.fetch = async (url, options) => {
    captured = { url: new URL(url), body: JSON.parse(options.body) };
    return Response.json({
      audioContent: Buffer.from('fake-mp3').toString('base64'),
      timepoints: [{ markName: 'word-0', timeSeconds: 0.12 }, { markName: 'word-1', timeSeconds: 0.42 }],
    });
  };
  try {
    const result = await createGoogleTtsProvider({ apiKey: 'private-key' }).synthesize({
      text: 'Hello, world!', voiceId: 'en-US-Neural2-F', language: 'en-US', speed: 1.1,
    });
    assert.equal(captured.url.searchParams.get('key'), 'private-key');
    assert.equal(captured.body.voice.name, 'en-US-Neural2-F');
    assert.equal(captured.body.audioConfig.audioEncoding, 'MP3');
    assert.deepEqual(result.wordTimings, [
      { text: 'Hello,', start: 0.12, end: 0.42 },
      { text: 'world!', start: 0.42 },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Google escapes script text while preserving generated SSML timing marks', async () => {
  let ssml = '';
  globalThis.fetch = async (_url, options) => {
    ssml = JSON.parse(options.body).input.ssml;
    return Response.json({ audioContent: Buffer.from('fake-mp3').toString('base64') });
  };
  try {
    await createGoogleTtsProvider({ apiKey: 'private-key' }).synthesize({
      text: '<mark name="user"/> & <tag>', voiceId: 'en-US-Neural2-F', language: 'en-US',
    });
    assert.match(ssml, /<mark name="word-0"\/>/u);
    assert.doesNotMatch(ssml, /<mark name="user"/u);
    assert.match(ssml, /&lt;mark /u);
    assert.match(ssml, /name=&quot;user&quot;/u);
    assert.match(ssml, /&amp;/u);
    assert.match(ssml, /&lt;tag&gt;/u);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('provider failures preserve explicit rate-limit status and retry metadata', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ detail: { message: 'Too many requests' } }), {
    status: 429, headers: { 'content-type': 'application/json', 'retry-after': '5' },
  });
  try {
    await assert.rejects(
      createElevenLabsProvider({ apiKey: 'secret' }).synthesize({ text: 'Hi', voiceId: 'voice-id' }),
      error => error instanceof ProviderError && error.status === 429 && error.retryAfter === '5',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
