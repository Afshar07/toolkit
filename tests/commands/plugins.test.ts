import { access, readFile } from "node:fs/promises";
import * as path from "pathe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const promptMocks = vi.hoisted(() => ({
  select: vi.fn(),
  log: { warn: vi.fn() },
}));

vi.mock("@clack/prompts", () => promptMocks);

import { offerPluginInstall } from "../../src/commands/plugins.js";
import { readPluginManifest } from "../../src/plugins/manifest.js";
import { cleanupPluginFixtures, createPluginRemote, temporaryDirectory } from "../helpers/plugin-remote.js";

vi.spyOn(console, "log").mockImplementation(() => undefined);
vi.spyOn(console, "warn").mockImplementation(() => undefined);

beforeEach(() => vi.clearAllMocks());
afterEach(cleanupPluginFixtures);

const exists = (file: string) => access(file).then(() => true, () => false);

describe("offering the plugin after context init", { timeout: 30_000 }, () => {
  it("installs nothing when the user declines", async () => {
    const fixture = await createPluginRemote();
    const project = await temporaryDirectory("toolkit-project-");
    promptMocks.select.mockResolvedValueOnce("skip");

    await offerPluginInstall(project, { definitions: [fixture.definition], sourceHome: await temporaryDirectory() });

    expect(promptMocks.select).toHaveBeenCalledTimes(1);
    expect(await exists(path.join(project, ".toolkit"))).toBe(false);
    expect(await exists(path.join(project, "opencode.jsonc"))).toBe(false);
  });

  it("treats a missing answer as declining", async () => {
    const fixture = await createPluginRemote();
    const project = await temporaryDirectory("toolkit-project-");

    await offerPluginInstall(project, { definitions: [fixture.definition], sourceHome: await temporaryDirectory() });

    expect(await exists(path.join(project, ".toolkit"))).toBe(false);
  });

  it("installs into the workspace when chosen", async () => {
    const fixture = await createPluginRemote();
    const project = await temporaryDirectory("toolkit-project-");
    promptMocks.select.mockResolvedValueOnce("project");

    await offerPluginInstall(project, { definitions: [fixture.definition], sourceHome: await temporaryDirectory() });

    await expect(readFile(path.join(project, ".toolkit/plugins/context-inspector/index.ts"), "utf8")).resolves.toContain("server");
    expect(JSON.parse(await readFile(path.join(project, "opencode.jsonc"), "utf8"))).toEqual({ plugins: [{ package: "./.toolkit/plugins/context-inspector" }] });
    expect(promptMocks.log.warn).not.toHaveBeenCalled();
  });

  it("installs into the global config when chosen, leaving the workspace untouched", async () => {
    const fixture = await createPluginRemote();
    const project = await temporaryDirectory("toolkit-project-");
    const config = await temporaryDirectory("toolkit-config-");
    promptMocks.select.mockResolvedValueOnce("global");

    await offerPluginInstall(project, { definitions: [fixture.definition], sourceHome: await temporaryDirectory(), globalTarget: { scope: "global", root: config } });

    expect(Object.keys((await readPluginManifest({ scope: "global", root: config })).installed)).toEqual(["context-inspector"]);
    expect(await exists(path.join(project, ".toolkit"))).toBe(false);
  });

  it("does not ask again once the plugin is installed in the workspace", async () => {
    const fixture = await createPluginRemote();
    const project = await temporaryDirectory("toolkit-project-");
    const options = { definitions: [fixture.definition], sourceHome: await temporaryDirectory() };
    promptMocks.select.mockResolvedValueOnce("project");
    await offerPluginInstall(project, options);
    promptMocks.select.mockClear();

    await offerPluginInstall(project, options);

    expect(promptMocks.select).not.toHaveBeenCalled();
  });

  it("warns instead of failing when the install cannot complete", async () => {
    const fixture = await createPluginRemote();
    const project = await temporaryDirectory("toolkit-project-");
    const home = await temporaryDirectory();
    promptMocks.select.mockResolvedValueOnce("project");

    await expect(offerPluginInstall(project, {
      definitions: [{ ...fixture.definition, remote: path.join(home, "missing.git") }],
      sourceHome: home,
    })).resolves.toBeUndefined();

    expect(promptMocks.log.warn).toHaveBeenCalledWith(expect.stringContaining("toolkit plugins install context-inspector"));
  });
});
