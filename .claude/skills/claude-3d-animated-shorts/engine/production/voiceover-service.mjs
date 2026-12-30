import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { outsideRepository, productionHome } from './workspace.cjs';
import { sectionCacheKey, validateProject, wordsFromAlignment } from './voiceover.mjs';
import { getVoiceoverProvider } from './voiceover-providers.mjs';

const projectIdPattern = /^[a-z0-9][a-z0-9-]{0,80}$/;
const GAP_SECONDS = 0.25;
const FPS = 30;
const pendingSections = new Map();
const pendingScenes = new Map();

function projectDirectory(id) {
  if (!projectIdPattern.test(id)) throw new TypeError('Invalid voiceover project ID');
  return outsideRepository(path.join(productionHome(), 'voiceover-projects', id));
}

function safeChild(root, relative) {
  const resolved = path.resolve(root, relative);
  const fromRoot = path.relative(root, resolved);
  if (path.isAbsolute(fromRoot) || fromRoot === '..' || fromRoot.startsWith('..' + path.sep)) {
    throw new TypeError('Invalid project media path');
  }
  return resolved;
}

async function atomicJson(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', flag: 'w' });
  await rename(temporary, file);
}

function run(program, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { windowsHide: true });
    const stdout = [];
    const stderr = [];
    let outputBytes = 0;
    let errorBytes = 0;
    const maxBytes = 8 * 1024 * 1024;
    child.stdout.on('data', chunk => {
      outputBytes += chunk.length;
      if (outputBytes > maxBytes) child.kill();
      else stdout.push(chunk);
    });
    child.stderr.on('data', chunk => {
      errorBytes += chunk.length;
      if (errorBytes <= maxBytes) stderr.push(chunk);
    });
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0) reject(new Error(`${program} failed${errorBytes ? `: ${Buffer.concat(stderr).toString('utf8').trim()}` : ''}`));
      else resolve({ stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8') });
    });
  });
}

export async function inspectAudio(file) {
  const result = await run('ffprobe', [
    '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name',
    '-show_entries', 'format=duration', '-of', 'json', file,
  ]);
  let probe;
  try {
    probe = JSON.parse(result.stdout);
  } catch {
    throw new Error('ffprobe returned invalid audio metadata');
  }
  const stream = probe.streams?.[0];
  const durationSeconds = Number(probe.format?.duration);
  if (!stream || !['mp3', 'mp2'].includes(stream.codec_name) || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new Error(`Expected a playable MP3 with a positive duration: ${file}`);
  }
  return { codec: stream.codec_name, durationSeconds };
}

async function writeBufferAtomic(file, buffer) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, buffer);
  await rename(temporary, file);
}

async function combineMp3(inputs, output, gaps) {
  if (!inputs.length) throw new TypeError('Cannot combine an empty audio sequence');
  await mkdir(path.dirname(output), { recursive: true });
  const args = ['-v', 'error', '-y'];
  for (const input of inputs) args.push('-i', input);
  const filters = [];
  const concatInputs = [];
  let filterIndex = 0;
  for (let index = 0; index < inputs.length; index++) {
    const label = `audio${index}`;
    filters.push(`[${index}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[${label}]`);
    concatInputs.push(`[${label}]`);
    if (index + 1 < inputs.length && gaps[index] > 0) {
      const silence = `silence${index}`;
      filters.push(`anullsrc=channel_layout=stereo:sample_rate=44100,atrim=duration=${gaps[index].toFixed(3)},asetpts=PTS-STARTPTS[${silence}]`);
      concatInputs.push(`[${silence}]`);
      filterIndex++;
    }
  }
  const segmentCount = inputs.length + filterIndex;
  filters.push(`${concatInputs.join('')}concat=n=${segmentCount}:v=0:a=1[out]`);
  args.push(
    '-filter_complex', filters.join(';'), '-map', '[out]',
    '-c:a', 'libmp3lame', '-b:a', '192k', '-write_xing', '0', output,
  );
  await run('ffmpeg', args);
  return inspectAudio(output);
}

