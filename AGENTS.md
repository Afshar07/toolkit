# toolkit Workspace Router

## Protocol

1. Match the requested path in the project table below (for a direct session, use `toolkit`).
2. Read the project's **local index** (`.ai/README.md`) and `.ai/engineering-conventions.md`, plus only the task-applicable policies it routes.
3. Read any user-named handoff and only the narrow focused doc(s) selected from the local index.
4. Inspect the named target source file before broad discovery.

## Project routing

| Project | Path | Local index | Ownership boundary |
| --- | --- | --- | --- |
| toolkit | `.` | `.ai/README.md` | Portable workspace CLI for AI context scaffolding/validation, reusable agent/plugin distribution, and OpenCode model management (`.ai/projects/toolkit.md`). |

If no project matches, continue only for workspace-level work. If multiple projects match and the choice changes the work, ask.

## Shared policy routes

- `.ai/policies/delegation.md` for delegation.
- `.ai/technical-debt/README.md` for unresolved technical debt.
- `.ai/policies/context-maintenance.md` before creating, restructuring, or updating context guidance.

## Boundaries

- Update existing context only when work changes a durable, non-obvious route, ownership boundary, workflow, contract, or invariant (after reading `.ai/policies/context-maintenance.md`).
- Do not load focused documents wholesale or browse all of `.ai` or all local indexes.
- Preserve unrelated changes and keep work within the selected project and requested paths.
