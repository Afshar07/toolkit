import { lstat, readFile, rename, rm, writeFile } from "node:fs/promises";
import * as path from "pathe";
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser";
import { resolveAgentTarget, type AgentTarget } from "../agents/target.js";

export interface IPluginEntryResult {
  file: string;
  outcome: "created" | "added" | "present";
}

const formatting = { insertSpaces: true, tabSize: 2, eol: "\n" } as const;

/** `opencode.jsonc` when present, else an existing `opencode.json`, else a new `opencode.jsonc`. */
export async function resolveOpenCodeConfigFile(target: AgentTarget): Promise<string> {
  const root = resolveAgentTarget(target).root;
  for (const name of ["opencode.jsonc", "opencode.json"]) {
    const candidate = path.join(root, name);
    if (await readRegular(candidate) !== undefined) return candidate;
  }
  return path.join(root, "opencode.jsonc");
}

/**
 * Add a plugin to the `plugins` array of OpenCode's config, keeping comments and every other entry.
 * An existing entry for the same spec is left exactly as the user wrote it. A config that does not
 * parse is never rewritten.
 */
export async function ensurePluginEntry(target: AgentTarget, spec: string): Promise<IPluginEntryResult> {
  const file = await resolveOpenCodeConfigFile(target);
  const existing = await readRegular(file);
  if (existing === undefined) {
    const text = `${JSON.stringify({ plugins: [{ package: spec }] }, null, 2)}\n`;
    await writeAtomic(file, text, true);
    return { file, outcome: "created" };
  }
  const root = parseConfig(existing, file);
  const plugins = root.plugins;
  if (plugins !== undefined && !Array.isArray(plugins)) throw new Error(`Cannot add the plugin: "plugins" in ${file} is not an array.`);
  if ((plugins as unknown[] | undefined)?.some((entry) => entrySpec(entry) === spec)) return { file, outcome: "present" };

  const updated = plugins === undefined || plugins.length === 0
    ? applyEdits(existing, modify(existing, plugins === undefined ? ["plugins"] : ["plugins", 0], plugins === undefined ? [{ package: spec }] : { package: spec }, { formattingOptions: formatting, isArrayInsertion: plugins !== undefined }))
    : appendToArray(existing, spec);
  parseConfig(updated, file);
  await writeAtomic(file, updated, false);
  return { file, outcome: "added" };
}

/**
 * Appends after the last entry, in that entry's indentation. The parser only locates the insertion
 * point: its own formatter would rewrite the entries the user already has.
 */
function appendToArray(text: string, spec: string): string {
  const [edit, ...rest] = modify(text, ["plugins", -1], { package: spec }, { isArrayInsertion: true });
  if (!edit || rest.length > 0 || edit.length !== 0 || !edit.content.startsWith(",")) {
    return applyEdits(text, modify(text, ["plugins", -1], { package: spec }, { formattingOptions: formatting, isArrayInsertion: true }));
  }
  const lineStart = text.lastIndexOf("\n", edit.offset - 1) + 1;
  const indent = /^[ \t]*/.exec(text.slice(lineStart))![0];
  return `${text.slice(0, edit.offset)},\n${indent}{ "package": ${JSON.stringify(spec)} }${text.slice(edit.offset)}`;
}

/** Whether the config lists this spec. Read-only; a missing or unparseable config reports false. */
export async function hasPluginEntry(target: AgentTarget, spec: string): Promise<boolean> {
  const file = await resolveOpenCodeConfigFile(target);
  const text = await readRegular(file);
  if (text === undefined) return false;
  try {
    const plugins = parseConfig(text, file).plugins;
    return Array.isArray(plugins) && plugins.some((entry) => entrySpec(entry) === spec);
  } catch {
    return false;
  }
}

function entrySpec(entry: unknown): string | undefined {
  if (typeof entry === "string") return entry;
  if (typeof entry === "object" && entry !== null && typeof (entry as { package?: unknown }).package === "string") return (entry as { package: string }).package;
  return undefined;
}

function parseConfig(text: string, file: string): Record<string, unknown> {
  const errors: ParseError[] = [];
  const value = parse(text, errors, { allowTrailingComma: true });
  if (errors.length > 0 || typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Cannot edit ${file}: it is not a valid OpenCode config object. Fix it, then retry; Toolkit never rewrites a config it cannot parse.`);
  }
  return value as Record<string, unknown>;
}

async function readRegular(file: string): Promise<string | undefined> {
  try {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`OpenCode config is not a regular file: ${file}`);
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function writeAtomic(file: string, text: string, createOnly: boolean): Promise<void> {
  const temporaryPath = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(temporaryPath, text, { encoding: "utf8", flag: "wx" });
    if (createOnly && await lstat(file).then(() => true, () => false)) throw new Error(`OpenCode config appeared during the update: ${file}`);
    await rename(temporaryPath, file);
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}
