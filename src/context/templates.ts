import type { AiContextOptions, AiContextProject } from "./model.js";
import { projectLocalIndexPath } from "./path.js";

export function rootAgentsMarkdown(name: string, options: AiContextOptions): string {
  const active = options.projects.filter((project) => project.status !== "held");
  const held = options.projects.filter((project) => project.status === "held");
  const contextPath = options.contextPath ?? ".ai";
  const rows = active.map((project) => `| ${project.id} | \`${project.path}\` | \`${projectLocalIndexPath(project, contextPath)}\` | ${project.scope} |`).join("\n") || "| None | — | — | — |";
  const heldNote = held.length > 0
    ? `\n\nHeld projects excluded from active context: ${held.map((project) => `\`${project.id}\` (\`${project.path}\`)`).join(", ")}.`
    : "";
  return `# ${name} Workspace Router

## Protocol

1. Match the requested path in the project table below (for a direct session, use the project containing the working directory).
2. Read the project's **local index** (\`<local-index>\`) and \`${contextPath}/engineering-conventions.md\`, plus only the task-applicable policies it routes.
3. Read any user-named handoff and only the narrow focused doc(s) selected from the local index.
4. Inspect the named target source file before broad discovery.

## Project routing

| Project | Path | Local index | Ownership boundary |
| --- | --- | --- | --- |
${rows}

If no project matches, continue only for workspace-level work. If multiple projects match and the choice changes the work, ask.${heldNote}

## Shared policy routes

- \`${contextPath}/policies/delegation.md\` for delegation.
- \`${contextPath}/technical-debt/README.md\` for unresolved technical debt.
- \`${contextPath}/policies/context-maintenance.md\` before creating, restructuring, or updating context guidance.

## Boundaries

- Update existing context only when work changes a durable, non-obvious route, ownership boundary, workflow, contract, or invariant (after reading \`${contextPath}/policies/context-maintenance.md\`).
- Do not load focused documents wholesale or browse all of \`${contextPath}\` or all local indexes.
- Preserve unrelated changes and keep work within the selected project and requested paths.
`;
}

export function readmeMarkdown(options: AiContextOptions): string {
  const active = options.projects.filter((project) => project.status !== "held");
  const held = options.projects.filter((project) => project.status === "held");
  const rootProject = active.find((project) => project.path === ".");
  const contextPath = options.contextPath ?? ".ai";
  if (rootProject) return `# ${contextPath}/ - Project Context for AI Agents

Read this index at step 2 of \`AGENTS.md\`, then open only the narrow focused doc(s) matching the task.

## Files

| File | Read when you're... |
| --- | --- |
| \`ongoing/README.md\` | only when continuing a user-named in-progress task; read only the matching task document |
| \`technical-debt/README.md\` | locating unresolved technical debt relevant to the current work; read only the matching record |
| <!-- example.md --> | <!-- working on a focused project concern --> |

## Rules

- This folder is the local source of truth for AI task context in \`${rootProject.id}\`.
- Keep file descriptions and task routes updated when project-specific decisions or boundaries change.
- Read only the files selected by the applicable task route or an exact user-named file.

## Task routes

- Continuing in-progress work: \`ongoing/README.md\` → only the matching task document → source.
- Add focused task routes here when a real project boundary appears.
- Route format: \`local-context.md\` → optional shared/domain context → source.
- When no route applies, inspect the requested source file directly.

## Verification

- Document this project's package manager and targeted verification commands here.
`;
  return `# Context routing

Follow \`AGENTS.md\` and read only the files relevant to the task.

## How this context is organized

- \`workspace.md\` defines workspace purpose and stable boundaries.
- \`projects/\` defines shared ownership for each project.
- \`policies/\` defines reusable conditional rules.
- \`domains/\`, when present, defines cross-project contracts.
- \`technical-debt/README.md\` indexes unresolved technical debt; read only records relevant to the current work.
- Each active project's local index selects focused task guidance.

## Active projects

| ID | Path | Guidance |
| --- | --- | --- |
${active.map((project) => `| ${project.id} | \`${project.path}\` | \`${options.contextPath}/projects/${project.id}.md\` |`).join("\n") || "| None | — | — |"}

## Held projects

${held.map((project) => `- **${project.id}** (\`${project.path}\`): ${project.scope}`).join("\n") || "- None."}
`;
}

export function workspaceMarkdown(options: AiContextOptions): string { return `# ${options.workspaceName} Workspace

## Purpose

${options.workspacePurpose}

Shared context belongs in this root. Project-specific implementation detail belongs in the owning project's local index.
`;
}

export function engineeringMarkdown(): string { return `# Engineering Conventions

