# .ai/ - Project Context for AI Agents

Read this index at step 2 of `AGENTS.md`, then open only the narrow focused doc(s) matching the task.

## Files

| File | Read when you're... |
| --- | --- |
| `ongoing/README.md` | only when continuing a user-named in-progress task; read only the matching task document |
| `technical-debt/README.md` | recording, reviewing, or resolving technical debt; read only the matching debt record |
| `projects/architecture.md` | changing source layout, module boundaries, CLI integration, context generation, agent lifecycle, setup, scanning, doctor, CI, or releases |

## Rules

- This folder is the local source of truth for AI task context in `toolkit`.
- Keep these files updated when conventions or project-specific decisions change.
- Read only files selected by the applicable task route or named directly by the user.

## Task routes

- AI context generation, validation, routing, or agent setup:
  `projects/architecture.md` → source.
- Workspace manifest, scanning, setup, doctor, or CLI integration:
  `projects/architecture.md` → source.
- Agent distribution, synchronization, or publication:
  `projects/architecture.md` → source.
- CI, release automation, or npm publication:
  `projects/architecture.md` → `scripts/` and applicable workflows/tests.
- Continuing in-progress work: `ongoing/README.md` → only the matching task document → source.
- Other project work: source named by the task.

## Verification

- Package manager: `npm` (`package-lock.json`).
- Targeted checks: `npm test -- <path>`, `npm run build`, and `npm run verify` for full build + test gate.
