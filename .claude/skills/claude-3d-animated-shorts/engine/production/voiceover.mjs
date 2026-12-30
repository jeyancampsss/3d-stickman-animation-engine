import { createHash } from 'node:crypto';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const cleanId = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

export function parseScriptText(source) {
  if (typeof source !== 'string' || !source.trim()) throw new TypeError('Script text must not be empty');
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const explicitScenes = lines.some(line => /^##\s+\S/.test(line));
  const scenes = [];
  let title = 'Scene 1';
  let blocks = [];
  let paragraph = [];
  const addBlock = (speaker, text) => {
    blocks.push({
      id: `line-${scenes.length + 1}-${blocks.length + 1}`,
      speakerId: cleanId(speaker) || 'narrator',
      speakerName: speaker,
      text,
    });
  };
  const flushParagraph = () => {
    const raw = paragraph.join('\n').trim();
    paragraph = [];
    if (!raw) return;
    const rows = raw.split('\n');
    const labeledRows = rows.map(row => row.match(/^([^:\n]{1,48}):\s+([\s\S]+)$/u));
    if (labeledRows.every(Boolean)) {
      for (const dialogue of labeledRows) addBlock(dialogue[1].trim(), dialogue[2]);
      return;
    }
    const firstLine = rows[0].match(/^([^:\n]{1,48}):\s+([\s\S]+)$/u);
    addBlock(firstLine ? firstLine[1].trim() : 'Narrator', [
      firstLine ? firstLine[2] : rows[0],
      ...rows.slice(1),
    ].join('\n'));
  };
  const flushScene = () => {
    flushParagraph();
    if (!blocks.length) return;
    const sceneTitle = explicitScenes ? title : `Scene ${scenes.length + 1}`;
    const baseId = cleanId(sceneTitle) || `scene-${scenes.length + 1}`;
    let id = baseId;
    let duplicate = 2;
    while (scenes.some(scene => scene.id === id)) id = `${baseId}-${duplicate++}`;
    scenes.push({ id, title: sceneTitle, blocks });
    blocks = [];
    if (!explicitScenes) title = `Scene ${scenes.length + 1}`;
  };
  for (const line of lines) {
    const heading = line.match(/^##\s+(.+?)\s*$/u);
    if (heading) {
      flushScene();
      title = heading[1].trim();
    } else if (!line.trim()) {
      flushParagraph();
      if (!explicitScenes) flushScene();
    } else {
      paragraph.push(line);
    }
  }
  flushScene();
  if (!scenes.length) throw new TypeError('Script text did not contain any narration or dialogue');
  return scenes;
}

export function validateProject(project) {
  if (!object(project) || project.version !== 1 || typeof project.title !== 'string' || !project.title.trim()) {
    throw new TypeError('Invalid voiceover project');
  }
  if (!['elevenlabs', 'google'].includes(project.provider)) throw new TypeError('Choose ElevenLabs or Google Cloud TTS');
  if (!Array.isArray(project.scenes) || !project.scenes.length) throw new TypeError('Project must contain at least one scene');
  const sceneIds = new Set();
  const blockIds = new Set();
  for (const scene of project.scenes) {
    if (!object(scene) || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(scene.id) || sceneIds.has(scene.id)) {
      throw new TypeError('Scene IDs must be unique lowercase letters, digits, or hyphens');
    }
    sceneIds.add(scene.id);
    if (!Array.isArray(scene.blocks) || !scene.blocks.length) throw new TypeError(`Scene ${scene.id} has no dialogue sections`);
    for (const block of scene.blocks) {
      if (!object(block) || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(block.id) || blockIds.has(block.id)) {
        throw new TypeError('Dialogue section IDs must be unique lowercase letters, digits, or hyphens');
      }
      if (typeof block.text !== 'string' || !block.text.trim()) throw new TypeError(`Dialogue section ${block.id} is empty`);
      if (typeof block.speakerId !== 'string' || !block.speakerId.trim()) throw new TypeError(`Dialogue section ${block.id} has no speaker`);
      blockIds.add(block.id);
    }
  }
  if (!object(project.settings) || typeof project.settings.voiceId !== 'string' || !project.settings.voiceId.trim()) {
    throw new TypeError('Choose a narrator voice before generating audio');
  }
  const [minSpeed, maxSpeed] = project.provider === 'elevenlabs' ? [0.7, 1.2] : [0.25, 4];
  if (!Number.isFinite(project.settings.speed) || project.settings.speed < minSpeed || project.settings.speed > maxSpeed) {
    throw new RangeError(`Speaking speed must be between ${minSpeed} and ${maxSpeed} for ${project.provider}`);
  }
  return project;
}

export function sectionCacheKey({ provider, model, voiceId, language, speed, style, emotion, text, format = 'mp3' }) {
  const canonical = JSON.stringify({ provider, model, voiceId, language, speed, style, emotion, text, format });
  return createHash('sha256').update(canonical).digest('hex');
}

export function wordsFromAlignment(text, alignment, offset = 0) {
  if (!alignment || !Array.isArray(alignment.character_start_times_seconds) ||
      !Array.isArray(alignment.character_end_times_seconds)) return [];
  const starts = alignment.character_start_times_seconds;
  const ends = alignment.character_end_times_seconds;
  if (starts.length !== ends.length) throw new TypeError('Provider returned mismatched character alignment arrays');
  const characters = Array.from(text);
  const words = [];
  const tokenPattern = /\S+/gu;
  let match;
  while ((match = tokenPattern.exec(text))) {
    const prefixLength = Array.from(text.slice(0, match.index)).length;
    const tokenChars = Array.from(match[0]);
    let first = tokenChars.findIndex(character => !/\s/u.test(character));
    let last = tokenChars.length - 1;
    while (last >= 0 && /\s/u.test(tokenChars[last])) last--;
    const startIndex = offset + prefixLength + Math.max(first, 0);
    const endIndex = offset + prefixLength + last;
    if (startIndex >= starts.length || endIndex >= ends.length || endIndex < startIndex) {
      throw new TypeError('Provider alignment does not cover the generated script text');
    }
    words.push({
      text: match[0],
      start: starts[startIndex],
      end: ends[endIndex],
    });
  }
  if (!words.length && characters.some(character => !/\s/u.test(character))) {
    throw new TypeError('Provider alignment did not contain any word timings');
  }
  return words;
}

export function estimateCost(provider, model, characterCount) {
  if (!Number.isSafeInteger(characterCount) || characterCount < 0) throw new RangeError('Invalid character count');
  if (provider === 'elevenlabs') {
    const rate = /turbo|flash/i.test(model) ? 0.04 : 0.08;
    return { amount: characterCount * rate / 1000, currency: 'USD', basis: 'characters', ratePerThousand: rate };
  }
  if (provider === 'google') {
    const normalized = String(model || '');
    const ratePerMillion = /Chirp3-HD/i.test(normalized) ? 30
      : /Neural2/i.test(normalized) ? 16
        : /Studio/i.test(normalized) ? 160
          : /Standard|Wavenet/i.test(normalized) ? 4 : null;
    return ratePerMillion === null
      ? null
      : { amount: characterCount * ratePerMillion / 1_000_000, currency: 'USD', basis: 'characters', ratePerMillion };
  }
  return null;
}

export function normalizeProviderWords(words, offsetSeconds = 0) {
  return words.map(word => ({
    text: word.text,
    start: Math.max(0, word.start + offsetSeconds),
    end: Math.max(0, word.end + offsetSeconds),
  }));
}