export async function createProject({ title, provider, settings, scenes }) {
  if (typeof title !== 'string' || !title.trim()) throw new TypeError('Project title is required');
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'voiceover';
  const id = `${slug}-${randomUUID().slice(0, 8)}`;
  const root = projectDirectory(id);
  await mkdir(path.join(root, 'audio', 'sections'), { recursive: true });
  await mkdir(path.join(root, 'audio', 'scenes'), { recursive: true });
  await mkdir(path.join(root, 'cache'), { recursive: true });
  const project = {
    version: 1,
    id,
    title: title.trim(),
    provider,
    settings,
    speakers: [{ id: 'narrator', name: 'Narrator', voiceId: settings.voiceId }],
    scenes,
    generated: {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  validateProject(project);
  await atomicJson(path.join(root, 'project.json'), project);
  return project;
}

export async function listProjects() {
  const directory = outsideRepository(path.join(productionHome(), 'voiceover-projects'));
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const projects = [];
  for (const entry of entries.filter(item => item.isDirectory() && projectIdPattern.test(item.name))) {
    try {
      const project = JSON.parse(await readFile(path.join(directory, entry.name, 'project.json'), 'utf8'));
      if (project.id === entry.name && typeof project.title === 'string') {
        projects.push({ id: project.id, title: project.title, provider: project.provider, updatedAt: project.updatedAt });
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
    }
  }
  return projects.sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)));
}

