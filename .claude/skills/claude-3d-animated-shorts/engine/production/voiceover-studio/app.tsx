import {useEffect, useMemo, useState} from 'react';
import {createRoot} from 'react-dom/client';

type ProviderId = 'elevenlabs' | 'google';
type Voice = {id: string; name: string; gender: string; language: string; previewUrl: string | null; sampleRequiresSynthesis?: boolean};
type Block = {id: string; speakerId: string; speakerName?: string; text: string; emotion?: string; speed?: number; voiceId?: string};
type Scene = {id: string; title: string; blocks: Block[]};
type Speaker = {id: string; name: string; voiceId: string; model?: string; language?: string};
type Project = {
  id: string;
  title: string;
  provider: ProviderId;
  settings: {voiceId: string; model: string; language: string; speed: number; style?: number; emotion?: string};
  speakers: Speaker[];
  scenes: Scene[];
  generated: Record<string, {scene?: {audioPath: string; durationSeconds: number; alignmentKind?: string; sections: Array<{id: string; alignmentKind: string}>}}>;
};
type Status = {providers: Record<ProviderId, {keyConfigured: boolean; keyName: string}>; projectDirectory: string; fps: number};
type Estimate = {amount: number | null; currency: string; characters: number; billableCharacters: number; isEstimate: boolean};

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const body = await response.json() as {error?: string; retryAfter?: string};
      if (body.error) message = body.error;
      if (body.retryAfter) message += `; retry after ${body.retryAfter}`;
    } catch {}
    throw new Error(message);
  }
  return response.json() as Promise<T>;
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: {'content-type': 'application/json'},
  body: JSON.stringify(body),
});
const idFor = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
const providerModel = (provider: ProviderId) => provider === 'google' ? 'en-US-Neural2-F' : 'eleven_multilingual_v2';
const projectAudioUrl = (id: string, relative: string) =>
  `/media/${encodeURIComponent(id)}/${relative.split('/').map(encodeURIComponent).join('/')}`;

