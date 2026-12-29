// JSON Schemas generated from the zod contracts (editor autocompletion, other languages, CI tools).
import { z } from "zod";
import { ConfigSchema } from "./config";
import { RunManifestSchema } from "./manifest";
import { RegionsFileSchema } from "./regions";

/** Public URL under which a schema file is published (npm package served by jsDelivr). */
export function schemaUrl(file: string): string {
  return `https://cdn.jsdelivr.net/npm/eyeshine/schemas/${file}`;
}

export type SchemaName = "config" | "regions" | "manifest";

/** File name of each schema inside `packages/eyeshine/schemas/`. */
export const SCHEMA_FILES: Readonly<Record<SchemaName, string>> = {
  config: "config.schema.json",
  regions: "regions.schema.json",
  manifest: "manifest.schema.json",
};

const TITLES: Record<SchemaName, string> = {
  config: "eyeshine configuration",
  regions: "eyeshine regions file",
  manifest: "eyeshine run manifest",
};

/** Generates one JSON Schema and rebuilds it with `$schema`, `$id`, `title` as the first keys. */
function buildOne(name: SchemaName, schema: z.ZodType, io: "input" | "output"): Record<string, unknown> {
  const generated = z.toJSONSchema(schema, { io }) as Record<string, unknown>;
  const { $schema, ...rest } = generated;
  // If zod emitted its own "$id" or "title", the ones built here must win.
  delete rest.$id;
  delete rest.title;
  return { $schema, $id: schemaUrl(SCHEMA_FILES[name]), title: TITLES[name], ...rest };
}

/**
 * Builds the JSON Schemas with zod's `z.toJSONSchema`:
 * - `config`: `ConfigSchema`, io "input" (what users write), title "eyeshine configuration";
 * - `regions`: `RegionsFileSchema`, io "input", title "eyeshine regions file";
 * - `manifest`: `RunManifestSchema`, io "output" (what eyeshine writes), title "eyeshine run manifest".
 * Each schema object gets `$id = schemaUrl(SCHEMA_FILES[name])` and `title`, placed right after `$schema`
 * (key order: "$schema", "$id", "title", then the rest as produced by zod).
 */
export function buildJsonSchemas(): Record<SchemaName, Record<string, unknown>> {
  return {
    config: buildOne("config", ConfigSchema, "input"),
    regions: buildOne("regions", RegionsFileSchema, "input"),
    manifest: buildOne("manifest", RunManifestSchema, "output"),
  };
}

/** Serialises a schema exactly as stored on disk: `JSON.stringify(schema, null, 2) + "\n"`. */
export function serializeSchema(schema: Record<string, unknown>): string {
  return `${JSON.stringify(schema, null, 2)}\n`;
}