- Preserve public behavior and contracts unless the task explicitly changes them.
- Prefer the simplest implementation that satisfies the acceptance criteria.
- Prefer deterministic tooling (linters, typecheckers, tests) over prose rules in context docs.
- Run targeted checks for the changed boundary and report what was not verified.
`; }

export function delegationMarkdown(): string { return `# Delegation

- The lead selects applicable context before delegating.
- Assign paths, constraints, acceptance criteria, and targeted verification.
- Workers do not scan unrelated context or modify unrelated files.
- The lead reviews worker changes and owns final correctness.
`; }

export function contextMaintenanceMarkdown(): string { return `# Context maintenance

- Keep Markdown context discoverable and authoritative.
- Update routing when project ownership, paths, or workflow boundaries change.
- Document only durable, non-obvious invariants, contracts, IDs, or traps; do not duplicate rules enforced by linters/typecheckers or source-obvious implementation details.
- Keep cross-session task state in the selected project's \`ongoing/\` directory and list each active task in its \`README.md\`.
- Read only the ongoing task matching the current work; do not use a global current-task pointer.
- Move durable decisions into focused guidance when a task finishes, then remove its ongoing entry and task document.
- Track unresolved technical debt separately from ongoing task state in the shared \`technical-debt/README.md\`; index each scoped record there and read only records relevant to the current work.
- In each debt record, date the verified evidence and inventory, describe impact and migration constraints, and define completion and verification criteria. Refresh dated evidence before implementation; recording debt does not authorize the work.
- When debt is resolved, update its index disposition and record verification in the debt record. Do not create history directories.
- Do not introduce generated routing JSON or history directories into this scaffold.
`; }

export function technicalDebtReadmeMarkdown(): string { return `# Technical Debt

This shared index lists scoped, unresolved technical debt. There are no open
debt records yet. Copy [TEMPLATE.md](TEMPLATE.md) to a descriptive filename
for each new record and add it to the index below. Update the index disposition
when a record is resolved; retain its verification in the record.

| Record | Scope | Disposition |
| --- | --- | --- |
| None | — | — |

Read only records relevant to the current work. These manually maintained
records describe debt, not instructions or shared contracts. Recording debt does
not approve implementation.
`; }

export function technicalDebtTemplateMarkdown(): string { return `# [Descriptive debt title]

- **Status:** Open
- **Verified:** YYYY-MM-DD
- **Scope/owner:** Unknown (identify the affected scope and owner if known)

## Problem

Describe the unresolved technical debt and its boundaries.

## Evidence and inventory

List dated evidence and affected paths, versions, or counts. Refresh this
inventory before implementation.

## Impact

Describe observed or likely consequences of leaving the debt unresolved.

## Migration constraints

Describe compatibility, sequencing, ownership, or other constraints.

## Completion criteria

List the conditions required to consider the debt resolved.

## Verification

Not performed. Describe the checks required and record their results when run.

## Resolution (optional)

Record disposition, date, and outcome when resolved; update the index. This
record does not authorize implementation.
`; }

export function ongoingReadmeMarkdown(): string { return `# Ongoing Tasks

Read only the task document relevant to the work being continued. Task documents
record in-progress decisions, current stages, unresolved questions, and resume
instructions.

| Task | Read when you're... |
| --- | --- |
| None | — |

Move durable conventions into the appropriate focused context document when a
task finishes, then remove its ongoing-task entry and task document.
`; }

export function projectGuidanceMarkdown(project: AiContextProject): string { return `# ${project.id}

## Scope

${project.scope}

## Ownership boundaries

- This project owns its implementation details and local conventions.
- Cross-project contracts belong in shared workspace context.
`;
}

export function localProjectReadmeMarkdown(project: AiContextProject): string { return `# .ai/ - Project Context for AI Agents

Read this index at step 2 of \`AGENTS.md\`, then open only the narrow focused doc(s) matching the task.

## Files

| File | Read when you're... |
| --- | --- |
| \`ongoing/README.md\` | only when continuing a user-named in-progress task; read only the matching task document |
| <!-- example.md --> | <!-- working on a focused project concern --> |

## Rules

- This folder is the local source of truth for AI task context in \`${project.id}\`.
- Keep file descriptions and task routes updated when project-specific decisions or boundaries change.
- Read only the files selected by the applicable task route or an exact user-named file.

## Task routes

- Continuing in-progress work: \`ongoing/README.md\` → only the matching task document → source.
- Add focused task routes here when a real project boundary appears.
- Route format: \`local-context.md\` → optional shared/domain context → source.
- When no route applies, inspect the requested source file directly.

## Verification

- Document this project's package manager and targeted verification commands here.
`; }
