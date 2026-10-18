import { readFile, writeFile } from "node:fs/promises";
import * as path from "pathe";
import { afterEach, describe, expect, it } from "vitest";
import { ensurePluginEntry, hasPluginEntry } from "../../src/plugins/config.js";
import { cleanupPluginFixtures, temporaryDirectory } from "../helpers/plugin-remote.js";

afterEach(cleanupPluginFixtures);

const spec = "./.toolkit/plugins/context-inspector";

describe("OpenCode config entry", () => {
  it("creates opencode.jsonc when no config exists", async () => {
    const root = await temporaryDirectory();

    const result = await ensurePluginEntry(root, spec);

    expect(result).toEqual({ file: path.join(root, "opencode.jsonc"), outcome: "created" });
    expect(JSON.parse(await readFile(result.file, "utf8"))).toEqual({ plugins: [{ package: spec }] });
    await expect(hasPluginEntry(root, spec)).resolves.toBe(true);
  });

  it("adds to an existing plugins array and keeps comments and other entries", async () => {
    const root = await temporaryDirectory();
    const file = path.join(root, "opencode.jsonc");
    await writeFile(file, `{\n  // my model\n  "model": "x/y",\n  "plugins": [\n    "./mine", // keep me\n    { "package": "other", "options": { "a": 1 } }\n  ]\n}\n`);

    const result = await ensurePluginEntry(root, spec);

    expect(result.outcome).toBe("added");
    const text = await readFile(file, "utf8");
    expect(text).toContain("// my model");
    expect(text).toContain("// keep me");
    expect(text).toContain(`"options": { "a": 1 }`);
    expect(text).toContain(spec);
    await expect(hasPluginEntry(root, "./mine")).resolves.toBe(true);
  });

  it("creates the plugins array when the config has none", async () => {
    const root = await temporaryDirectory();
    const file = path.join(root, "opencode.jsonc");
    await writeFile(file, `{\n  // keep\n  "model": "x/y"\n}\n`);

    await ensurePluginEntry(root, spec);

    const text = await readFile(file, "utf8");
    expect(text).toContain("// keep");
    await expect(hasPluginEntry(root, spec)).resolves.toBe(true);
  });

  it("leaves an entry the user wrote exactly as it is", async () => {
    const root = await temporaryDirectory();
    const file = path.join(root, "opencode.jsonc");
    const original = `{ "plugins": [{ "package": "${spec}", "options": { "contextPaths": ["docs/**"] } }] }\n`;
    await writeFile(file, original);

    const result = await ensurePluginEntry(root, spec);

    expect(result.outcome).toBe("present");
    await expect(readFile(file, "utf8")).resolves.toBe(original);
  });

  it("edits opencode.json when that is the config in use", async () => {
    const root = await temporaryDirectory();
    await writeFile(path.join(root, "opencode.json"), `{ "plugins": [] }\n`);

    const result = await ensurePluginEntry(root, spec);

    expect(result.file).toBe(path.join(root, "opencode.json"));
    await expect(hasPluginEntry(root, spec)).resolves.toBe(true);
  });

  it("never rewrites a config it cannot parse", async () => {
    const root = await temporaryDirectory();
    const file = path.join(root, "opencode.jsonc");
    await writeFile(file, `{ "plugins": [ `);

    await expect(ensurePluginEntry(root, spec)).rejects.toThrow("not a valid OpenCode config");
    await expect(readFile(file, "utf8")).resolves.toBe(`{ "plugins": [ `);
  });

  it("refuses a plugins value that is not an array", async () => {
    const root = await temporaryDirectory();
    await writeFile(path.join(root, "opencode.jsonc"), `{ "plugins": "nope" }\n`);

    await expect(ensurePluginEntry(root, spec)).rejects.toThrow("not an array");
  });

  it("reports false for a missing or unparseable config instead of throwing", async () => {
    const root = await temporaryDirectory();
    await expect(hasPluginEntry(root, spec)).resolves.toBe(false);
    await writeFile(path.join(root, "opencode.jsonc"), "{ broken");
    await expect(hasPluginEntry(root, spec)).resolves.toBe(false);
  });
});
