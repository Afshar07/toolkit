import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import * as path from "pathe";
import { execa } from "execa";
import { pluginCatalog, type IPluginDefinition } from "../../src/plugins/catalog.js";

export interface IPluginRemote {
  remote: string;
  source: string;
  definition: IPluginDefinition;
  /** Commit a change to the remote's working copy and push it. */
  publish(files: Record<string, string | null>, message?: string): Promise<void>;
}

const temporaryDirectories: string[] = [];

export async function cleanupPluginFixtures(): Promise<void> {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
}

export async function temporaryDirectory(prefix = "toolkit-plugin-"): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

/** A local bare remote shaped like the context-inspector repository, plus files outside the sparse set. */
export async function createPluginRemote(initial: Record<string, string> = defaultFiles()): Promise<IPluginRemote> {
  const root = await temporaryDirectory();
  const remote = path.join(root, "remote.git");
  const source = path.join(root, "source");
  await execa("git", ["init", "--bare", "--initial-branch=main", remote]);
  await execa("git", ["init", "--initial-branch=main", source]);
  await git(source, ["config", "user.email", "test@example.test"]);
  await git(source, ["config", "user.name", "Test"]);
  await writeFiles(source, initial);
  await git(source, ["add", "."]);
  await git(source, ["commit", "-m", "initial"]);
  await git(source, ["remote", "add", "origin", remote]);
  await git(source, ["push", "-u", "origin", "main"]);
  return {
    remote,
    source,
    definition: { ...pluginCatalog["context-inspector"]!, remote },
    async publish(files, message = "update") {
      await writeFiles(source, files);
      await git(source, ["add", "-A"]);
      await git(source, ["commit", "-m", message]);
      await git(source, ["push"]);
    },
  };
}

export function defaultFiles(): Record<string, string> {
  return {
    "index.ts": "export default { server: true };\n",
    "tui.ts": "export default { tui: true };\n",
    "src/rpc.ts": "export const rpc = 1;\n",
    "src/tui/index.tsx": "export const tui = 1;\n",
    "package.json": "{ \"name\": \"not-copied\" }\n",
    "README.md": "not sparse\n",
  };
}

async function writeFiles(root: string, files: Record<string, string | null>): Promise<void> {
  for (const [file, content] of Object.entries(files)) {
    const absolute = path.join(root, file);
    if (content === null) { await rm(absolute, { force: true }); continue; }
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, content);
  }
}

async function git(cwd: string, args: string[]): Promise<void> {
  await execa("git", args, { cwd });
}
