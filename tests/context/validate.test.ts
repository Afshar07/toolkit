import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import * as path from "pathe";
import { afterEach, describe, expect, it } from "vitest";
import { setupAiContext } from "../../src/context/setup.js";
import { validateAiContext } from "../../src/context/validate.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("validateAiContext", () => {
  it("validates a generated multi-project context without writing", async () => {
    const directory = await makeTemporaryDirectory();
    await setupAiContext(directory, {
      workspaceName: "Workspace",
      workspacePurpose: "Useful tools.",
      contextPath: "shared/.ai",
      projects: [{ id: "web", path: "apps/web", scope: "Web app" }],
    });

    await expect(validateAiContext(directory)).resolves.toMatchObject({
      valid: true,
      issues: [],
      projects: [{ id: "web", path: "apps/web", localIndex: "apps/web/.ai/README.md", guidance: "" }],
    });
  });

  it("reports missing referenced local context", async () => {
    const directory = await makeTemporaryDirectory();
    await setupAiContext(directory, {
      workspaceName: "Workspace",
      workspacePurpose: "Useful tools.",
      projects: [{ id: "web", path: "apps/web", scope: "Web app" }],
    });
    await unlink(path.join(directory, "apps", "web", ".ai", "README.md"));

    const result = await validateAiContext(directory);
    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(expect.objectContaining({ code: "missing-local-index", severity: "error" }));
  });

  it("allows omitting the optional ongoing-task index", async () => {
    const directory = await makeTemporaryDirectory();
    await setupAiContext(directory, {
      workspaceName: "Workspace",
      workspacePurpose: "Useful tools.",
      projects: [{ id: "web", path: "apps/web", scope: "Web app" }],
    });
    await unlink(path.join(directory, "apps", "web", ".ai", "ongoing", "README.md"));

    const result = await validateAiContext(directory);
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it("reports unsafe router references", async () => {
    const directory = await makeTemporaryDirectory();
    await writeFile(path.join(directory, "AGENTS.md"), `# Workspace Workspace Router\n\n## Project routing\n\n| Project | Path | Local index | Ownership boundary |\n| --- | --- | --- | --- |\n| web | \`../web\` | \`apps/web/.ai/README.md\` | Web app |\n`);

    const result = await validateAiContext(directory);
    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(expect.objectContaining({ code: "unsafe-project-path", severity: "error" }));
  });

  it("rejects AGENTS.md without a project routing table", async () => {
    const directory = await makeTemporaryDirectory();
    await writeFile(path.join(directory, "AGENTS.md"), `# Workspace Router

No routing table here.
`);
    const result = await validateAiContext(directory);
    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(expect.objectContaining({ code: "missing-routing-table", severity: "error" }));
  });

  it("supports 3-column routing tables and ignores non-path backticked tokens", async () => {
    const directory = await makeTemporaryDirectory();
    await mkdir(path.join(directory, "app", ".ai"), { recursive: true });
    await mkdir(path.join(directory, "context", ".ai", "policies"), { recursive: true });
    await writeFile(path.join(directory, "app", ".ai", "README.md"), "# Local\n");
    await writeFile(path.join(directory, "context", ".ai", "engineering-conventions.md"), "# Conventions\n");
    await writeFile(path.join(directory, "context", ".ai", "policies", "delegation.md"), "# Delegation\n");
    await writeFile(path.join(directory, "AGENTS.md"), `# Workspace Router

Read \`context/.ai/engineering-conventions.md\` and \`<project>/.ai/README.md\`.
Never run \`npm run format\` or \`*.auth.json\` or \`http://localhost:3000\`.

## Project routing

| Match | Local index | Ownership boundary |
|---|---|---|
| \`app/**\` | \`app/.ai/README.md\` | Primary app. |

## Shared policy routes

- \`context/.ai/policies/delegation.md\` for delegation.
`);

    const result = await validateAiContext(directory);
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.projects).toEqual([{ id: "app", path: "app", localIndex: "app/.ai/README.md", guidance: "" }]);
  });

  it("supports legacy 4-column routing tables with backticked shared guidance", async () => {
    const directory = await makeTemporaryDirectory();
    await mkdir(path.join(directory, "app", ".ai"), { recursive: true });
    await mkdir(path.join(directory, ".ai", "projects"), { recursive: true });
    await writeFile(path.join(directory, "app", ".ai", "README.md"), "# Local\n");
    await writeFile(path.join(directory, ".ai", "projects", "app.md"), "# App\n");
    await writeFile(path.join(directory, ".ai", "engineering-conventions.md"), "# Conventions\n");
    await writeFile(path.join(directory, "AGENTS.md"), `# Workspace Agent Router

## Project routing table

| Project | Workspace-relative path | Local index | Shared guidance |
| --- | --- | --- | --- |
| app | \`app\` | \`app/.ai/README.md\` | \`.ai/projects/app.md\` |

- Read \`.ai/engineering-conventions.md\`.
`);

    const result = await validateAiContext(directory);
    expect(result.valid).toBe(true);
    expect(result.projects).toEqual([{ id: "app", path: "app", localIndex: "app/.ai/README.md", guidance: ".ai/projects/app.md" }]);
  });

  it("reports missing .md references and path traversal in backticked tokens", async () => {
    const directory = await makeTemporaryDirectory();
    await mkdir(path.join(directory, "app", ".ai"), { recursive: true });
    await writeFile(path.join(directory, "app", ".ai", "README.md"), "# Local\n");
    await writeFile(path.join(directory, "AGENTS.md"), `# Workspace Router

## Project routing

| Project | Path | Local index | Ownership boundary |
| --- | --- | --- | --- |
| app | \`app\` | \`app/.ai/README.md\` | Primary app. |

- Missing: \`.ai/missing.md\`
- Escape: \`../outside.md\`
`);

    const result = await validateAiContext(directory);
    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual(expect.objectContaining({ code: "missing-shared-reference", path: ".ai/missing.md" }));
    expect(result.issues).toContainEqual(expect.objectContaining({ code: "missing-shared-reference", path: "../outside.md" }));
  });
});

async function makeTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "toolkit-"));
  temporaryDirectories.push(directory);
  return directory;
}