export async function loadProject(id) {
  const root = projectDirectory(id);
  let project;
  try {
    project = JSON.parse(await readFile(path.join(root, 'project.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Voiceover project not found: ${id}`);
    throw error;
  }
  validateProject(project);
  return project;
}

export async function saveProject(project) {
  validateProject(project);
  const root = projectDirectory(project.id);
  const existing = await loadProject(project.id);
  const generated = {};
  for (const scene of project.scenes) {
    const previous = existing.generated?.[scene.id];
    if (!previous) continue;
    const rows = {};
    for (const block of scene.blocks) {
      const cached = previous[block.id];
      if (!cached) continue;
      const settings = settingsFor(project, block);
      const key = sectionCacheKey({ ...settings, text: block.text, format: 'mp3' });
      if (cached.cacheKey === key) rows[block.id] = cached;
    }
    if (scene.blocks.length && scene.blocks.every(block => rows[block.id]) && previous.scene) rows.scene = previous.scene;
    if (Object.keys(rows).length) generated[scene.id] = rows;
  }
  project.generated = generated;
  project.createdAt = existing.createdAt;
  project.updatedAt = new Date().toISOString();
  await atomicJson(path.join(root, 'project.json'), project);
  return project;
}

function settingsFor(project, block) {
  const speaker = project.speakers.find(item => item.id === block.speakerId);
  const namedSpeaker = speaker?.id === 'narrator' ? null : speaker;
  return {
    provider: project.provider,
    model: block.model || namedSpeaker?.model || project.settings.model || '',
    voiceId: block.voiceId || namedSpeaker?.voiceId || project.settings.voiceId,
    language: block.language || namedSpeaker?.language || project.settings.language || '',
    speed: block.speed ?? namedSpeaker?.speed ?? project.settings.speed ?? 1,
    style: block.style ?? namedSpeaker?.style ?? project.settings.style,
    emotion: block.emotion || namedSpeaker?.emotion || project.settings.emotion || '',
    pitch: block.pitch ?? namedSpeaker?.pitch ?? project.settings.pitch,
  };
}

async function synthesizeSection(root, block, settings, provider, hash) {
  const audioCache = safeChild(root, `cache/${hash}.mp3`);
  const metadataCache = safeChild(root, `cache/${hash}.json`);
  const generated = await provider.synthesize({ ...settings, text: block.text });
  if (!Buffer.isBuffer(generated.audio) || !generated.audio.length) throw new Error('Provider did not produce audio data');
  await writeBufferAtomic(audioCache, generated.audio);
  const sectionInfo = await inspectAudio(audioCache);
  let wordTimings = [];
  if (Array.isArray(generated.wordTimings) && generated.wordTimings.length) {
    wordTimings = generated.wordTimings.map(word => ({
      text: word.text,
      start: word.start,
      ...(Number.isFinite(word.end) ? { end: word.end } : {}),
    }));
  } else if (generated.alignment) {
    wordTimings = wordsFromAlignment(block.text, generated.alignment, generated.alignmentTextOffset || 0);
  }
  wordTimings = wordTimings.map((word, index) => {
    const next = wordTimings[index + 1];
    const end = Number.isFinite(word.end) && word.end > word.start
      ? word.end
      : Number.isFinite(next?.start) ? next.start : sectionInfo.durationSeconds;
    return { ...word, end: Math.max(word.start, Math.min(end, sectionInfo.durationSeconds)) };
  });
  const metadata = {
    cacheKey: hash,
    provider: settings.provider,
    model: settings.model,
    voiceId: settings.voiceId,
    language: settings.language,
    text: block.text,
    durationSeconds: sectionInfo.durationSeconds,
    alignmentKind: generated.alignmentKind || (wordTimings.length ? 'word-start' : 'scene-only'),
    wordTimings,
    generatedAt: new Date().toISOString(),
  };
  await atomicJson(metadataCache, metadata);
  return { hash, audioCache, metadata, ...sectionInfo, cacheHit: false };
}

async function cachedSection(root, block, settings, provider, force) {
  const hash = sectionCacheKey({ ...settings, text: block.text, format: 'mp3' });
  const audioCache = safeChild(root, `cache/${hash}.mp3`);
  const metadataCache = safeChild(root, `cache/${hash}.json`);
  if (pendingSections.has(hash)) return pendingSections.get(hash);
  if (!force) {
    try {
      const metadata = JSON.parse(await readFile(metadataCache, 'utf8'));
      if (metadata.cacheKey === hash) {
        const info = await inspectAudio(audioCache);
        return { hash, audioCache, metadata, ...info, cacheHit: true };
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && !/ffprobe|MP3/u.test(error.message)) throw error;
    }
  }
  const pending = synthesizeSection(root, block, settings, provider, hash);
  pendingSections.set(hash, pending);
  try {
    return await pending;
  } finally {
    pendingSections.delete(hash);
  }
}

async function generationForScene(root, project, scene, { force = false, blockIds = null, providerFactory = getVoiceoverProvider } = {}) {
  const provider = providerFactory(project.provider);
  const generatedRows = project.generated[scene.id] || {};
  const results = [];
  for (const block of scene.blocks) {
    const settings = settingsFor(project, block);
    const forceThisBlock = force && (!blockIds || blockIds.includes(block.id));
    const row = await cachedSection(root, block, settings, provider, forceThisBlock);
    const sectionPath = `audio/sections/${scene.id}-${block.id}-${row.hash}.mp3`;
    const outputPath = safeChild(root, sectionPath);
    await mkdir(path.dirname(outputPath), { recursive: true });
    if (path.resolve(row.audioCache) !== path.resolve(outputPath)) {
      await writeBufferAtomic(outputPath, await readFile(row.audioCache));
    }
    generatedRows[block.id] = {
      cacheKey: row.hash,
      audioPath: sectionPath,
      durationSeconds: row.durationSeconds,
      alignmentKind: row.metadata.alignmentKind,
      wordTimings: row.metadata.wordTimings,
      generatedAt: row.metadata.generatedAt,
    };
    results.push({ blockId: block.id, durationSeconds: row.durationSeconds, cacheHit: row.cacheHit });
  }
  project.generated[scene.id] = generatedRows;
  const paths = [];
  const gaps = [];
  const timingSections = [];
  let cursor = 0;
  for (const block of scene.blocks) {
    const generated = generatedRows[block.id];
    if (!generated) throw new Error(`Generate the missing dialogue section before exporting scene ${scene.id}`);
    const currentPath = safeChild(root, generated.audioPath);
    const info = await inspectAudio(currentPath);
    paths.push(currentPath);
    if (paths.length > 1) gaps.push(GAP_SECONDS);
    const start = cursor;
    const end = start + info.durationSeconds;
    timingSections.push({
      id: block.id, speakerId: block.speakerId, text: block.text,
      startSeconds: start, endSeconds: end,
      startFrame: Math.round(start * FPS), endFrame: Math.round(end * FPS),
      alignmentKind: generated.alignmentKind,
      words: (generated.wordTimings || []).map(word => ({
        text: word.text,
        startSeconds: start + word.start,
        endSeconds: start + (Number.isFinite(word.end) ? word.end : word.start),
      })),
    });
    cursor = end + (paths.length < scene.blocks.length ? GAP_SECONDS : 0);
  }
  const sceneAudioPath = `audio/scenes/${scene.id}.mp3`;
  const sceneAudio = safeChild(root, sceneAudioPath);
  const sceneInfo = await combineMp3(paths, sceneAudio, gaps);
  const wordRows = timingSections.flatMap(section => section.words);
  const sceneTiming = {
    id: scene.id,
    title: scene.title,
    audioPath: sceneAudioPath,
    durationSeconds: sceneInfo.durationSeconds,
    sections: timingSections,
    wordTimingsAvailable: timingSections.every(section => section.alignmentKind !== 'scene-only'),
    words: wordRows,
  };
  project.generated[scene.id].scene = sceneTiming;
  project.updatedAt = new Date().toISOString();
  await atomicJson(path.join(root, 'project.json'), project);
  return { scene: sceneTiming, sections: results };
}

export async function generateScene(id, sceneId, options = {}) {
  const jobKey = `${id}:${sceneId}`;
  if (pendingScenes.has(jobKey)) return pendingScenes.get(jobKey);
  const pending = (async () => {
    const project = await loadProject(id);
    const scene = project.scenes.find(item => item.id === sceneId);
    if (!scene) throw new Error(`Scene not found: ${sceneId}`);
    const root = projectDirectory(id);
    return generationForScene(root, project, scene, options);
  })();
  pendingScenes.set(jobKey, pending);
  try {
    return await pending;
  } finally {
    pendingScenes.delete(jobKey);
  }
}

export async function generateAllScenes(id, options = {}) {
  const project = await loadProject(id);
  const root = projectDirectory(id);
  const generated = [];
  for (const scene of project.scenes) generated.push(await generationForScene(root, project, scene, options));
  const scenePaths = generated.map(item => safeChild(root, item.scene.audioPath));
  const sceneGaps = generated.slice(0, -1).map(() => 0);
  const narrationPath = safeChild(root, 'audio/narration.mp3');
  const narrationInfo = await combineMp3(scenePaths, narrationPath, sceneGaps);
  let sceneCursor = 0;
  const scenes = generated.map(({ scene }) => {
    const startSeconds = sceneCursor;
    const endSeconds = startSeconds + scene.durationSeconds;
    sceneCursor = endSeconds;
    return {
      ...scene,
      startSeconds,
      endSeconds,
      startFrame: Math.round(startSeconds * FPS),
      endFrame: Math.round(endSeconds * FPS),
      sections: scene.sections.map(section => ({
        ...section,
        startSeconds: section.startSeconds + startSeconds,
        endSeconds: section.endSeconds + startSeconds,
        startFrame: Math.round((section.startSeconds + startSeconds) * FPS),
        endFrame: Math.round((section.endSeconds + startSeconds) * FPS),
        words: section.words.map(word => ({
          ...word,
          startSeconds: word.startSeconds + startSeconds,
          endSeconds: word.endSeconds + startSeconds,
        })),
      })),
      words: scene.words.map(word => ({
        ...word,
        startSeconds: word.startSeconds + startSeconds,
        endSeconds: word.endSeconds + startSeconds,
      })),
    };
  });
  const timeline = {
    version: 1,
    provider: project.provider,
    fps: FPS,
    durationSeconds: narrationInfo.durationSeconds,
    totalFrames: Math.round(narrationInfo.durationSeconds * FPS),
    audioPath: 'audio/narration.mp3',
    scenes,
    wordTimingsAvailable: scenes.every(scene => scene.wordTimingsAvailable),
    generatedAt: new Date().toISOString(),
  };
  await atomicJson(path.join(root, 'timing.json'), timeline);
  return { timeline, project };
}

export function getProjectMediaPath(id, relativePath) {
  const root = projectDirectory(id);
  const file = safeChild(root, relativePath);
  return { root, file };
}

export function patchRemotionAudioSource(source, audioRelativePath) {
  const start = source.indexOf('export const AUDIO');
  if (start < 0) throw new Error('Remotion set.tsx does not export AUDIO');
  const assignment = source.indexOf('=', start);
  const end = source.indexOf(';', assignment);
  if (assignment < 0 || end < 0) throw new Error('Remotion AUDIO declaration is not terminated');
  const declaration = source.slice(start, end + 1);
  const voice = declaration.match(/\bvoice\s*:\s*(null|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/u);
  if (!voice) throw new Error('Remotion AUDIO declaration has no supported voice property');
  const updatedDeclaration = declaration.replace(voice[0], voice[0].replace(voice[1], JSON.stringify(audioRelativePath)));
  return source.slice(0, start) + updatedDeclaration + source.slice(end + 1);
}

async function writeTextAtomic(file, text) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, text, 'utf8');
  await rename(temporary, file);
}

async function backupOnce(file, contents) {
  const backup = `${file}.voiceover-backup`;
  try {
    await stat(backup);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await writeFile(backup, contents, { encoding: 'utf8', flag: 'wx' });
  }
  return backup;
}

export async function previewVoice({ provider: providerId, text, settings }) {
  if (typeof text !== 'string' || !text.trim() || text.length > 500) throw new TypeError('Preview text must contain 1–500 characters');
  const provider = getVoiceoverProvider(providerId);
  const generated = await provider.synthesize({ ...settings, provider: providerId, text: text.trim() });
  if (!generated.audio?.length) throw new Error('Provider returned empty preview audio');
  return generated.audio;
}

export function estimateProjectCost(project) {
  const provider = getVoiceoverProvider(project.provider);
  const blocks = project.scenes.flatMap(scene => scene.blocks.map(block => ({ scene, block })));
  const characters = blocks.reduce((total, { block }) => total + Array.from(block.text).length, 0);
  const remaining = blocks.filter(({ scene, block }) => {
    const settings = settingsFor(project, block);
    const expectedKey = sectionCacheKey({ ...settings, text: block.text, format: 'mp3' });
    return project.generated?.[scene.id]?.[block.id]?.cacheKey !== expectedKey;
  });
  const billableCharacters = remaining.reduce((total, { block }) => total + Array.from(block.text).length, 0);
  const estimates = remaining.map(({ block }) => {
    const settings = settingsFor(project, block);
    return provider.estimateCost(settings.model, Array.from(block.text).length);
  });
  if (estimates.some(estimate => !estimate)) return { amount: null, currency: 'USD', characters, billableCharacters, isEstimate: true };
  return {
    amount: estimates.reduce((total, estimate) => total + estimate.amount, 0),
    currency: 'USD',
    characters,
    billableCharacters,
    isEstimate: true,
  };
}

export async function exportRemotionAssets(id, destination, videoId) {
  if (!/^[a-z0-9][a-z0-9_-]{0,39}$/i.test(videoId)) throw new TypeError('Invalid Remotion video ID');
  if (typeof destination !== 'string' || !path.isAbsolute(destination)) {
    throw new TypeError('Remotion destination must be an absolute path');
  }
  const project = await loadProject(id);
  const root = projectDirectory(id);
  const narrationPath = safeChild(root, 'audio/narration.mp3');
  await inspectAudio(narrationPath);
  const dest = outsideRepository(destination);
  const publicDir = path.join(dest, 'public');
  const appDir = path.join(dest, 'src', 'videos', videoId);
  const remotionPackage = path.join(dest, 'package.json');
  const packageStat = await stat(remotionPackage).catch(() => null);
  if (!packageStat?.isFile()) throw new Error('Destination must be an extracted Remotion project containing package.json');
  const setFile = path.join(appDir, 'set.tsx');
  const timelineFile = path.join(appDir, 'timeline.ts');
  const setSource = await readFile(setFile, 'utf8').catch(error => {
    if (error.code === 'ENOENT') throw new Error(`Remotion video folder is missing set.tsx: ${videoId}`);
    throw error;
  });
  const previousTimeline = await readFile(timelineFile, 'utf8').catch(error => {
    if (error.code === 'ENOENT') throw new Error(`Remotion video folder is missing timeline.ts: ${videoId}`);
    throw error;
  });
  const audioRelative = `voiceover/${id}.mp3`;
  const updatedSetSource = patchRemotionAudioSource(setSource, audioRelative);
  const targetAudio = path.join(publicDir, audioRelative);
  await mkdir(path.dirname(targetAudio), { recursive: true });
  await writeBufferAtomic(targetAudio, await readFile(narrationPath));
  const timeline = JSON.parse(await readFile(path.join(root, 'timing.json'), 'utf8'));
  const flatWords = timeline.scenes.flatMap(scene => scene.words);
  const captionRanges = [];
  let captionStart = 0;
  for (let index = 0; index < flatWords.length; index++) {
    const previous = flatWords[index - 1];
    const current = flatWords[index];
    const gap = previous ? current.startSeconds - previous.endSeconds : 0;
    const punctuated = previous && /[,.?!;:]$/u.test(previous.text);
    if (index > captionStart && (index - captionStart >= 3 || gap > 0.25 || punctuated)) {
      captionRanges.push([captionStart, index - 1]);
      captionStart = index;
    }
  }
  if (flatWords.length) captionRanges.push([captionStart, flatWords.length - 1]);
  const timelineModule = {
    FPS,
    OLD_TOTAL: timeline.totalFrames,
    WORDS: flatWords.map(word => [word.text, word.startSeconds, word.endSeconds]),
    CAPS: captionRanges,
    SHOT_START: Object.fromEntries(timeline.scenes.map(scene => [scene.id, scene.startFrame])),
    SHOT_REAL: Object.fromEntries(timeline.scenes.map(scene => [scene.id, scene.startSeconds])),
    WORDS_REAL: timeline.scenes.flatMap(scene => scene.words).map(word => [word.text, word.startSeconds, word.endSeconds]),
    END_REAL: timeline.durationSeconds,
    VOICE_END: timeline.durationSeconds,
    WARP: [[0, 0], [timeline.durationSeconds, timeline.durationSeconds]],
  };
  const source = `// Generated from external voiceover project ${id}; keep scene IDs aligned with authored stage.ts cases.\n` +
    `export const FPS = ${FPS};\nexport const OLD_TOTAL = ${timelineModule.OLD_TOTAL};\n` +
    `export const WORDS: [string, number, number][] = ${JSON.stringify(timelineModule.WORDS)};\n` +
    `export const CAPS: [number, number][] = ${JSON.stringify(timelineModule.CAPS)};\n` +
    `export const SHOT_START: Record<string, number> = ${JSON.stringify(timelineModule.SHOT_START)};\n` +
    `export const SHOT_REAL: Record<string, number> = ${JSON.stringify(timelineModule.SHOT_REAL)};\n` +
    `export const WORDS_REAL: [string, number, number][] = WORDS;\n` +
    `export const END_REAL = ${timelineModule.END_REAL};\nexport const VOICE_END = ${timelineModule.VOICE_END};\n` +
    `export const WARP: [number, number][] = ${JSON.stringify(timelineModule.WARP)};\nexport const warp = (t: number) => t;\n`;
  const outputTimeline = path.join(appDir, 'voiceover-timeline.ts');
  await writeTextAtomic(outputTimeline, source);
  const setBackup = await backupOnce(setFile, setSource);
  await writeTextAtomic(setFile, updatedSetSource);
  const timelineApplied = /^\/\/ TEMPLATE timeline \(placeholder words\)/mu.test(previousTimeline);
  let timelineBackup = null;
  if (timelineApplied) {
    timelineBackup = await backupOnce(timelineFile, previousTimeline);
    await writeTextAtomic(timelineFile, source);
  }
  return {
    audioPath: targetAudio,
    staticFilePath: audioRelative,
    timelinePath: outputTimeline,
    timelineApplied,
    timelineBackup,
    setFile,
    setBackup,
    durationSeconds: timeline.durationSeconds,
    totalFrames: timeline.totalFrames,
  };
}
