import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import * as path from "pathe";
import { afterEach, describe, expect, it } from "vitest";
import { resolveGlobalAgentTarget } from "../../src/agents/target.js";
import { readPluginManifest } from "../../src/plugins/manifest.js";
import { preparePluginSource, resolvePluginSourcePaths, type IPluginSource } from "../../src/plugins/source.js";
import { inspectPlugin, installPlugin, pluginDirectory, pluginSpec } from "../../src/plugins/sync.js";
import { cleanupPluginFixtures, createPluginRemote, temporaryDirectory } from "../helpers/plugin-remote.js";

afterEach(cleanupPluginFixtures);

const exists = (file: string) => access(file).then(() => true, () => false);

async function setup() {
  const fixture = await createPluginRemote();
  const home = await temporaryDirectory();
  const project = await temporaryDirectory("toolkit-project-");
  const paths = resolvePluginSourcePaths(fixture.definition.name, home);
  const fetch = async (): Promise<IPluginSource> => (await preparePluginSource(fixture.definition, paths)).source;
  return { fixture, project, fetch, directory: pluginDirectory(project, fixture.definition.name) };
}

describe("plugin installation", { timeout: 30_000 }, () => {
  it("installs the files, a relative config entry, a gitignore line and ownership", async () => {
    const { fixture, project, fetch, directory } = await setup();
    const source = await fetch();

    const result = await installPlugin(project, fixture.definition, source, { configure: true });

    expect(result.conflicts).toEqual([]);
    expect(result.written.sort()).toEqual(["index.ts", "src/rpc.ts", "src/tui/index.tsx", "tui.ts"]);
    await expect(readFile(path.join(directory, "src/tui/index.tsx"), "utf8")).resolves.toBe("export const tui = 1;\n");
    expect(await exists(path.join(directory, "package.json"))).toBe(false);
    expect(directory).toBe(path.join(project, ".toolkit/plugins/context-inspector"));
    expect(result.config?.outcome).toBe("created");
    expect(JSON.parse(await readFile(path.join(project, "opencode.jsonc"), "utf8"))).toEqual({ plugins: [{ package: "./.toolkit/plugins/context-inspector" }] });
    await expect(readFile(path.join(project, ".gitignore"), "utf8")).resolves.toBe(".opencode/context-inspector\n");
    const record = (await readPluginManifest(project)).installed["context-inspector"];
    expect(record?.version).toBe(source.commit);
    expect(Object.keys(record!.files).sort()).toEqual(Object.keys(source.files).sort());
    expect(record?.config).toEqual({ file: "opencode.jsonc", spec: "./.toolkit/plugins/context-inspector" });
  });

  it("is idempotent", async () => {
    const { fixture, project, fetch } = await setup();
    const source = await fetch();
    await installPlugin(project, fixture.definition, source, { configure: true });
    const config = await readFile(path.join(project, "opencode.jsonc"), "utf8");

    const again = await installPlugin(project, fixture.definition, source, { configure: true });

    expect(again.written).toEqual([]);
    expect(again.current.length).toBe(4);
    expect(again.config?.outcome).toBe("present");
    expect(again.gitignore).toEqual([]);
    await expect(readFile(path.join(project, "opencode.jsonc"), "utf8")).resolves.toBe(config);
    expect((await inspectPlugin(project, fixture.definition, source)).state).toBe("current");
  });

  it("appends to an existing gitignore without duplicating the entry", async () => {
    const { fixture, project, fetch } = await setup();
    await writeFile(path.join(project, ".gitignore"), "node_modules");

    await installPlugin(project, fixture.definition, await fetch(), { configure: true });

    await expect(readFile(path.join(project, ".gitignore"), "utf8")).resolves.toBe("node_modules\n.opencode/context-inspector\n");
  });

  it("updates unmodified files, adds new ones and removes owned files the source dropped", async () => {
    const { fixture, project, fetch, directory } = await setup();
    await installPlugin(project, fixture.definition, await fetch(), { configure: true });
    await fixture.publish({ "src/rpc.ts": "export const rpc = 2;\n", "src/added.ts": "export const a = 1;\n", "src/tui/index.tsx": null });
    const next = await fetch();
    expect((await inspectPlugin(project, fixture.definition, next)).state).toBe("update-available");

    const result = await installPlugin(project, fixture.definition, next, { configure: false });

    expect(result.written.sort()).toEqual(["src/added.ts", "src/rpc.ts"]);
    expect(result.removed).toEqual(["src/tui/index.tsx"]);
    await expect(readFile(path.join(directory, "src/rpc.ts"), "utf8")).resolves.toBe("export const rpc = 2;\n");
    expect(await exists(path.join(directory, "src/tui/index.tsx"))).toBe(false);
    expect((await inspectPlugin(project, fixture.definition, next)).state).toBe("current");
    expect((await readPluginManifest(project)).installed["context-inspector"]?.version).toBe(next.commit);
  });

  it("update leaves the OpenCode config alone", async () => {
    const { fixture, project, fetch } = await setup();
    await installPlugin(project, fixture.definition, await fetch(), { configure: true });
    await writeFile(path.join(project, "opencode.jsonc"), `{ "model": "x/y" }\n`);
    await fixture.publish({ "src/rpc.ts": "export const rpc = 2;\n" });

    const result = await installPlugin(project, fixture.definition, await fetch(), { configure: false });

    expect(result.config).toBeUndefined();
    await expect(readFile(path.join(project, "opencode.jsonc"), "utf8")).resolves.toBe(`{ "model": "x/y" }\n`);
    expect((await inspectPlugin(project, fixture.definition, await fetch())).configured).toBe(false);
  });

  it("writes nothing when a managed file was edited locally", async () => {
    const { fixture, project, fetch, directory } = await setup();
    await installPlugin(project, fixture.definition, await fetch(), { configure: true });
    await writeFile(path.join(directory, "src/rpc.ts"), "my edit\n");
    await fixture.publish({ "src/rpc.ts": "export const rpc = 2;\n", "tui.ts": "export default { tui: 2 };\n" });
    const next = await fetch();

    const status = await inspectPlugin(project, fixture.definition, next);
    const result = await installPlugin(project, fixture.definition, next, { configure: false });

    expect(status).toMatchObject({ state: "modified", conflicts: ["src/rpc.ts"] });
    expect(result.conflicts).toEqual(["src/rpc.ts"]);
    expect(result.written).toEqual([]);
    await expect(readFile(path.join(directory, "src/rpc.ts"), "utf8")).resolves.toBe("my edit\n");
    await expect(readFile(path.join(directory, "tui.ts"), "utf8")).resolves.toBe("export default { tui: true };\n");
  });

  it("keeps a locally edited file the source no longer provides, and writes nothing", async () => {
    const { fixture, project, fetch, directory } = await setup();
    await installPlugin(project, fixture.definition, await fetch(), { configure: true });
    await writeFile(path.join(directory, "src/tui/index.tsx"), "my edit\n");
    await fixture.publish({ "src/tui/index.tsx": null, "src/rpc.ts": "export const rpc = 2;\n" });

    const result = await installPlugin(project, fixture.definition, await fetch(), { configure: false });

    expect(result.conflicts).toEqual(["src/tui/index.tsx"]);
    await expect(readFile(path.join(directory, "src/rpc.ts"), "utf8")).resolves.toBe("export const rpc = 1;\n");
    await expect(readFile(path.join(directory, "src/tui/index.tsx"), "utf8")).resolves.toBe("my edit\n");
  });

  it("does not claim files that already exist without ownership", async () => {
    const { fixture, project, fetch, directory } = await setup();
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, "index.ts"), "someone else's file\n");
    const source = await fetch();

    expect((await inspectPlugin(project, fixture.definition, source)).state).toBe("unmanaged-collision");
    const result = await installPlugin(project, fixture.definition, source, { configure: true });

    expect(result.conflicts).toEqual(["index.ts"]);
    await expect(readFile(path.join(directory, "index.ts"), "utf8")).resolves.toBe("someone else's file\n");
    expect(await exists(path.join(project, "opencode.jsonc"))).toBe(false);
    expect(await exists(path.join(directory, "tui.ts"))).toBe(false);
    expect(Object.keys((await readPluginManifest(project)).installed)).toEqual([]);
  });

  it("adopts files that are byte-identical to the source", async () => {
    const { fixture, project, fetch, directory } = await setup();
    const source = await fetch();
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, "index.ts"), source.files["index.ts"]!);

    const result = await installPlugin(project, fixture.definition, source, { configure: true });

    expect(result.conflicts).toEqual([]);
    expect(result.current).toEqual(["index.ts"]);
  });

  it("restores deleted managed files and reports them as missing first", async () => {
    const { fixture, project, fetch, directory } = await setup();
    const source = await fetch();
    await installPlugin(project, fixture.definition, source, { configure: true });
    await rm(path.join(directory, "tui.ts"));

    expect((await inspectPlugin(project, fixture.definition, source)).state).toBe("missing");
    const result = await installPlugin(project, fixture.definition, source, { configure: false });

    expect(result.written).toEqual(["tui.ts"]);
    expect((await inspectPlugin(project, fixture.definition, source)).state).toBe("current");
  });

  it("reports status offline from ownership alone when the source was never fetched", async () => {
    const { fixture, project, fetch, directory } = await setup();
    await installPlugin(project, fixture.definition, await fetch(), { configure: true });

    expect(await inspectPlugin(project, fixture.definition, undefined)).toMatchObject({ state: "current", configured: true });
    await writeFile(path.join(directory, "src/rpc.ts"), "edited\n");
    expect(await inspectPlugin(project, fixture.definition, undefined)).toMatchObject({ state: "modified", conflicts: ["src/rpc.ts"] });
  });

  it("reports a plugin that was never installed", async () => {
    const { fixture, project } = await setup();
    expect(await inspectPlugin(project, fixture.definition, undefined)).toMatchObject({ state: "not-installed", configured: false });
  });
});

