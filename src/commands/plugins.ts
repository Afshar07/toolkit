import { defineCommand } from "citty";
import * as prompts from "@clack/prompts";
import { resolveAgentTarget, resolveGlobalAgentTarget, type IAgentTarget } from "../agents/target.js";
import { getPluginDefinition, pluginNames, type IPluginDefinition } from "../plugins/catalog.js";
import { readPluginManifest } from "../plugins/manifest.js";
import { preparePluginSource, resolveOfflinePluginSource, resolvePluginSourcePaths, type IPluginSource, type IPluginSourcePaths } from "../plugins/source.js";
import { inspectPlugin, installPlugin, pluginDirectory, type IInstallPluginResult, type IPluginStatus } from "../plugins/sync.js";

export const pluginsCommand = defineCommand({
  meta: { name: "plugins", description: "Install and update OpenCode plugins that Toolkit distributes" },
  subCommands: {
    status: defineCommand({
      meta: { name: "status", description: "Show plugin state without contacting a remote" },
      args: { name: nameArg(false), destination: destinationOption(), global: globalArg() },
      async run({ args, rawArgs }) {
        const target = resolveTarget(args.destination, args.global === true, rawArgs);
        console.log(`Target: ${targetLabel(target)}`);
        for (const definition of await selectDefinitions(target, args.name, false)) {
          const source = await resolveOfflinePluginSource(definition);
          if (!source) console.warn(`${definition.name}: source not fetched yet; run \`toolkit plugins ${installCommand(target, definition.name)}\`.`);
          printStatus(await inspectPlugin(target, definition, source));
        }
      },
    }),
    install: defineCommand({
      meta: { name: "install", description: "Fetch a plugin, copy it into the target and add it to the OpenCode config" },
      args: { name: nameArg(true), destination: destinationOption(), global: globalArg() },
      async run({ args, rawArgs }) {
        const target = resolveTarget(args.destination, args.global === true, rawArgs);
        const definition = getPluginDefinition(String(args.name));
        const source = await fetchSource(definition);
        const result = await installPlugin(target, definition, source, { configure: true });
        printResult(definition, target, result);
        if (result.conflicts.length) process.exitCode = 1;
        else console.log("\nRestart OpenCode to load the plugin.");
      },
    }),
    update: defineCommand({
      meta: { name: "update", description: "Refresh installed plugins; the OpenCode config is not touched" },
      args: { name: nameArg(false), destination: destinationOption(), global: globalArg() },
      async run({ args, rawArgs }) {
        const target = resolveTarget(args.destination, args.global === true, rawArgs);
        console.log(`Target: ${targetLabel(target)}`);
        const definitions = await selectDefinitions(target, args.name, true);
        if (!definitions.length) { console.log("No Toolkit plugins are installed here."); return; }
        for (const definition of definitions) {
          const source = await fetchSource(definition);
          const result = await installPlugin(target, definition, source, { configure: false });
          printResult(definition, target, result);
          if (result.conflicts.length) process.exitCode = 1;
        }
      },
    }),
  },
});

export interface IOfferPluginOptions {
  definitions?: readonly IPluginDefinition[];
  /** Home directory holding the machine plugin sources. */
  sourceHome?: string;
  globalTarget?: IAgentTarget;
}

/**
 * Interactive follow-up of `context init`: offers each catalog plugin that is not yet installed in
 * the workspace. Declining is the default, and a failed install never fails the init that came before it.
 */
export async function offerPluginInstall(destination: string, options: IOfferPluginOptions = {}): Promise<void> {
  const project = resolveAgentTarget(destination);
  for (const definition of options.definitions ?? pluginNames().map(getPluginDefinition)) {
    try {
      if ((await readPluginManifest(project)).installed[definition.name]) continue;
      const choice = await prompts.select({
        message: `Install the ${definition.name} plugin? ${definition.description}.`,
        initialValue: "skip",
        options: [
          { value: "skip", label: "Not now", hint: `later: toolkit plugins install ${definition.name}` },
          { value: "project", label: "This workspace", hint: "copied under .toolkit/plugins, listed in opencode.jsonc" },
          { value: "global", label: "All workspaces", hint: "installed in the global OpenCode config" },
        ],
      });
      if (choice !== "project" && choice !== "global") continue;
      const target = choice === "global" ? (options.globalTarget ?? resolveGlobalAgentTarget()) : project;
      const source = await fetchSource(definition, options.sourceHome === undefined ? undefined : resolvePluginSourcePaths(definition.name, options.sourceHome));
      const result = await installPlugin(target, definition, source, { configure: true });
      printResult(definition, target, result);
      if (!result.conflicts.length) console.log("Restart OpenCode to load the plugin.");
    } catch (error) {
      prompts.log.warn(`Could not install ${definition.name}: ${error instanceof Error ? error.message : "unknown error"}. Run \`toolkit plugins install ${definition.name}\` to retry.`);
    }
  }
}

