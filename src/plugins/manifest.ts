import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import * as path from "pathe";
import { assertSafeTargetDirectory, resolveAgentTarget, type AgentTarget } from "../agents/target.js";

export interface IInstalledPluginRecord {
  source: "toolkit";
  /** Commit of the machine source the files came from. */
  version: string;
  /** SHA-256 of every file Toolkit wrote, keyed by path relative to the plugin directory. */
  files: Record<string, string>;
  /** The config entry Toolkit added, when it did. */
  config?: { file: string; spec: string };
}

export interface IPluginOwnershipManifest {
  schemaVersion: 1;
  target: "opencode";
  installed: Record<string, IInstalledPluginRecord>;
}

export const pluginManifestRelativePath = ".toolkit/plugins.json";

export function emptyPluginManifest(): IPluginOwnershipManifest {
  return { schemaVersion: 1, target: "opencode", installed: {} };
}

export async function readPluginManifest(target: AgentTarget): Promise<IPluginOwnershipManifest> {
  const manifestPath = path.join(resolveAgentTarget(target).root, pluginManifestRelativePath);
  await assertSafeTargetDirectory(target, path.dirname(manifestPath));
  let source: string;
  try {
    const stat = await lstat(manifestPath);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Plugin ownership manifest is not a regular file: ${manifestPath}`);
    source = await readFile(manifestPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyPluginManifest();
    throw error;
  }
  let value: unknown;
  try { value = JSON.parse(source); }
  catch { throw new Error(`Invalid plugin ownership manifest ${manifestPath}: invalid JSON`); }
  assertPluginManifest(value, manifestPath);
  return value;
}

export async function writePluginManifest(target: AgentTarget, manifest: IPluginOwnershipManifest): Promise<void> {
  assertPluginManifest(manifest);
  const manifestPath = path.join(resolveAgentTarget(target).root, pluginManifestRelativePath);
  const directory = path.dirname(manifestPath);
  await assertSafeTargetDirectory(target, directory);
  await mkdir(directory, { recursive: true });
  const temporaryPath = `${manifestPath}.${process.pid}.tmp`;
  try {
    await writeFile(temporaryPath, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    await rename(temporaryPath, manifestPath);
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export function assertPluginManifest(value: unknown, filePath?: string): asserts value is IPluginOwnershipManifest {
  const prefix = filePath ? `Invalid plugin ownership manifest ${filePath}` : "Invalid plugin ownership manifest";
  if (!isRecord(value) || value.schemaVersion !== 1 || value.target !== "opencode") {
    throw new Error(`${prefix}: schemaVersion must be 1 and target must be opencode`);
  }
  if (!isRecord(value.installed) || !Object.entries(value.installed).every(([name, record]) => isPluginName(name) && isInstalledRecord(record))) {
    throw new Error(`${prefix}: installed must contain valid Toolkit ownership records`);
  }
}

function isInstalledRecord(value: unknown): value is IInstalledPluginRecord {
  if (!isRecord(value) || value.source !== "toolkit" || typeof value.version !== "string") return false;
  if (!isRecord(value.files)) return false;
  // Paths come from this file and are joined onto a directory: reject anything that could leave it.
  const filesValid = Object.entries(value.files).every(([file, hash]) => isSafeRelativePath(file) && /^[a-f0-9]{64}$/.test(String(hash)));
  if (!filesValid) return false;
  if (value.config === undefined) return true;
  return isRecord(value.config) && typeof value.config.file === "string" && typeof value.config.spec === "string";
}

function isSafeRelativePath(value: string): boolean {
  return value !== "" && !value.startsWith("/") && !/^[A-Za-z]:/.test(value) && !value.includes("\\") && value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

function isPluginName(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]*$/.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
