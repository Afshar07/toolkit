import { readFile, realpath } from "node:fs/promises";
import * as nodePath from "node:path";
import * as path from "pathe";

export type ContextValidationSeverity = "error" | "warning";
export interface ContextValidationIssue {
  severity: ContextValidationSeverity;
  code: string;
  message: string;
  path?: string;
}
export interface ContextValidationResult {
  valid: boolean;
  issues: ContextValidationIssue[];
  entrypoint: string;
  projects: Array<{ id: string; path: string; localIndex: string; guidance: string }>;
}

/** Validate the generated, stable Markdown routing contract without writing files. */
export async function validateAiContext(destination = "."): Promise<ContextValidationResult> {
  const root = path.resolve(destination);
  const rootReal = await realpath(root);
  const issues: ContextValidationIssue[] = [];
  const entrypoint = path.join(root, "AGENTS.md");
  const projects: ContextValidationResult["projects"] = [];
  const checkedReferences = new Set<string>();
  const check = async (reference: string, code: string): Promise<void> => {
    if (checkedReferences.has(reference)) return;
    checkedReferences.add(reference);
    await checkReference(root, rootReal, reference, issues, code);
  };
  const agents = await readText(entrypoint);
  if (agents === undefined) {
    issues.push(issue("error", "missing-entrypoint", "AGENTS.md does not exist.", "AGENTS.md"));
    return { valid: false, issues, entrypoint, projects };
  }

  const headingMatch = agents.match(/^## Project routing(?: table)?\s*$/m);
  const tableStart = headingMatch?.index ?? -1;
  if (tableStart < 0) issues.push(issue("error", "missing-routing-table", "AGENTS.md has no supported project routing table.", "AGENTS.md"));
  const nextSection = tableStart < 0 ? -1 : agents.indexOf("\n## ", tableStart + 4);
  const section = tableStart < 0 ? "" : agents.slice(tableStart, nextSection < 0 ? undefined : nextSection);
  const tableLines = section.split(/\r?\n/).filter((line) => line.trimStart().startsWith("|"));
  const rows = tableLines.slice(2).filter((line) => !line.includes("---") && !/\|\s*None\s*\|/.test(line));
  if (!rows.length) issues.push(issue("warning", "no-projects", "The routing table contains no active project rows.", "AGENTS.md"));

  for (const row of rows) {
    const cells = row.trim().split("|").slice(1, -1).map((cell) => cell.trim());
    if (cells.length === 3) {
      const rawPath = fencedValue(cells[0]!);
      const projectPath = rawPath.endsWith("/**") ? rawPath.slice(0, -3) : rawPath;
      const id = path.basename(projectPath) || projectPath;
      const localIndex = fencedValue(cells[1]!);
      if (!projectPath || projectPath === "—" || !localIndex) {
        issues.push(issue("error", "malformed-project-row", `Project row for ${id || "unknown"} has invalid references.`, "AGENTS.md"));
        continue;
      }
      projects.push({ id, path: projectPath, localIndex, guidance: "" });
      await check(projectPath, "unsafe-project-path");
      await check(localIndex, "missing-local-index");
      continue;
    }

    if (cells.length !== 4) {
      issues.push(issue("error", "malformed-project-row", "A project routing row does not have the expected columns.", "AGENTS.md"));
      continue;
    }
    const id = cells[0]!;
    const projectPath = fencedValue(cells[1]!);
    const localIndex = fencedValue(cells[2]!);
    const guidance = fencedValue(cells[3]!);
    if (!id || !projectPath || !localIndex || projectPath === "—") {
      issues.push(issue("error", "malformed-project-row", `Project row for ${id || "unknown"} has invalid references.`, "AGENTS.md"));
      continue;
    }
    projects.push({ id, path: projectPath, localIndex, guidance });
    await check(projectPath, "unsafe-project-path");
    await check(localIndex, "missing-local-index");
    if (guidance) await check(guidance, "missing-project-guidance");
  }

  const routingReferences = new Set(
    projects.flatMap((project) => [project.path, project.localIndex, ...(project.guidance ? [project.guidance] : [])]),
  );
  const references = [...new Set([...agents.matchAll(/`([^`]+)`/g)].map((match) => match[1]!))];
  for (const reference of references) {
    if (
      reference === "AGENTS.md"
      || reference === ".ai"
      || reference === ".ai/"
      || routingReferences.has(reference)
      || (reference.endsWith("/**") && routingReferences.has(reference.slice(0, -3)))
      || (!reference.includes("/") && references.some((other) => other.endsWith(`/${reference}`)))
      || !isWorkspaceFileReference(reference)
    ) continue;
    await check(reference, "missing-shared-reference");
  }

  const conventionsReference = references.find((reference) => reference.endsWith("/engineering-conventions.md"));
  const workspaceReference = references.find((reference) => reference.endsWith("/workspace.md"));
  const contextPath = conventionsReference
    ? conventionsReference.slice(0, -"/engineering-conventions.md".length)
    : workspaceReference?.slice(0, -"/workspace.md".length);
  if (contextPath) {
    await check(`${contextPath}/engineering-conventions.md`, "missing-shared-reference");
  }

  return { valid: !issues.some((item) => item.severity === "error"), issues, entrypoint, projects };
}

function isWorkspaceFileReference(reference: string): boolean {
  if (/[\s*<>]|:\/\//.test(reference)) return false;
  if (!reference.includes("/")) return reference.endsWith(".md");
  return reference.endsWith(".md") || reference.startsWith("/") || reference.includes("..") || /\.[a-z0-9]+$/i.test(reference);
}

function fencedValue(value: string): string { return value.match(/^`([^`]+)`$/)?.[1] ?? ""; }
function issue(severity: ContextValidationSeverity, code: string, message: string, relativePath?: string): ContextValidationIssue {
  return { severity, code, message, ...(relativePath ? { path: relativePath } : {}) };
}
async function readText(filePath: string): Promise<string | undefined> {
  try { return await readFile(filePath, "utf8"); } catch { return undefined; }
}
async function checkReference(root: string, rootReal: string, reference: string, issues: ContextValidationIssue[], code: string): Promise<void> {
  const relative = reference.replaceAll("\\", "/");
  if (relative.startsWith("/") || relative.includes("..")) {
    issues.push(issue("error", code, `Reference escapes the workspace: ${reference}`, reference));
    return;
  }
  const target = path.resolve(root, relative);
  try {
    const targetReal = await realpath(target);
    const relativeToRoot = nodePath.relative(rootReal, targetReal);
    if (relativeToRoot !== "" && (relativeToRoot === ".." || relativeToRoot.startsWith(`..${nodePath.sep}`) || nodePath.isAbsolute(relativeToRoot))) {
      throw new Error("outside");
    }
  } catch {
    issues.push(issue("error", code, `Referenced file does not exist or is outside the workspace: ${reference}`, reference));
  }
}
