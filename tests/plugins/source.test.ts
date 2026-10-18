import { access, readFile, rm, writeFile } from "node:fs/promises";
import * as path from "pathe";
import { afterEach, describe, expect, it } from "vitest";
import { preparePluginSource, resolveOfflinePluginSource, resolvePluginSourcePaths } from "../../src/plugins/source.js";
import { cleanupPluginFixtures, createPluginRemote, temporaryDirectory } from "../helpers/plugin-remote.js";

afterEach(cleanupPluginFixtures);

describe("plugin source", { timeout: 30_000 }, () => {
  it("keeps each plugin's checkout beside, not inside, the agent registry", () => {
    expect(resolvePluginSourcePaths("context-inspector", "/home/example").root).toBe("/home/example/.toolkit/plugins/context-inspector");
  });

  it("fetches only the declared files, including root files", async () => {
    const fixture = await createPluginRemote();
    const paths = resolvePluginSourcePaths("context-inspector", await temporaryDirectory());

    const prepared = await preparePluginSource(fixture.definition, paths);

    expect(prepared.action).toBe("initialized");
    expect(Object.keys(prepared.source.files).sort()).toEqual(["index.ts", "src/rpc.ts", "src/tui/index.tsx", "tui.ts"]);
    expect(prepared.source.files["index.ts"]).toBe("export default { server: true };\n");
    await expect(access(path.join(paths.root, "package.json"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(access(path.join(paths.root, "README.md"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects a checkout that lacks a required file and leaves nothing behind", async () => {
    const fixture = await createPluginRemote({ "index.ts": "x\n", "src/a.ts": "x\n" });
    const paths = resolvePluginSourcePaths("context-inspector", await temporaryDirectory());

    await expect(preparePluginSource(fixture.definition, paths)).rejects.toThrow("tui.ts is missing");
    await expect(access(paths.root)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("fast-forwards a clean checkout and reports the new commit", async () => {
    const fixture = await createPluginRemote();
    const paths = resolvePluginSourcePaths("context-inspector", await temporaryDirectory());
    const first = await preparePluginSource(fixture.definition, paths);
    await fixture.publish({ "src/rpc.ts": "export const rpc = 2;\n", "src/new.ts": "export const n = 1;\n" });

    const second = await preparePluginSource(fixture.definition, paths);

    expect(second.action).toBe("updated");
    expect(second.source.commit).not.toBe(first.source.commit);
    expect(second.source.files["src/rpc.ts"]).toBe("export const rpc = 2;\n");
    expect(second.source.files["src/new.ts"]).toBeDefined();
  });

  it("keeps a valid checkout, with a warning, when the remote is unreachable", async () => {
    const fixture = await createPluginRemote();
    const paths = resolvePluginSourcePaths("context-inspector", await temporaryDirectory());
    const first = await preparePluginSource(fixture.definition, paths);

    await rm(fixture.remote, { recursive: true, force: true });
    const second = await preparePluginSource(fixture.definition, paths);

    expect(second.action).toBe("existing");
    expect(second.warning).toContain("Could not refresh");
    expect(second.source.commit).toBe(first.source.commit);
  });

  it("refuses a checkout with local modifications and leaves it untouched", async () => {
    const fixture = await createPluginRemote();
    const paths = resolvePluginSourcePaths("context-inspector", await temporaryDirectory());
    await preparePluginSource(fixture.definition, paths);
    await writeFile(path.join(paths.root, "index.ts"), "local edit\n");

    await expect(preparePluginSource(fixture.definition, paths)).rejects.toThrow("local modifications");
    await expect(readFile(path.join(paths.root, "index.ts"), "utf8")).resolves.toBe("local edit\n");
  });

  it("fails when the first fetch cannot reach the remote; there is no bundled fallback", async () => {
    const fixture = await createPluginRemote();
    const home = await temporaryDirectory();
    const paths = resolvePluginSourcePaths("context-inspector", home);

    await expect(preparePluginSource(fixture.definition, paths, { remote: path.join(home, "missing.git") })).rejects.toThrow();
    await expect(resolveOfflinePluginSource(fixture.definition, paths)).resolves.toBeUndefined();
  });

  it("resolves an existing checkout offline", async () => {
    const fixture = await createPluginRemote();
    const paths = resolvePluginSourcePaths("context-inspector", await temporaryDirectory());
    const prepared = await preparePluginSource(fixture.definition, paths);

    const offline = await resolveOfflinePluginSource(fixture.definition, paths);

    expect(offline?.commit).toBe(prepared.source.commit);
    expect(offline?.files).toEqual(prepared.source.files);
  });
});
