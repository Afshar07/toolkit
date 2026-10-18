/** A plugin Toolkit knows how to fetch from Git and install for OpenCode. */
export interface IPluginDefinition {
  name: string;
  description: string;
  remote: string;
  /** Sparse-checkout entries for the machine cache. A leading `/` is a literal pattern; a bare name selects a directory. */
  sparsePaths: readonly string[];
  /** Files and directories (relative to the repository root) copied into a target. */
  include: readonly string[];
  /** Files that must exist in the checkout for it to be a valid plugin. */
  required: readonly string[];
  /** Project-relative paths the plugin writes at runtime; added to a project's `.gitignore`. */
  gitignore: readonly string[];
}

export const pluginCatalog: Readonly<Record<string, IPluginDefinition>> = {
  "context-inspector": {
    name: "context-inspector",
    description: "Records which project-context files an agent reads and shows the coverage in the OpenCode TUI",
    remote: "git@github.com:Afshar07/oc-context-inspector.git",
    sparsePaths: ["/index.ts", "/tui.ts", "/src/"],
    include: ["index.ts", "tui.ts", "src"],
    required: ["index.ts", "tui.ts"],
    gitignore: [".opencode/context-inspector"],
  },
};

export function pluginNames(): string[] {
  return Object.keys(pluginCatalog).sort();
}

export function getPluginDefinition(name: string): IPluginDefinition {
  if (!Object.hasOwn(pluginCatalog, name)) {
    throw new Error(`Unknown plugin: ${name}. Available: ${pluginNames().join(", ")}`);
  }
  return pluginCatalog[name]!;
}
