import { describe, expect, it } from "vitest";
import { createAiContextPlan } from "../../src/context/plan.js";
import { technicalDebtReadmeMarkdown, technicalDebtTemplateMarkdown } from "../../src/context/templates.js";

describe("createAiContextPlan", () => {
  it("renders active routing, held-project boundaries, and indexed ongoing state", () => {
    const files = createAiContextPlan({
      workspaceName: "Workspace",
      workspacePurpose: "Purpose",
      projects: [
        { id: "web", path: "apps/web", scope: "Web application" },
        { id: "legacy", path: "apps/legacy", scope: "Legacy application", status: "held" },
      ],
    });
    const paths = files.map((file) => file.relativePath);
    expect(paths.every((value) => !value.endsWith(".json"))).toBe(true);
    expect(paths).toContain("apps/web/.ai/ongoing/README.md");
    expect(paths.filter((value) => value === ".ai/technical-debt/README.md")).toHaveLength(1);
    expect(paths.filter((value) => value === ".ai/technical-debt/TEMPLATE.md")).toHaveLength(1);
    expect(paths.some((value) => value.startsWith("apps/web/.ai/technical-debt/") || value.startsWith("apps/legacy/.ai/technical-debt/"))).toBe(false);
    expect(paths.some((value) => value.includes("history"))).toBe(false);
    expect(files.find((file) => file.relativePath === ".ai/README.md")?.content).toContain("| web |");
    expect(files.find((file) => file.relativePath === ".ai/README.md")?.content).toContain("legacy");
    expect(files.find((file) => file.relativePath === ".ai/README.md")?.content).toContain("`technical-debt/README.md` indexes unresolved technical debt");
    expect(files.find((file) => file.relativePath === ".ai/technical-debt/README.md")?.content).toBe(technicalDebtReadmeMarkdown());
    expect(files.find((file) => file.relativePath === ".ai/technical-debt/TEMPLATE.md")?.content).toBe(technicalDebtTemplateMarkdown());
    const maintenance = files.find((file) => file.relativePath === ".ai/policies/context-maintenance.md")?.content ?? "";
    expect(maintenance).toContain("separately from ongoing task state");
    expect(maintenance).toContain("Refresh dated evidence before implementation");
    expect(maintenance).toContain("update its index disposition");
    expect(paths).toContain("apps/web/.ai/README.md");
    expect(paths).not.toContain("apps/legacy/.ai/README.md");
    expect(paths).not.toContain("apps/legacy/.ai/ongoing/README.md");

    const agents = files.find((file) => file.relativePath === "AGENTS.md")?.content ?? "";
    expect(agents).toContain("# Workspace Workspace Router");
    expect(agents).toContain("| web | `apps/web` | `apps/web/.ai/README.md` | Web application |");
    expect(agents).not.toContain("| legacy | `apps/legacy`");
    expect(agents).toContain("Held projects excluded from active context: `legacy` (`apps/legacy`).");
    const ordered = [
      "1. Match the requested path in the project table below",
      "2. Read the project's **local index** (`<local-index>`) and `.ai/engineering-conventions.md`",
      "3. Read any user-named handoff and only the narrow focused doc(s) selected from the local index.",
      "4. Inspect the named target source file before broad discovery.",
    ];
    let previous = -1;
    for (const step of ordered) {
      const index = agents.indexOf(step);
      expect(index).toBeGreaterThan(previous);
      previous = index;
    }
    expect(agents).toContain("If no project matches, continue only for workspace-level work.");
    expect(agents).toContain("If multiple projects match and the choice changes the work, ask.");
    expect(agents).toContain("Do not load focused documents wholesale or browse all of `.ai` or all local indexes.");
    expect(agents).toContain("## Protocol");
    expect(agents).toContain("## Project routing");
    expect(agents).toContain("## Shared policy routes");
    expect(agents).toContain("## Boundaries");
    expect(agents.endsWith("\n")).toBe(true);
  });

  it("uses the shared README as the root project's single local index", () => {
    const files = createAiContextPlan({
      workspaceName: "Workspace",
      workspacePurpose: "Purpose",
      projects: [{ id: "root", path: ".", scope: "Root project" }],
    });
    const paths = files.map((file) => file.relativePath);
    expect(paths.filter((value) => value === ".ai/README.md")).toHaveLength(1);
    expect(paths).toContain(".ai/ongoing/README.md");
    expect(paths).toContain(".ai/technical-debt/README.md");
    expect(paths).toContain(".ai/technical-debt/TEMPLATE.md");
    const readme = files.find((file) => file.relativePath === ".ai/README.md")?.content ?? "";
    expect(readme).toContain("# .ai/ - Project Context for AI Agents");
    expect(readme).toContain("Read this index at step 2 of `AGENTS.md`");
    expect(readme).toContain("## Files");
    expect(readme).toContain("| File | Read when you're... |");
    expect(readme).toContain("## Rules");
    expect(readme).toContain("## Task routes");
    expect(readme).toContain("`ongoing/README.md`");
    expect(readme).toContain("| `technical-debt/README.md` | locating unresolved technical debt relevant to the current work");
    expect(readme).toContain("Route format:");
    expect(readme).toContain("When no route applies, inspect the requested source file directly.");
    expect(readme).toContain("## Verification");
  });

  it("scaffolds explicit task-routing sections in non-root project indexes", () => {
    const files = createAiContextPlan({
      workspaceName: "Workspace",
      workspacePurpose: "Purpose",
      projects: [{ id: "web", path: "apps/web", scope: "Web application" }],
    });
    const readme = files.find((file) => file.relativePath === "apps/web/.ai/README.md")?.content ?? "";
    expect(readme).toContain("## Files");
    expect(readme).toContain("| File | Read when you're... |");
    expect(readme).toContain("## Rules");
    expect(readme).toContain("## Task routes");
    expect(readme).toContain("`ongoing/README.md`");
    expect(readme).toContain("Route format:");
    expect(readme).toContain("When no route applies, inspect the requested source file directly.");
    expect(readme).toContain("## Verification");
    expect(files.find((file) => file.relativePath === "apps/web/.ai/ongoing/README.md")?.content).toContain("Read only the task document relevant");
  });

  it("uses a custom shared context path consistently for a root project", () => {
    const files = createAiContextPlan({
      workspaceName: "Workspace",
      workspacePurpose: "Purpose",
      contextPath: "shared/context",
      projects: [{ id: "root", path: ".", scope: "Root project" }],
    });
    const agents = files.find((file) => file.relativePath === "AGENTS.md")?.content ?? "";

    expect(agents).toContain("| root | `.` | `shared/context/README.md` | Root project |");
    expect(files.map((file) => file.relativePath)).toContain("shared/context/ongoing/README.md");
    expect(files.map((file) => file.relativePath)).toContain("shared/context/technical-debt/README.md");
    expect(files.map((file) => file.relativePath)).toContain("shared/context/technical-debt/TEMPLATE.md");
    expect(files.find((file) => file.relativePath === "shared/context/README.md")?.content).toContain("# shared/context/ - Project Context");
    expect(files.find((file) => file.relativePath === "shared/context/README.md")?.content).not.toContain("Each project's `.ai/README.md`");
    expect(files.filter((file) => file.relativePath.startsWith("shared/context/technical-debt/")).every((file) => !file.content.includes(".ai/"))).toBe(true);
  });

});