async function fetchSource(definition: IPluginDefinition, paths?: IPluginSourcePaths): Promise<IPluginSource> {
  console.log(`Updating the ${definition.name} source...`);
  const prepared = await preparePluginSource(definition, paths);
  if (prepared.warning) console.warn(`⚠ ${prepared.warning}`);
  if (prepared.action === "existing") console.warn(`Using the existing local source at ${prepared.source.commit.slice(0, 8)}.`);
  else console.log(`✓ Source ${prepared.action} at ${prepared.source.commit.slice(0, 8)}`);
  return prepared.source;
}

/** With a name: that plugin. Without: every plugin installed here (`installedOnly`), or the whole catalog. */
async function selectDefinitions(target: IAgentTarget, name: unknown, installedOnly: boolean): Promise<IPluginDefinition[]> {
  if (typeof name === "string") return [getPluginDefinition(name)];
  const names = installedOnly ? Object.keys((await readPluginManifest(target)).installed).sort() : pluginNames();
  return names.map(getPluginDefinition);
}

function printStatus(status: IPluginStatus): void {
  const marker = status.state === "current" ? "✓" : status.state === "update-available" || status.state === "missing" || status.state === "not-installed" ? "↑" : "⚠";
  const version = status.installedVersion ? ` (${status.installedVersion.slice(0, 8)}${status.availableVersion && status.availableVersion !== status.installedVersion ? ` → ${status.availableVersion.slice(0, 8)}` : ""})` : "";
  console.log(`${marker} ${status.name.padEnd(22)} ${stateLabel(status.state)}${version}`);
  if (status.state !== "not-installed" && status.state !== "unmanaged-collision") console.log(`    config: ${status.configured ? `listed as ${status.spec}` : `not listed; run \`toolkit plugins install ${status.name}\``}`);
  for (const file of status.conflicts) console.log(`    locally modified: ${file}`);
}

function printResult(definition: IPluginDefinition, target: IAgentTarget, result: IInstallPluginResult): void {
  console.log(`\n${definition.name} -> ${pluginDirectory(target, definition.name)}`);
  for (const file of result.written) console.log(`+ ${file}`);
  for (const file of result.removed) console.log(`- ${file}`);
  if (result.conflicts.length) {
    for (const file of result.conflicts) console.warn(`⚠ ${file} preserved because Toolkit cannot prove it owns the current content`);
    console.warn("Nothing was written. Move or restore the listed files, then retry.");
    return;
  }
  if (!result.written.length && !result.removed.length) console.log("No file changes were needed.");
  if (result.config) console.log(`${result.config.outcome === "present" ? "•" : "+"} config ${result.config.outcome}: ${result.config.file}`);
  for (const entry of result.gitignore) console.log(`+ .gitignore: ${entry}`);
}

function stateLabel(state: IPluginStatus["state"]): string {
  return ({
    current: "current",
    "update-available": "update available",
    missing: "files missing (managed)",
    modified: "locally modified",
    "not-installed": "not installed",
    "unmanaged-collision": "files exist; not managed",
  } as const)[state];
}

function installCommand(target: IAgentTarget, name: string): string {
  return `install ${name}${target.scope === "global" ? " --global" : ""}`;
}

function targetLabel(target: IAgentTarget): string {
  return `${target.scope} (${target.root})`;
}

function nameArg(required: boolean) { return { type: "positional" as const, description: `Plugin name (${pluginNames().join(", ")})`, required }; }
function destinationOption() { return { type: "string" as const, description: "Project directory" }; }
function globalArg() { return { type: "boolean" as const, description: "Use the global OpenCode config instead of a project" }; }

function resolveTarget(value: unknown, global: boolean, rawArgs: string[]): IAgentTarget {
  if (global && (value !== undefined || rawArgs.some((arg) => arg === "--destination" || arg.startsWith("--destination=")))) {
    throw new Error("--global and --destination are mutually exclusive.");
  }
  return global ? resolveGlobalAgentTarget() : resolveAgentTarget(typeof value === "string" ? value : process.cwd());
}
