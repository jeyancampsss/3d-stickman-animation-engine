import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import workspace from '../workspace.cjs';
import { parseScriptText } from '../voiceover.mjs';
import { PROVIDER_INFO, ProviderError, getVoiceoverProvider } from '../voiceover-providers.mjs';
import {
  createProject, estimateProjectCost, exportRemotionAssets, generateAllScenes, generateScene,
  getProjectMediaPath, listProjects, loadProject, previewVoice, saveProject,
} from '../voiceover-service.mjs';

const { productionHome } = workspace;
const directory = path.dirname(fileURLToPath(import.meta.url));
const maxBodyBytes = 2 * 1024 * 1024;
const port = Number(process.env.VOICEOVER_STUDIO_PORT || 5312);
const localHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
let browserBundle;

function send(response, status, body, contentType = 'application/json; charset=utf-8') {
  response.writeHead(status, {
    'content-type': contentType,
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'self'; img-src 'self' data:; media-src 'self' blob: https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
  });
  response.end(contentType.startsWith('application/json') ? JSON.stringify(body) : body);
}

async function readJson(request) {
  if (!String(request.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
    throw Object.assign(new TypeError('Expected application/json'), { statusCode: 415 });
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > maxBodyBytes) throw Object.assign(new RangeError('Request body exceeds 2 MB'), { statusCode: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw Object.assign(new TypeError('Request body is not valid JSON'), { statusCode: 400 });
  }
}

function routeParts(url) {
  return url.pathname.split('/').filter(Boolean).map(part => decodeURIComponent(part));
}

function httpStatus(error) {
  if (Number.isInteger(error.statusCode)) return error.statusCode;
  if (error instanceof ProviderError) return error.status || 502;
  if (error instanceof TypeError || error instanceof RangeError || error instanceof URIError) return 400;
  return 500;
}

function responseError(response, error) {
  const status = httpStatus(error);
  const body = { error: status === 500 ? 'Voiceover request failed' : error.message };
  if (error instanceof ProviderError && error.retryAfter) body.retryAfter = error.retryAfter;
  if (status === 500) console.error(error.message);
  send(response, status, body);
}

async function getBundle() {
  if (browserBundle) return browserBundle;
  const result = await build({
    entryPoints: [path.join(directory, 'app.tsx')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2022'],
    jsx: 'automatic',
    write: false,
    logLevel: 'silent',
  });
  browserBundle = result.outputFiles[0].contents;
  return browserBundle;
}

function defaultModel(provider) {
  return provider === 'google' ? 'en-US-Neural2-F' : 'eleven_multilingual_v2';
}

function createSpeakerList(scenes, voiceId, model, language) {
  const byId = new Map([['narrator', { id: 'narrator', name: 'Narrator', voiceId, model, language }]]);
  for (const scene of scenes) {
    for (const block of scene.blocks) {
      if (!byId.has(block.speakerId)) {
        byId.set(block.speakerId, { id: block.speakerId, name: block.speakerName, voiceId, model, language });
      }
    }
  }
  return [...byId.values()];
}

async function route(request, response) {
  const host = String(request.headers.host || '');
  if (!localHosts.has(host)) return send(response, 403, { error: 'The voiceover studio is available only through localhost' });
  const origin = request.headers.origin;
  if (origin && ![`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(origin)) {
    return send(response, 403, { error: 'Cross-origin requests are not allowed' });
  }
  const url = new URL(request.url || '/', `http://127.0.0.1:${port}`);
  const parts = routeParts(url);
  const method = request.method || 'GET';

  if (method === 'GET' && url.pathname === '/') {
    const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stickman Voiceover Studio</title><link rel="stylesheet" href="/studio.css"></head><body><div id="root"></div><script src="/studio.js" defer></script></body></html>';
    return send(response, 200, html, 'text/html; charset=utf-8');
  }
  if (method === 'GET' && url.pathname === '/studio.css') {
    return send(response, 200, await readFile(path.join(directory, 'studio.css'), 'utf8'), 'text/css; charset=utf-8');
  }
  if (method === 'GET' && url.pathname === '/studio.js') {
    return send(response, 200, await getBundle(), 'text/javascript; charset=utf-8');
  }
  if (method === 'GET' && url.pathname === '/api/status') {
    return send(response, 200, {
      providers: PROVIDER_INFO,
      workspace: productionHome(),
      fps: 30,
      projectDirectory: path.join(productionHome(), 'voiceover-projects'),
    });
  }
  if (method === 'GET' && url.pathname === '/api/projects') return send(response, 200, await listProjects());
  if (method === 'GET' && parts[0] === 'api' && parts[1] === 'voices') {
    const providerId = url.searchParams.get('provider');
    const provider = getVoiceoverProvider(providerId);
    return send(response, 200, await provider.listVoices(url.searchParams.get('language') || undefined));
  }
  if (method === 'POST' && url.pathname === '/api/preview') {
    const body = await readJson(request);
    const audio = await previewVoice(body);
    response.writeHead(200, {
      'content-type': 'audio/mpeg',
      'content-length': audio.length,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; media-src 'self' blob:",
    });
    return response.end(audio);
  }
  if (method === 'POST' && url.pathname === '/api/projects') {
    const body = await readJson(request);
    const scenes = parseScriptText(body.scriptText);
    const project = await createProject({
      title: body.title,
      provider: body.provider,
      settings: body.settings,
      scenes,
    });
    project.speakers = createSpeakerList(scenes, body.settings.voiceId, body.settings.model, body.settings.language);
    await saveProject(project);
    return send(response, 201, { project, estimate: estimateProjectCost(project) });
  }
  if (parts[0] === 'media' && parts.length >= 3 && method === 'GET') {
    const relative = parts.slice(2).join('/');
    if (!/^audio\/[a-z0-9][a-z0-9/-]*\.mp3$/i.test(relative) && relative !== 'timing.json') {
      return send(response, 404, { error: 'Audio file not found' });
    }
    const media = getProjectMediaPath(parts[1], relative);
    const resolved = await realpath(media.file).catch(() => null);
    if (!resolved || !path.relative(media.root, resolved) || path.isAbsolute(path.relative(media.root, resolved)) ||
        path.relative(media.root, resolved).startsWith('..' + path.sep)) {
      return send(response, 404, { error: 'Audio file not found' });
    }
    const fileStat = await stat(resolved);
    if (!fileStat.isFile() || !/\.(mp3|json)$/i.test(resolved)) return send(response, 404, { error: 'Audio file not found' });
    response.writeHead(200, {
      'content-type': resolved.toLowerCase().endsWith('.mp3') ? 'audio/mpeg' : 'application/json; charset=utf-8',
      'content-length': fileStat.size,
      'cache-control': 'private, max-age=60',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; media-src 'self'",
    });
    return response.end(await readFile(resolved));
  }
  if (parts[0] === 'api' && parts[1] === 'projects' && parts[2]) {
    const projectId = parts[2];
    if (parts.length === 3 && method === 'GET') {
      const project = await loadProject(projectId);
      return send(response, 200, {
        project,
        estimate: estimateProjectCost(project),
        workspacePath: path.join(productionHome(), 'voiceover-projects', projectId),
      });
    }
    if (parts.length === 3 && method === 'PUT') {
      const project = await saveProject(await readJson(request));
      return send(response, 200, { project, estimate: estimateProjectCost(project) });
    }
    if (parts.length === 4 && parts[3] === 'generate' && method === 'POST') {
      const body = await readJson(request);
      const result = await generateScene(projectId, body.sceneId, {
        force: body.force === true,
        blockIds: Array.isArray(body.blockIds) ? body.blockIds : null,
      });
      return send(response, 200, result);
    }
    if (parts.length === 4 && parts[3] === 'generate-all' && method === 'POST') {
      await readJson(request);
      return send(response, 200, await generateAllScenes(projectId));
    }
    if (parts.length === 4 && parts[3] === 'remotion-export' && method === 'POST') {
      const body = await readJson(request);
      return send(response, 200, await exportRemotionAssets(projectId, body.destination, body.videoId));
    }
  }
  send(response, 404, { error: 'Route not found' });
}

const server = createServer((request, response) => {
  route(request, response).catch(error => responseError(response, error));
});
server.requestTimeout = 30_000;
server.headersTimeout = 35_000;
server.listen(port, '127.0.0.1', () => {
  console.log(`Stickman Voiceover Studio: http://127.0.0.1:${port}`);
  console.log(`External productions workspace: ${productionHome()}`);
});
