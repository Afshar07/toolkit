import { lstat, readdir, readFile } from "node:fs/promises";
import os from "node:os";
import * as path from "pathe";
import { initializeGitRegistry, inspectGitRegistry, RegistryGitError, updateGitRegistry, type IRegistryGitOptions } from "../registry/git.js";
import type { IPluginDefinition } from "./catalog.js";

export interface IPluginSourcePaths {
  root: string;
}

/** Plugin sources live beside, not inside, the agent registry: one Git checkout per plugin. */
export function resolvePluginSourcePaths(name: string, homeDirectory = os.homedir()): IPluginSourcePaths {
  return { root: path.resolve(homeDirectory, ".toolkit", "plugins", name) };
}

export interface IPluginSource {
  name: string;
  root: string;
  /** Commit of the checkout; the version recorded in ownership state. */
  commit: string;
  /** Relative POSIX path to LF text content. */
  files: Record<string, string>;
}

export interface IPreparedPluginSource {
  source: IPluginSource;
  action: "initialized" | "updated" | "existing";
  warning?: string;
}

export class PluginSourceError extends Error {}

export async function pluginSourceExists(paths: IPluginSourcePaths): Promise<boolean> {
  try {
    const stat = await lstat(paths.root);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new PluginSourceError(`Plugin source path exists but is not a safe directory: ${paths.root}`);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** Read and validate the files a checkout provides, without contacting a remote. */
export async function readPluginCheckout(definition: IPluginDefinition, root: string, commit: string): Promise<IPluginSource> {
  const files: Record<string, string> = {};
  for (const entry of definition.include) await collect(root, entry, files);
  for (const required of definition.required) {
    if (!Object.hasOwn(files, required)) throw new PluginSourceError(`Invalid ${definition.name} plugin source: ${required} is missing.`);
  }
  return { name: definition.name, root, commit, files };
}

/** Local and offline: reads the existing machine checkout only. Undefined when it was never fetched. */
export async function resolveOfflinePluginSource(definition: IPluginDefinition, paths = resolvePluginSourcePaths(definition.name)): Promise<IPluginSource | undefined> {
  if (!await pluginSourceExists(paths)) return undefined;
  const info = await inspectGitRegistry(paths.root);
  return await readPluginCheckout(definition, paths.root, info.commit);
}

/**
 * Initialize or fast-forward the machine checkout. There is no bundled fallback for a plugin:
 * a first fetch that fails is an error. A valid existing checkout stays usable, with a warning,
 * when only the remote is unreachable; a dirty or diverged one never is.
 */
export async function preparePluginSource(
  definition: IPluginDefinition,
  paths = resolvePluginSourcePaths(definition.name),
  options: IRegistryGitOptions = {},
): Promise<IPreparedPluginSource> {
  const gitOptions: IRegistryGitOptions = { remote: definition.remote, sparsePaths: definition.sparsePaths, ...options };
  if (await pluginSourceExists(paths)) {
    let before;
    try {
      before = await inspectGitRegistry(paths.root, gitOptions);
    } catch (error) {
      const existing = await resolveOfflinePluginSource(definition, paths);
      return { source: existing!, action: "existing", warning: `Could not inspect or refresh the ${definition.name} source: ${errorMessage(error)}` };
    }
    if (!before.clean) throw new PluginSourceError(`The ${definition.name} source at ${paths.root} has local modifications; refusing to update or use it automatically.`);
    try {
      await updateGitRegistry(paths.root, gitOptions);
      const after = await inspectGitRegistry(paths.root, gitOptions);
      return { source: await readPluginCheckout(definition, paths.root, after.commit), action: "updated" };
    } catch (error) {
      if (error instanceof RegistryGitError && (error.kind === "dirty" || error.kind === "diverged")) throw error;
      return {
        source: await readPluginCheckout(definition, paths.root, before.commit),
        action: "existing",
        warning: `Could not refresh the ${definition.name} source: ${errorMessage(error)}`,
      };
    }
  }
  await initializeGitRegistry(paths.root, async (checkoutRoot) => {
    await readPluginCheckout(definition, checkoutRoot, "pending");
  }, gitOptions);
  const info = await inspectGitRegistry(paths.root, gitOptions);
  return { source: await readPluginCheckout(definition, paths.root, info.commit), action: "initialized" };
}

async function collect(root: string, relative: string, files: Record<string, string>): Promise<void> {
  const absolute = path.join(root, relative);
  let stat;
  try {
    stat = await lstat(absolute);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  if (stat.isSymbolicLink()) throw new PluginSourceError(`Plugin source contains a symbolic link: ${relative}`);
  if (stat.isDirectory()) {
    for (const child of (await readdir(absolute)).sort()) await collect(root, `${relative}/${child}`, files);
  } else if (stat.isFile()) {
    files[relative] = normalizeLineEndings(await readFile(absolute, "utf8"));
  }
}

function normalizeLineEndings(content: string): string {
  return content.replace(/\r\n/g, "\n");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Git failed";
}
