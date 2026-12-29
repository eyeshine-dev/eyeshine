import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildJsonSchemas, SCHEMA_FILES, schemaUrl, serializeSchema } from "./json-schema";

const SCHEMAS_DIR = join(import.meta.dirname, "../../../schemas");

describe("schemaUrl", () => {
  it("points to the npm package on jsDelivr", () => {
    expect(schemaUrl("config.schema.json")).toBe(
      "https://cdn.jsdelivr.net/npm/eyeshine/schemas/config.schema.json",
    );
  });
});

describe("buildJsonSchemas", () => {
  const schemas = buildJsonSchemas();

  it("builds the three schemas with ids and titles first", () => {
    expect(Object.keys(schemas).sort()).toEqual(["config", "manifest", "regions"]);
    expect(Object.keys(schemas.config).slice(0, 3)).toEqual(["$schema", "$id", "title"]);
    expect(schemas.config.$id).toBe(schemaUrl("config.schema.json"));
    expect(schemas.config.title).toBe("eyeshine configuration");
    expect(schemas.regions.title).toBe("eyeshine regions file");
    expect(schemas.manifest.title).toBe("eyeshine run manifest");
    expect(schemas.manifest.$id).toBe(schemaUrl("manifest.schema.json"));
  });

  it("describes what users write in the config (inputs, optional fields)", () => {
    const props = schemas.config.properties as Record<string, unknown>;
    expect(Object.keys(props)).toEqual(
      expect.arrayContaining([
        "baselinesDir",
        "regionsDir",
        "outputDir",
        "comparison",
        "stabilize",
        "ai",
        "fallback",
      ]),
    );
    expect(schemas.config.required ?? []).toEqual([]);
  });

  it("describes what eyeshine writes in manifests (outputs, required fields)", () => {
    expect(schemas.manifest.required).toEqual(
      expect.arrayContaining(["schemaVersion", "tool", "run", "checks", "summary"]),
    );
  });
});

describe("serializeSchema", () => {
  it("uses 2-space JSON with a trailing newline", () => {
    expect(serializeSchema({ a: 1 })).toBe('{\n  "a": 1\n}\n');
  });
});

describe("schema files", () => {
  const schemas = buildJsonSchemas();
  const update = process.env.UPDATE_SCHEMAS === "1";

  for (const [name, file] of Object.entries(SCHEMA_FILES) as [keyof typeof SCHEMA_FILES, string][]) {
    it(`${file} is up to date`, async () => {
      const path = join(SCHEMAS_DIR, file);
      const expected = serializeSchema(schemas[name]);
      if (update) {
        await mkdir(SCHEMAS_DIR, { recursive: true });
        await writeFile(path, expected);
      }
      if (!existsSync(path)) return;
      expect(await readFile(path, "utf8")).toBe(expected);
    });
  }
});