describe("global scope", { timeout: 30_000 }, () => {
  it("installs under the OpenCode config root with an absolute entry and no gitignore", async () => {
    const fixture = await createPluginRemote();
    const config = await temporaryDirectory("toolkit-config-");
    const target = { ...resolveGlobalAgentTarget(), root: config };
    const paths = resolvePluginSourcePaths(fixture.definition.name, await temporaryDirectory());
    const source = (await preparePluginSource(fixture.definition, paths)).source;

    const result = await installPlugin(target, fixture.definition, source, { configure: true });

    const directory = path.join(config, ".toolkit/plugins/context-inspector");
    expect(pluginSpec(target, "context-inspector")).toBe(directory);
    expect(JSON.parse(await readFile(path.join(config, "opencode.jsonc"), "utf8"))).toEqual({ plugins: [{ package: directory }] });
    expect(result.gitignore).toEqual([]);
    expect(await exists(path.join(config, ".gitignore"))).toBe(false);
    expect((await readPluginManifest(target)).installed["context-inspector"]).toBeDefined();
    expect((await inspectPlugin(target, fixture.definition, source)).state).toBe("current");
  });

  it("keeps global and project ownership separate", async () => {
    const fixture = await createPluginRemote();
    const config = await temporaryDirectory("toolkit-config-");
    const project = await temporaryDirectory("toolkit-project-");
    const paths = resolvePluginSourcePaths(fixture.definition.name, await temporaryDirectory());
    const source = (await preparePluginSource(fixture.definition, paths)).source;

    await installPlugin({ scope: "global", root: config }, fixture.definition, source, { configure: true });

    expect(Object.keys((await readPluginManifest(project)).installed)).toEqual([]);
    expect((await inspectPlugin(project, fixture.definition, source)).state).toBe("not-installed");
  });
});
