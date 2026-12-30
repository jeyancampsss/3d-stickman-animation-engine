---
name: 3d-stickman-animation-engine
description: Primary Antigravity entry point for this repository. Before any animation-engine work, read and follow the complete canonical Claude 3D animation production skill.
---

# 3D Stickman Animation Engine — Antigravity Entry Point

Use this skill as the Antigravity starting point. It routes work to the repository's existing production instructions; it is not a second production workflow.

## Required reading and authority

Before planning, inspecting, editing, or rendering for an animation task:

1. Read and follow the **complete** [Claude 3D Animated Shorts skill](../../../.claude/skills/claude-3d-animated-shorts/SKILL.md), from beginning to end. Do not rely only on a linked subsection or excerpt. It is the canonical source for story development, production, implementation, and QA.
2. Follow the shared [Production Standards](../../../PRODUCTION_STANDARDS.md).
3. For a new episode or a production-workflow change, read the complete [production workflow](../../../.claude/skills/claude-3d-animated-shorts/references/production-workflow.md).
4. For Windows setup, dependency, and Antigravity-specific instructions, consult [ANTIGRAVITY.md](../../../ANTIGRAVITY.md) and the [README](../../../README.md).

Keep detailed production directions in the canonical Claude skill and shared standards; do not copy them here or silently introduce competing defaults. If those sources appear to conflict, preserve existing behavior and resolve or report the conflict before proceeding.

## Verified repository map

Paths in commands below are relative to the repository root:

```powershell
$engine = '.claude/skills/claude-3d-animated-shorts/engine'
$runner = "$engine/production/render-production.cjs"
```

| Work | Existing source of truth |
| --- | --- |
| Create an external episode workspace | [`production/new-episode.cjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/production/new-episode.cjs) |
| Develop and validate a frame-based plan | [`production/director.mjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/production/director.mjs), [`production/plan.cjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/production/plan.cjs), and [`production/timeline.mjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/production/timeline.mjs) |
| Render, select shots, inspect hardware, and run media QA | [`production/render-production.cjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/production/render-production.cjs), [`render.cjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/render.cjs), and [`production/qa.cjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/production/qa.cjs) |
| Validate third-party asset licenses | [`production/assets-manifest.cjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/production/assets-manifest.cjs) |
| Direct Styx characters and poses | [`styx/characters.mjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/styx/characters.mjs) (`defineStyxCharacter`, `createStyxActor`), [`styx/styx-motion.mjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/styx/styx-motion.mjs), and [`styx/effects.mjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/styx/effects.mjs) |
| Build lighting and environments | [`styx/environment.mjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/styx/environment.mjs), [`styx/production-environments.mjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/styx/production-environments.mjs), and [`styx/lighting.mjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/styx/lighting.mjs) |
| Load Blender-authored sets and props in Three.js | [`styx/set-model.mjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/styx/set-model.mjs) (`loadStyxSet`, `loadStyxProp`) |
| Mix audio and generate/cache script-based narration | [`production/audio.py`](../../../.claude/skills/claude-3d-animated-shorts/engine/production/audio.py), [`production/voiceover.mjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/production/voiceover.mjs), [`production/voiceover-service.mjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/production/voiceover-service.mjs), and [`production/voiceover-providers.mjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/production/voiceover-providers.mjs) |
| Align words and render captions | [`production/captions.mjs`](../../../.claude/skills/claude-3d-animated-shorts/engine/production/captions.mjs) (`alignWords`, `buildCaptionCues`, `drawCaption`) |

Blender is the authoring/export step for licensed GLB sets and props in the external episode's `scene` folder; it is not a separate renderer command in this engine. The episode loads those GLBs through Three.js, and the production runner captures the scene with Chrome/WebGL before FFmpeg encodes and checks the MP4. Follow the canonical skill for asset licensing, scene imports, and exact render commands.

The optional voiceover editor is launched by the verified engine script `voiceover:studio`:

```powershell
npm.cmd run voiceover:studio --prefix $engine
```

Use it only when requested and follow the canonical skill for credentials, explicit generation, external project storage, and audio mixing. The legacy [`tools/tts.mjs`](../../../.claude/skills/claude-3d-animated-shorts/tools/tts.mjs) and [`tools/captions.py`](../../../.claude/skills/claude-3d-animated-shorts/tools/captions.py) also exist; do not add them on top of the production timeline tools unless the chosen workflow calls for them. Keep narration, captions, and effects optional according to the user's brief.
