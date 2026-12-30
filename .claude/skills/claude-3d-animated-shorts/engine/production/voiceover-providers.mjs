import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const ELEVENLABS_URL = 'https://api.elevenlabs.io/v1';
const GOOGLE_URL = 'https://texttospeech.googleapis.com/v1';

function configuredKey(environmentName, relativeFile) {
  const fromEnvironment = process.env[environmentName];
  if (typeof fromEnvironment === 'string' && fromEnvironment.trim()) return fromEnvironment.trim();
  try {
    const fromFile = readFileSync(path.join(homedir(), relativeFile), 'utf8').trim();
    return fromFile || null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new ProviderError(environmentName === 'ELEVENLABS_API_KEY' ? 'elevenlabs' : 'google',
      `Could not read the configured ${environmentName} key file`);
  }
}

export class ProviderError extends Error {
  constructor(provider, message, { status = null, retryAfter = null } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.provider = provider;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

async function responseJson(provider, response) {
  if (!response.ok) {
    const retryAfter = response.headers.get('retry-after');
    let detail = `Request failed with HTTP ${response.status}`;
    try {
      const payload = await response.json();
      const message = payload?.detail?.message || payload?.error?.message || payload?.message;
      if (typeof message === 'string') detail += `: ${message.slice(0, 300)}`;
    } catch {
      // Do not surface arbitrary response bodies or credentials in server errors.
    }
    throw new ProviderError(provider, detail, { status: response.status, retryAfter });
  }
  try {
    return await response.json();
  } catch {
    throw new ProviderError(provider, 'Provider returned invalid JSON', { status: response.status });
  }
}

async function postJson(provider, url, headers, body) {
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
  } catch {
    throw new ProviderError(provider, 'Network request failed or timed out');
  }
  return responseJson(provider, response);
}

function requireKey(key, provider, variable) {
  if (typeof key !== 'string' || !key.trim()) throw new ProviderError(provider, `${variable} is not configured`, { status: 503 });
  return key.trim();
}

const EMOTION_TAGS = {
  excited: '[excited]',
  sad: '[sad]',
  curious: '[curious]',
  whispering: '[whispers]',
  angry: '[angry]',
};

function alignmentWordMarks(text) {
  const marks = [];
  let cursor = 0;
  let ssmlText = '';
  for (const match of text.matchAll(/\S+/gu)) {
    const name = `word-${marks.length}`;
    marks.push({ name, text: match[0] });
    ssmlText += `${escapeXml(text.slice(cursor, match.index))}<mark name="${name}"/>${escapeXml(match[0])}`;
    cursor = match.index + match[0].length;
  }
  ssmlText += escapeXml(text.slice(cursor));
  return { marks, ssmlText };
}

function escapeXml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

export function createElevenLabsProvider({ apiKey = configuredKey('ELEVENLABS_API_KEY', '.config/elevenlabs/key') } = {}) {
  const key = () => requireKey(apiKey, 'elevenlabs', 'ELEVENLABS_API_KEY');
  return {
    id: 'elevenlabs',
    async listVoices() {
      let response;
      try {
        response = await fetch(`${ELEVENLABS_URL}/voices`, {
          headers: { 'xi-api-key': key() },
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        throw new ProviderError('elevenlabs', 'Voice list request failed or timed out');
      }
      const payload = await responseJson('elevenlabs', response);
      if (!Array.isArray(payload.voices)) throw new ProviderError('elevenlabs', 'Voice list response is malformed');
      return payload.voices.map(voice => ({
        id: voice.voice_id,
        name: voice.name,
        gender: voice.labels?.gender || 'unknown',
        language: voice.labels?.language || 'multilingual',
        previewUrl: voice.preview_url || null,
      })).filter(voice => typeof voice.id === 'string' && typeof voice.name === 'string');
    },
    async synthesize({ text, voiceId, language, model, speed, style, emotion }) {
      const selectedModel = model || 'eleven_multilingual_v2';
      const tag = selectedModel === 'eleven_v4' || selectedModel === 'eleven_v3' ? EMOTION_TAGS[emotion] : null;
      const emotionPrefix = tag ? `${tag} ` : '';
      const requestText = `${emotionPrefix}${text}`;
      const url = `${ELEVENLABS_URL}/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=mp3_44100_128`;
      const payload = await postJson('elevenlabs', url, { 'xi-api-key': key() }, {
        text: requestText,
        model_id: selectedModel,
        ...(language ? { language_code: language } : {}),
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.75,
          ...(Number.isFinite(style) ? { style } : {}),
          ...(Number.isFinite(speed) ? { speed } : {}),
        },
      });
      if (typeof payload.audio_base64 !== 'string' || !payload.audio_base64) {
        throw new ProviderError('elevenlabs', 'Speech response did not contain MP3 audio');
      }
      const audio = Buffer.from(payload.audio_base64, 'base64');
      if (!audio.length) throw new ProviderError('elevenlabs', 'Speech response contained empty audio');
      const alignment = payload.alignment || payload.normalized_alignment;
      return {
        audio,
        alignment,
        alignmentTextOffset: Array.from(emotionPrefix).length,
        alignmentKind: alignment ? 'character' : 'none',
        format: 'mp3',
      };
    },
    estimateCost(model, characters) {
      return { amount: characters * (/turbo|flash/i.test(model || '') ? 0.04 : 0.08) / 1000, currency: 'USD' };
    },
  };
}

export function createGoogleTtsProvider({ apiKey = configuredKey('GOOGLE_TTS_API_KEY', '.config/google-cloud-tts/key') } = {}) {
  const key = () => requireKey(apiKey, 'google', 'GOOGLE_TTS_API_KEY');
  return {
    id: 'google',
    async listVoices(language) {
      let response;
      try {
        const url = new URL(`${GOOGLE_URL}/voices`);
        url.searchParams.set('key', key());
        if (language) url.searchParams.set('languageCode', language);
        response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      } catch (error) {
        if (error instanceof ProviderError) throw error;
        throw new ProviderError('google', 'Voice list request failed or timed out');
      }
      const payload = await responseJson('google', response);
      if (!Array.isArray(payload.voices)) throw new ProviderError('google', 'Voice list response is malformed');
      return payload.voices.map(voice => ({
        id: voice.name,
        name: voice.name,
        gender: String(voice.ssmlGender || 'unknown').toLowerCase(),
        language: Array.isArray(voice.languageCodes) ? voice.languageCodes[0] : 'unknown',
        previewUrl: null,
        sampleRequiresSynthesis: true,
      })).filter(voice => typeof voice.id === 'string');
    },
    async synthesize({ text, voiceId, language, speed, pitch = 0 }) {
      const markable = !/(Chirp3-HD|Studio)/i.test(voiceId);
      const { marks, ssmlText } = markable ? alignmentWordMarks(text) : { marks: [], ssmlText: '' };
      const spokenText = markable
        ? `<speak><prosody rate="${Math.round((speed || 1) * 100)}%">${ssmlText}</prosody></speak>`
        : text;
      const url = new URL(`${GOOGLE_URL}/text:synthesize`);
      url.searchParams.set('key', key());
      const payload = await postJson('google', url, {}, {
        input: markable ? { ssml: spokenText } : { text },
        voice: { languageCode: language || 'en-US', name: voiceId },
        audioConfig: {
          audioEncoding: 'MP3',
          ...(Number.isFinite(speed) ? { speakingRate: speed } : {}),
          ...(Number.isFinite(pitch) ? { pitch } : {}),
        },
        ...(markable ? { enableTimePointing: ['SSML_MARK'] } : {}),
      });
      if (typeof payload.audioContent !== 'string' || !payload.audioContent) {
        throw new ProviderError('google', 'Speech response did not contain MP3 audio');
      }
      const audio = Buffer.from(payload.audioContent, 'base64');
      if (!audio.length) throw new ProviderError('google', 'Speech response contained empty audio');
      const starts = new Map((payload.timepoints || []).map(point => [point.markName, point.timeSeconds]));
      const wordTimings = marks.flatMap((mark, index) => {
        const start = starts.get(mark.name);
        if (!Number.isFinite(start)) return [];
        const nextStart = starts.get(marks[index + 1]?.name);
        return [{ text: mark.text, start, ...(Number.isFinite(nextStart) ? { end: nextStart } : {}) }];
      });
      return {
        audio,
        wordTimings,
        alignmentKind: wordTimings.length === marks.length && marks.length ? 'word-start' : 'scene-only',
        ...(wordTimings.length === marks.length ? {} : { wordTimings: [] }),
        format: 'mp3',
      };
    },
    estimateCost(model, characters) {
      const rate = /Chirp3-HD/i.test(model || '') ? 30
        : /Neural2/i.test(model || '') ? 16
          : /Studio/i.test(model || '') ? 160
            : /Standard|Wavenet/i.test(model || '') ? 4 : null;
      return rate === null ? null : { amount: characters * rate / 1_000_000, currency: 'USD' };
    },
  };
}

export function getVoiceoverProvider(providerId, options = {}) {
  if (providerId === 'elevenlabs') return createElevenLabsProvider(options);
  if (providerId === 'google') return createGoogleTtsProvider(options);
  throw new TypeError(`Unsupported TTS provider: ${providerId}`);
}

export const PROVIDER_INFO = {
  elevenlabs: { keyConfigured: Boolean(configuredKey('ELEVENLABS_API_KEY', '.config/elevenlabs/key')), keyName: 'ELEVENLABS_API_KEY' },
  google: { keyConfigured: Boolean(configuredKey('GOOGLE_TTS_API_KEY', '.config/google-cloud-tts/key')), keyName: 'GOOGLE_TTS_API_KEY' },
};
