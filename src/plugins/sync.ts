import { createHash } from "node:crypto";
import { appendFile, lstat, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import * as nodePath from "node:path";
import * as path from "pathe";
import { assertSafeTargetDirectory, ensureSafeTargetDirectory, resolveAgentTarget, type AgentTarget } from "../agents/target.js";
import type { IPluginDefinition } from "./catalog.js";
import { ensurePluginEntry, hasPluginEntry } from "./config.js";
import { readPluginManifest, writePluginManifest, type IInstalledPluginRecord } from "./manifest.js";
import type { IPluginSource } from "./source.js";

export type PluginState = "not-installed" | "current" | "update-available" | "missing" | "modified" | "unmanaged-collision";

export interface IPluginStatus {
  name: string;
  state: PluginState;
  installedVersion?: string;
  availableVersion?: string;
  /** Whether the OpenCode config lists the plugin. */
  configured: boolean;
  directory: string;
  spec: string;
  /** Files that block an update, relative to the plugin directory. */
  conflicts: string[];
}

export interface IInstallPluginResult {
  written: string[];
  removed: string[];
  current: string[];
  conflicts: string[];
  config?: { file: string; outcome: "created" | "added" | "present" };
  gitignore: string[];
}

export interface IInstallPluginOptions {
  /** Add the config entry. `update` leaves the config alone. */
  configure: boolean;
}

/** Toolkit's own directory inside the target root: never one OpenCode scans on its own. */
export function pluginDirectory(target: AgentTarget, name: string): string {
  return path.join(resolveAgentTarget(target).root, ".toolkit", "plugins", name);
}

/** Project configs get a relative entry so they can be committed; the global one is machine-local and absolute. */
export function pluginSpec(target: AgentTarget, name: string): string {
  const selected = resolveAgentTarget(target);
  return selected.scope === "global" ? pluginDirectory(selected, name) : `./.toolkit/plugins/${name}`;
}

export function hashContent(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/** Read-only. `source` is undefined when the machine checkout was never fetched. */
export async function inspectPlugin(target: AgentTarget, definition: IPluginDefinition, source?: IPluginSource): Promise<IPluginStatus> {
  const selected = resolveAgentTarget(target);
  const directory = pluginDirectory(selected, definition.name);
  const spec = pluginSpec(selected, definition.name);
  await assertSafeTargetDirectory(selected, directory);
  const record = (await readPluginManifest(selected)).installed[definition.name];
  const configured = await hasPluginEntry(selected, spec);
  const base = { name: definition.name, configured, directory, spec, ...(record && { installedVersion: record.version }), ...(source && { availableVersion: source.commit }) };

  if (!record) {
    const occupied = await anyDesiredFileExists(directory, source);
    return { ...base, state: occupied ? "unmanaged-collision" : "not-installed", conflicts: [] };
  }
  const plan = await planSync(directory, record, source);
  const missing = Object.keys(record.files).some((file) => plan.local.get(file) === undefined);
  if (plan.conflicts.length > 0) return { ...base, state: "modified", conflicts: plan.conflicts };
  if (missing) return { ...base, state: "missing", conflicts: [] };
  return { ...base, state: plan.changes ? "update-available" : "current", conflicts: [] };
}

/**
 * Install or update the plugin's files, all or nothing: if any file Toolkit cannot prove it owns
 * would be overwritten or removed, nothing is written and the conflicts are returned.
 */
export async function installPlugin(
  target: AgentTarget,
  definition: IPluginDefinition,
  source: IPluginSource,
  options: IInstallPluginOptions,
): Promise<IInstallPluginResult> {
  const selected = resolveAgentTarget(target);
  const directory = pluginDirectory(selected, definition.name);
  const spec = pluginSpec(selected, definition.name);
  await assertSafeTargetDirectory(selected, directory);
  const manifest = await readPluginManifest(selected);
  const record = manifest.installed[definition.name];
  const plan = await planSync(directory, record, source);
  const result: IInstallPluginResult = { written: [], removed: [], current: [], conflicts: plan.conflicts, gitignore: [] };
  if (plan.conflicts.length > 0) return result;

  for (const [file, content] of Object.entries(source.files)) {
    const local = plan.local.get(file);
    const absolute = path.join(directory, file);
    if (local === content) { result.current.push(file); continue; }
    await ensureSafeTargetDirectory(selected, path.dirname(absolute));
    if (local === undefined) await writeFile(absolute, content, { encoding: "utf8", flag: "wx" });
    else {
      await assertUnchanged(absolute, local);
      await writeFile(absolute, content, "utf8");
    }
    result.written.push(file);
  }
  for (const file of plan.stale) {
    const absolute = path.join(directory, file);
    await assertUnchanged(absolute, plan.local.get(file)!);
    await rm(absolute);
    result.removed.push(file);
  }

  const next: IInstalledPluginRecord = {
    source: "toolkit",
    version: source.commit,
    files: Object.fromEntries(Object.entries(source.files).map(([file, content]) => [file, hashContent(content)])),
    ...(record?.config && { config: record.config }),
  };
  if (options.configure) {
    const entry = await ensurePluginEntry(selected, spec);
    result.config = entry;
    next.config = { file: path.relative(selected.root, entry.file), spec };
    if (selected.scope === "project") result.gitignore = await ensureGitignore(selected.root, definition.gitignore);
  }
  manifest.installed[definition.name] = next;
  await writePluginManifest(selected, manifest);
  return result;
}

interface ISyncPlan {
  /** Content currently on disk for every file the plan looked at; undefined when absent. */
  local: Map<string, string | undefined>;
  conflicts: string[];
  /** Owned, unchanged files the source no longer provides. */
  stale: string[];
  /** The source would change at least one file. */
  changes: boolean;
}

/**
 * A file may be replaced when it is absent, already equals the source, or still equals the hash
 * Toolkit recorded. Anything else is the user's and blocks the whole update.
 */
async function planSync(directory: string, record: IInstalledPluginRecord | undefined, source: IPluginSource | undefined): Promise<ISyncPlan> {
  const desired = source?.files ?? {};
  const owned = record?.files ?? {};
  const local = new Map<string, string | undefined>();
  for (const file of new Set([...Object.keys(desired), ...Object.keys(owned)])) local.set(file, await readRegular(path.join(directory, file)));

  const conflicts: string[] = [];
  const stale: string[] = [];
  let changes = false;
  if (!source) {
    // Nothing to compare against: only edits to what Toolkit installed can be reported.
    for (const [file, content] of local) if (content !== undefined && owned[file] !== hashContent(content)) conflicts.push(file);
    return { local, conflicts: conflicts.sort(), stale, changes };
  }
  for (const [file, content] of local) {
    const want = Object.hasOwn(desired, file) ? desired[file] : undefined;
    if (want !== undefined) {
      if (content === undefined || content === want) { changes ||= content === undefined; continue; }
      changes = true;
      if (owned[file] !== hashContent(content)) conflicts.push(file);
    } else if (content !== undefined) {
      // Only reachable for owned files that the source no longer provides.
      if (owned[file] === hashContent(content)) { stale.push(file); changes = true; }
      else conflicts.push(file);
    }
  }
  return { local, conflicts: conflicts.sort(), stale: stale.sort(), changes };
}

async function anyDesiredFileExists(directory: string, source: IPluginSource | undefined): Promise<boolean> {
  for (const file of Object.keys(source?.files ?? { "index.ts": "" })) {
    if (await readRegular(path.join(directory, file)) !== undefined) return true;
  }
  return false;
}

async function readRegular(filePath: string): Promise<string | undefined> {
  try {
    const stat = await lstat(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Plugin path is not a regular file: ${filePath}`);
    return await readFile(filePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function assertUnchanged(filePath: string, expected: string): Promise<void> {
  if (await readRegular(filePath) !== expected) throw new Error(`Plugin path changed during update: ${filePath}`);
}

/** Append entries that are missing, one per line; never rewrite what the user has. */
async function ensureGitignore(root: string, entries: readonly string[]): Promise<string[]> {
  if (entries.length === 0) return [];
  const file = path.join(root, ".gitignore");
  const existing = await readRegular(file);
  const lines = new Set((existing ?? "").split(/\r?\n/).map((line) => line.trim()));
  const missing = entries.filter((entry) => !lines.has(entry) && !lines.has(`/${entry}`) && !lines.has(`${entry}/`));
  if (missing.length === 0) return [];
  await mkdir(nodePath.dirname(file), { recursive: true });
  const prefix = existing !== undefined && existing !== "" && !existing.endsWith("\n") ? "\n" : "";
  await appendFile(file, `${prefix}${missing.join("\n")}\n`, "utf8");
  return missing;
}