function Studio() {
  const [status, setStatus] = useState<Status | null>(null);
  const [projects, setProjects] = useState<Array<{id: string; title: string; provider: ProviderId}>>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [provider, setProvider] = useState<ProviderId>('elevenlabs');
  const [language, setLanguage] = useState('en');
  const [voiceId, setVoiceId] = useState('');
  const [model, setModel] = useState('eleven_multilingual_v2');
  const [speed, setSpeed] = useState(1);
  const [scriptTitle, setScriptTitle] = useState('');
  const [scriptText, setScriptText] = useState('');
  const [newSpeaker, setNewSpeaker] = useState('');
  const [loadingVoices, setLoadingVoices] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewAudio, setPreviewAudio] = useState('');
  const [remotionPath, setRemotionPath] = useState('');
  const [remotionVideoId, setRemotionVideoId] = useState('');

  const emotionSupported = project?.provider === 'elevenlabs' && /eleven_v[34]/u.test(project.settings.model);
  const speedLimits = project?.provider === 'elevenlabs' ? [0.7, 1.2] : [0.25, 2];

  useEffect(() => {
    request<Status>('/api/status').then(setStatus).catch(error => setError(error.message));
    request<Array<{id: string; title: string; provider: ProviderId}>>('/api/projects').then(setProjects).catch(error => setError(error.message));
    const savedId = localStorage.getItem('stickmanVoiceoverProject');
    if (savedId) void openProject(savedId);
  }, []);

  useEffect(() => {
    if (!status || !status.providers[provider].keyConfigured) {
      setVoices([]);
      return;
    }
    let cancelled = false;
    setLoadingVoices(true);
    request<Voice[]>(`/api/voices?provider=${provider}&language=${encodeURIComponent(language)}`)
      .then(items => {
        if (cancelled) return;
        setVoices(items);
        const current = project?.provider === provider
          ? project.settings.voiceId
          : voiceId;
        const nextId = items.some(item => item.id === current) ? current : items[0]?.id || '';
        setVoiceId(nextId);
        if (project?.provider === provider && nextId !== project.settings.voiceId) {
          updateProject(currentProject => ({
            ...currentProject,
            settings: {...currentProject.settings, voiceId: nextId, model: provider === 'google' ? nextId : currentProject.settings.model},
            speakers: currentProject.speakers.map(speaker => speaker.id === 'narrator' ? {
              ...speaker, voiceId: nextId, model: provider === 'google' ? nextId : currentProject.settings.model,
            } : speaker),
          }));
        }
        if (!project) {
          setModel(provider === 'google' ? (items[0]?.id || providerModel(provider)) : model);
        }
      })
      .catch(error => {
        if (!cancelled) setError(error.message);
      })
      .finally(() => {
        if (!cancelled) setLoadingVoices(false);
      });
    return () => { cancelled = true; };
  }, [status, provider, language]);

  const costLabel = useMemo(() => {
    if (!estimate) return 'Cost estimate will appear after the project is saved.';
    if (estimate.amount === null) return `${estimate.billableCharacters.toLocaleString()} uncached characters · this voice has no published estimate`;
    return `Approx. $${estimate.amount.toFixed(4)} USD for ${estimate.billableCharacters.toLocaleString()} uncached characters · estimate only`;
  }, [estimate]);

  async function openProject(id: string) {
    try {
      setBusy(true);
      const data = await request<{project: Project; estimate: Estimate; workspacePath: string}>(`/api/projects/${encodeURIComponent(id)}`);
      setProject(data.project);
      setEstimate(data.estimate);
      setProvider(data.project.provider);
      setVoiceId(data.project.settings.voiceId);
      setModel(data.project.settings.model);
      setSpeed(data.project.settings.speed);
      setLanguage(data.project.settings.language || (data.project.provider === 'google' ? 'en-US' : 'en'));
      localStorage.setItem('stickmanVoiceoverProject', id);
      setError('');
      setMessage(`Opened ${data.project.title}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function createNewProject() {
    if (!status?.providers[provider]?.keyConfigured) {
      setError(`Configure ${status?.providers[provider]?.keyName || 'the provider API key'} before loading voices.`);
      return;
    }
    if (!voiceId) {
      setError('Choose a narrator voice before creating the project.');
      return;
    }
    try {
      setBusy(true);
      setError('');
      const data = await request<{project: Project; estimate: Estimate}>('/api/projects', json({
        title: scriptTitle,
        provider,
        settings: {voiceId, model: provider === 'google' ? voiceId : model, language, speed},
        scriptText,
      }));
      setProject(data.project);
      setEstimate(data.estimate);
      setProjects(await request<Array<{id: string; title: string; provider: ProviderId}>>('/api/projects'));
      localStorage.setItem('stickmanVoiceoverProject', data.project.id);
      setMessage(`Created ${data.project.title}. Generate audio when you are ready.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function saveCurrent(next = project) {
    if (!next) return null;
    const data = await request<{project: Project; estimate: Estimate}>(`/api/projects/${encodeURIComponent(next.id)}`, {
      method: 'PUT',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(next),
    });
    setProject(data.project);
    setEstimate(data.estimate);
    return data.project;
  }

  async function runScene(sceneId: string, force = false, blockIds?: string[]) {
    if (!project) return;
    try {
      setBusy(true);
      setError('');
      await saveCurrent();
      const result = await request<{scene: {audioPath: string; durationSeconds: number; alignmentKind: string}; sections: Array<{blockId: string; cacheHit: boolean}>}>(
        `/api/projects/${encodeURIComponent(project.id)}/generate`,
        json({sceneId, force, blockIds}),
      );
      const updated = await request<{project: Project; estimate: Estimate}>(`/api/projects/${encodeURIComponent(project.id)}`);
      setProject(updated.project);
      setEstimate(updated.estimate);
      const reused = result.sections.filter(section => section.cacheHit).length;
      setMessage(`Scene rendered: ${result.scene.durationSeconds.toFixed(2)}s · ${reused} cached section(s) reused.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function runAllScenes() {
    if (!project) return;
    try {
      setBusy(true);
      setError('');
      await saveCurrent();
      const result = await request<{timeline: {durationSeconds: number; totalFrames: number; wordTimingsAvailable: boolean}}>(
        `/api/projects/${encodeURIComponent(project.id)}/generate-all`, json({}),
      );
      const updated = await request<{project: Project; estimate: Estimate}>(`/api/projects/${encodeURIComponent(project.id)}`);
      setProject(updated.project);
      setEstimate(updated.estimate);
      setMessage(`Narration ready: ${result.timeline.durationSeconds.toFixed(2)}s · ${result.timeline.totalFrames} frames at 30 fps.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function previewVoice(overrides?: {provider: ProviderId; voiceId: string; model: string; language: string; speed: number}) {
    const selection = overrides || {provider, voiceId, model, language, speed};
    try {
      setBusy(true);
      setError('');
      const response = await fetch('/api/preview', {
        ...json({provider: selection.provider, text: 'Hello! This is a preview of the selected voice.', settings: {
          voiceId: selection.voiceId, model: selection.provider === 'google' ? selection.voiceId : selection.model,
          language: selection.language, speed: selection.speed,
        }}),
      });
      if (!response.ok) throw new Error((await response.json()).error || `Preview failed (${response.status})`);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const next = URL.createObjectURL(await response.blob());
      setPreviewUrl(next);
      setPreviewAudio(next);
      setMessage('Voice preview generated. Provider may charge for this request.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  async function exportRemotion() {
    if (!project || !remotionPath || !remotionVideoId) return;
    try {
      setBusy(true);
      setError('');
      await saveCurrent();
      await request(`/api/projects/${encodeURIComponent(project.id)}/generate-all`, json({}));
      const result = await request<{audioPath: string; timelinePath: string; durationSeconds: number; timelineApplied: boolean; timelineBackup: string | null}>(
        `/api/projects/${encodeURIComponent(project.id)}/remotion-export`,
        json({destination: remotionPath, videoId: remotionVideoId}),
      );
      setMessage(result.timelineApplied
        ? `Remotion MP3 and timeline wired (${result.durationSeconds.toFixed(2)}s). Original timeline backed up at ${result.timelineBackup}. Match scene IDs to authored stage.ts cases.`
        : `Remotion MP3 wired. Existing customized timeline was preserved; use ${result.timelinePath} to merge timings. Audio is ${result.durationSeconds.toFixed(2)}s.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  function updateProject(change: (current: Project) => Project) {
    setProject(current => current ? change(current) : current);
  }

  function editBlock(sceneId: string, blockId: string, change: Partial<Block>) {
    updateProject(current => ({
      ...current,
      scenes: current.scenes.map(scene => scene.id !== sceneId ? scene : {
        ...scene, blocks: scene.blocks.map(block => block.id === blockId ? {...block, ...change} : block),
      }),
    }));
  }

  function addSpeaker() {
    if (!project || !newSpeaker.trim()) return;
    const id = newSpeaker.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || idFor('speaker');
    if (project.speakers.some(speaker => speaker.id === id)) {
      setError('A speaker with that name already exists.');
      return;
    }
    updateProject(current => ({...current, speakers: [...current.speakers, {
      id, name: newSpeaker.trim(), voiceId: current.settings.voiceId, model: current.settings.model, language: current.settings.language,
    }]}));
    setNewSpeaker('');
  }

  function importText(file?: File) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.txt')) {
      setError('Import a plain .txt file.');
      return;
    }
    void file.text().then(text => {
      setScriptText(text);
      if (!scriptTitle) setScriptTitle(file.name.replace(/\.txt$/iu, ''));
      setError('');
      setMessage('Text imported. Review it and create the project when ready.');
    }).catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
  }

  function addScene() {
    if (!project) return;
    const scene: Scene = {id: idFor('scene'), title: `Scene ${project.scenes.length + 1}`, blocks: [{id: idFor('line'), speakerId: 'narrator', text: ''}]};
    updateProject(current => ({...current, scenes: [...current.scenes, scene]}));
  }

  function addBlock(sceneId: string) {
    updateProject(current => ({
      ...current,
      scenes: current.scenes.map(scene => scene.id !== sceneId ? scene : {
        ...scene, blocks: [...scene.blocks, {id: idFor('line'), speakerId: 'narrator', text: ''}],
      }),
    }));
  }

  async function addVoicePreview(voice: Voice) {
    if (voice.previewUrl) {
      setPreviewAudio(voice.previewUrl);
      return;
    }
    try {
      setBusy(true);
      const response = await fetch('/api/preview', {...json({provider, text: `This is a sample of ${voice.name}.`, settings: {
        voiceId: voice.id, model: provider === 'google' ? voice.id : model, language, speed,
      }})});
      if (!response.ok) throw new Error((await response.json()).error || `Preview failed (${response.status})`);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const next = URL.createObjectURL(await response.blob());
      setPreviewUrl(next);
      setPreviewAudio(next);
      setMessage(`Sample generated for ${voice.name}; this provider may charge for the request.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  return <main className="shell">
    <header className="topbar">
      <div><p className="eyebrow">STICKMAN ANIMATION ENGINE</p><h1>Voiceover Studio</h1></div>
      <p className="localBadge">Local only · explicit generation</p>
    </header>
    {error && <div className="notice error" role="alert">{error}<button onClick={() => setError('')}>Dismiss</button></div>}
    {message && <div className="notice" role="status">{message}<button onClick={() => setMessage('')}>Dismiss</button></div>}
    <div className="workspace">
      <aside className="sidebar">
        <h2>Projects</h2>
        <p className="muted">Saved outside the Git checkout.</p>
        <select aria-label="Open saved project" value={project?.id || ''} onChange={event => event.target.value && void openProject(event.target.value)}>
          <option value="">Select a saved project</option>
          {projects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
        <p className="path">{status?.projectDirectory || 'Loading workspace…'}</p>
        {status && <div className="providerStatus">
          <strong>Credentials</strong>
          {(['elevenlabs', 'google'] as ProviderId[]).map(id => <div key={id} className="statusRow">
            <span>{id === 'google' ? 'Google Cloud' : 'ElevenLabs'}</span>
            <span className={status.providers[id].keyConfigured ? 'configured' : 'missing'}>{status.providers[id].keyConfigured ? 'Configured' : 'Missing key'}</span>
          </div>)}
          <small>Keys remain in the local server process and are never sent to the browser.</small>
        </div>}
      </aside>
      <section className="mainPanel">
        {!project ? <section className="card">
          <h2>Start a narration project</h2>
          <p>Paste a script or import TXT. Blank paragraphs become scenes; use <code>## Scene title</code> headings to group paragraphs. A line like <code>Mia: Hello.</code> assigns a speaker.</p>
          <label>Project name<input value={scriptTitle} onChange={event => setScriptTitle(event.target.value)} placeholder="My short story" /></label>
          <div className="formGrid">
            <label>Provider<select value={provider} onChange={event => {
              const next = event.target.value as ProviderId;
              setProvider(next);
              setLanguage(next === 'google' ? 'en-US' : 'en');
              setVoiceId('');
              setModel(providerModel(next));
            }}><option value="elevenlabs">ElevenLabs</option><option value="google">Google Cloud TTS</option></select></label>
            <label>Language<select value={language} onChange={event => setLanguage(event.target.value)}>
              {provider === 'elevenlabs' ? <><option value="en">English</option><option value="fil">Filipino / Tagalog</option></> : <><option value="en-US">English (US)</option><option value="fil-PH">Filipino (if a voice is returned)</option></>}
            </select></label>
            {provider === 'elevenlabs' && <label>Model<select value={model} onChange={event => setModel(event.target.value)}>
              <option value="eleven_multilingual_v2">Multilingual v2 (Filipino, long-form)</option>
              <option value="eleven_v4">Eleven v4 (expressive)</option>
              <option value="eleven_v4_turbo">Eleven v4 Turbo</option>
              <option value="eleven_v3">Eleven v3 (expressive)</option>
            </select></label>}
            <label>Narrator voice<select value={voiceId} onChange={event => setVoiceId(event.target.value)} disabled={loadingVoices || !voices.length}>
              <option value="">{loadingVoices ? 'Loading voices…' : 'Choose a voice'}</option>
              {voices.map(voice => <option key={voice.id} value={voice.id}>{voice.name} · {voice.gender}</option>)}
            </select></label>
          </div>
          <div className="voiceTools">
            <label>Speaking speed <strong>{speed.toFixed(2)}×</strong><input type="range" min={provider === 'elevenlabs' ? 0.7 : 0.25} max={provider === 'elevenlabs' ? 1.2 : 2} step="0.05" value={speed} onChange={event => setSpeed(Number(event.target.value))} /></label>
            <button className="secondary" disabled={!voiceId || busy} onClick={() => void previewVoice()}>Preview selected voice</button>
            {previewAudio && <audio controls src={previewAudio} />}
          </div>
          <label className="fileButton">Import TXT<input type="file" accept=".txt,text/plain" onChange={event => importText(event.target.files?.[0])} /></label>
          <label>Story script<textarea className="scriptInput" value={scriptText} onChange={event => setScriptText(event.target.value)} placeholder="Paste your story here. Do not include an API key." /></label>
          <p className="muted">Text is kept in the external productions workspace. Creating a project does not send text to a TTS provider.</p>
          <button className="primary" disabled={busy || !scriptText.trim() || !voiceId} onClick={() => void createNewProject()}>Organize script into scenes</button>
        </section> : <>
          <section className="projectHeading card">
            <div><p className="eyebrow">{project.provider === 'google' ? 'GOOGLE CLOUD TTS' : 'ELEVENLABS'} · {project.id}</p><h2>{project.title}</h2><p className="muted">{costLabel}</p></div>
            <div className="actions"><button className="secondary" disabled={busy} onClick={() => void saveCurrent().then(() => setMessage('Project saved outside the checkout.')).catch(reason => setError(reason.message))}>Save edits</button><button className="primary" disabled={busy} onClick={() => void runAllScenes()}>Generate complete narration</button></div>
          </section>
          <section className="card settings">
            <h3>Narrator and delivery</h3>
            <div className="formGrid">
              <label>Provider<select value={project.provider} onChange={event => {
                const next = event.target.value as ProviderId;
                setProvider(next);
                updateProject(current => ({...current, provider: next, settings: {
                  ...current.settings, voiceId: '', model: providerModel(next), language: next === 'google' ? 'en-US' : 'en',
                }, speakers: current.speakers.map(speaker => ({...speaker, voiceId: '', model: providerModel(next), language: next === 'google' ? 'en-US' : 'en'}))}));
              }}><option value="elevenlabs">ElevenLabs</option><option value="google">Google Cloud TTS</option></select></label>
              <label>Voice<select value={project.settings.voiceId} onChange={event => {
                const id = event.target.value;
                setVoiceId(id);
                updateProject(current => ({...current, settings: {...current.settings, voiceId: id, model: current.provider === 'google' ? id : current.settings.model},
                  speakers: current.speakers.map(speaker => speaker.id === 'narrator' ? {...speaker, voiceId: id} : speaker)}));
              }}>{voices.map(voice => <option key={voice.id} value={voice.id}>{voice.name} · {voice.gender}</option>)}</select></label>
              {project.provider === 'elevenlabs' && <label>Model<select value={project.settings.model} onChange={event => updateProject(current => ({
                ...current, settings: {...current.settings, model: event.target.value},
                speakers: current.speakers.map(speaker => ({...speaker, model: event.target.value})),
              }))}>
                <option value="eleven_multilingual_v2">Multilingual v2</option><option value="eleven_v4">Eleven v4</option><option value="eleven_v4_turbo">Eleven v4 Turbo</option><option value="eleven_v3">Eleven v3</option>
              </select></label>}
              <label>Language<select value={project.settings.language || (project.provider === 'google' ? 'en-US' : 'en')} onChange={event => updateProject(current => ({
                ...current, settings: {...current.settings, language: event.target.value},
                speakers: current.speakers.map(speaker => ({...speaker, language: event.target.value})),
              }))}>
                {project.provider === 'google' ? <><option value="en-US">English (US)</option><option value="fil-PH">Filipino (if supported by selected voice)</option></> : <><option value="en">English</option><option value="fil">Filipino / Tagalog</option></>}
              </select></label>
            </div>
            <label>Speed <strong>{project.settings.speed.toFixed(2)}×</strong><input type="range" min={speedLimits[0]} max={speedLimits[1]} step="0.05" value={project.settings.speed} onChange={event => updateProject(current => ({...current, settings: {...current.settings, speed: Number(event.target.value)}}))} /></label>
            {project.provider === 'elevenlabs' ? <label>Style strength <strong>{(project.settings.style || 0).toFixed(2)}</strong><input type="range" min="0" max="1" step="0.05" value={project.settings.style || 0} onChange={event => updateProject(current => ({...current, settings: {...current.settings, style: Number(event.target.value)}}))} /><small>Emotion tags are available with v3/v4 models only.</small></label> : <p className="muted">Google voice controls vary by model; speed and supported pronunciation controls are used, not a generic emotion parameter.</p>}
            <button className="secondary" disabled={busy || !project.settings.voiceId} onClick={() => void previewVoice({
              provider: project.provider,
              voiceId: project.settings.voiceId,
              model: project.settings.model,
              language: project.settings.language || (project.provider === 'google' ? 'en-US' : 'en'),
              speed: project.settings.speed,
            })}>Preview narrator</button>
          </section>
          <section className="card">
            <div className="sectionHeading"><div><h3>Speakers</h3><p className="muted">Assign a consistent voice to each speaker.</p></div>
              <div className="inlineAdd"><input aria-label="New speaker name" placeholder="Speaker name" value={newSpeaker} onChange={event => setNewSpeaker(event.target.value)} /><button className="secondary" onClick={addSpeaker}>Add speaker</button></div>
            </div>
            <div className="speakerGrid">{project.speakers.map(speaker => <label key={speaker.id}>{speaker.name}<select value={speaker.voiceId || project.settings.voiceId} onChange={event => updateProject(current => ({...current, speakers: current.speakers.map(item => item.id === speaker.id ? {...item, voiceId: event.target.value, model: current.provider === 'google' ? event.target.value : current.settings.model} : item)}))}>
              {voices.map(voice => <option key={voice.id} value={voice.id}>{voice.name} · {voice.gender}</option>)}
            </select><button className="linkButton" onClick={() => {
              const voice = voices.find(item => item.id === (speaker.voiceId || project.settings.voiceId));
              if (voice) void addVoicePreview(voice);
            }}>Preview voice</button></label>)}</div>
          </section>
          <section className="sceneList">
            {project.scenes.map((scene, sceneIndex) => {
              const generated = project.generated[scene.id]?.scene;
              return <article className="card scene" key={scene.id}>
                <div className="sectionHeading"><div><p className="eyebrow">SCENE {sceneIndex + 1}</p><input className="sceneTitle" value={scene.title} onChange={event => updateProject(current => ({...current, scenes: current.scenes.map(item => item.id === scene.id ? {...item, title: event.target.value} : item)}))} /></div>
                  <div className="actions"><button className="secondary" disabled={busy} onClick={() => void runScene(scene.id)}>Generate scene · reuse cache</button>{generated && <span className="duration">{generated.durationSeconds.toFixed(2)} sec</span>}</div>
                </div>
                {scene.blocks.map((block, blockIndex) => <div className="dialogue" key={block.id}>
                  <div className="dialogueMeta"><label>Speaker<select value={block.speakerId} onChange={event => editBlock(scene.id, block.id, {speakerId: event.target.value})}>{project.speakers.map(speaker => <option key={speaker.id} value={speaker.id}>{speaker.name}</option>)}</select></label>
                    <span className="muted">Section {blockIndex + 1}</span><button className="linkButton" disabled={busy || !generated} onClick={() => void runScene(scene.id, true, [block.id])}>Regenerate section</button>
                  </div>
                  <textarea value={block.text} onChange={event => editBlock(scene.id, block.id, {text: event.target.value})} aria-label={`Scene ${sceneIndex + 1} section ${blockIndex + 1}`} />
                  <label className="compact">Speaking speed <strong>{(block.speed ?? project.settings.speed).toFixed(2)}×</strong><input type="range" min={speedLimits[0]} max={speedLimits[1]} step="0.05" value={block.speed ?? project.settings.speed} onChange={event => editBlock(scene.id, block.id, {speed: Number(event.target.value)})} /></label>
                  {emotionSupported && <label className="compact">Emotion tag<select value={block.emotion || ''} onChange={event => editBlock(scene.id, block.id, {emotion: event.target.value})}>
                    <option value="">No explicit tag</option><option value="excited">Excited</option><option value="sad">Sad</option><option value="curious">Curious</option><option value="whispering">Whispering</option><option value="angry">Angry</option>
                  </select></label>}
                </div>)}
                <div className="sceneFooter"><button className="linkButton" onClick={() => addBlock(scene.id)}>+ Add dialogue section</button>
                  {generated && <><audio controls src={projectAudioUrl(project.id, generated.audioPath)} /><span className="muted">{generated.alignmentKind === 'scene-only' ? 'Scene timing only; no word alignment returned by this model.' : 'Word timing available; not phoneme-level lip sync.'}</span></>}
                </div>
              </article>;
            })}
            <button className="secondary" onClick={addScene}>+ Add scene</button>
          </section>
          <section className="card exportPanel">
            <h3>Export narration and timing</h3>
            <p className="muted">The generated MP3 and <code>timing.json</code> remain outside the repository. Use the MP3 as the narration master with the existing Styx audio mixer. For Remotion, export the public audio asset and timing module after generating all scenes.</p>
            {generatedAllReady(project) && <div className="generatedMaster">
              <p><strong>Narration master</strong> · {projectAudioUrl(project.id, 'audio/narration.mp3')}</p>
              <audio controls src={projectAudioUrl(project.id, 'audio/narration.mp3')} />
              <p><strong>Timing manifest</strong> · {projectAudioUrl(project.id, 'timing.json')}</p>
              <p className="path">{status?.projectDirectory}\\{project.id}\\audio\\narration.mp3</p>
              <p className="muted">Scenes and words are frame-addressed at 30 fps. For Google models without returned marks, the manifest reports scene-only timing.</p>
            </div>}
            <div className="formGrid"><label>Extracted Remotion project folder<input value={remotionPath} onChange={event => setRemotionPath(event.target.value)} placeholder="C:\\Users\\...\\my-remotion-project" /></label><label>Video folder ID<input value={remotionVideoId} onChange={event => setRemotionVideoId(event.target.value)} placeholder="my-video" /></label></div>
            <button className="secondary" disabled={busy || !remotionPath || !remotionVideoId || !generatedAllReady(project)} onClick={() => void exportRemotion()}>Export audio + timing to Remotion</button>
            {generatedAllReady(project) && <p className="success">Full narration MP3 and frame timing are available. Scene/acting visuals still need authored Remotion or Styx timeline cues.</p>}
          </section>
        </>}
      </section>
    </div>
    {busy && <div className="busyBar" role="status">Working… generation starts only after an explicit action.</div>}
  </main>;
}

function generatedAllReady(project: Project) {
  return project.scenes.length > 0 && project.scenes.every(scene => Boolean(project.generated[scene.id]?.scene));
}

createRoot(document.getElementById('root')!).render(<Studio />);
