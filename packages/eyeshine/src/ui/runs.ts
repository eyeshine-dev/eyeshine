// Run inbox of the review UI: lists finalised runs and loads their manifests.
import type { Dirent } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { runPaths } from "../core/run-store";
import { type RunManifest, RunManifestSchema } from "../core/schema/manifest";
import type { RunListItem } from "./types";

const RUN_ID = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/;

function isRunId(id: string): boolean {
  return RUN_ID.test(id);
}

/**
 * Summary row of a manifest: `{ id, runner, startedAt, finishedAt?, summary, ci? }` copied from `manifest.run` and
 * `manifest.summary` (optional keys only when present).
 */
export function toRunListItem(manifest: RunManifest): RunListItem {
  return {
    id: manifest.run.id,
    runner: manifest.run.runner,
    startedAt: manifest.run.startedAt,
    ...(manifest.run.finishedAt !== undefined ? { finishedAt: manifest.run.finishedAt } : {}),
    summary: manifest.summary,
    ...(manifest.run.ci !== undefined ? { ci: manifest.run.ci } : {}),
  };
}

/**
 * Run ids: letters, digits, ".", "_" and "-", 1–100 characters, not starting with "." (regex
 * `/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/`); define this check as a private helper in this file.
 *
 * Finalised runs, newest first: every directory of `runPaths(rootDir, outputDir).runs` whose name is a run id and
 * that contains a `manifest.json` valid for `RunManifestSchema`. Directories without a manifest or with an invalid
 * one (unparseable JSON or schema errors) are skipped silently. Order: `startedAt` descending, then `id` descending.
 * A missing runs directory yields [].
 */
export async function listRuns(rootDir: string, outputDir: string): Promise<RunListItem[]> {
  const dir = runPaths(rootDir, outputDir).runs;
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const items: RunListItem[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !isRunId(entry.name)) continue;
    try {
      const raw = await readFile(join(dir, entry.name, "manifest.json"), "utf8");
      items.push(toRunListItem(RunManifestSchema.parse(JSON.parse(raw))));
    } catch {
      // Missing, unparseable or invalid manifests are skipped silently.
    }
  }
  items.sort((a, b) => {
    if (a.startedAt !== b.startedAt) return a.startedAt < b.startedAt ? 1 : -1;
    if (a.id === b.id) return 0;
    return a.id < b.id ? 1 : -1;
  });
  return items;
}

/**
 * Manifest of the run `runId`, validated with `RunManifestSchema`, or null when the id is not a run id,
 * the run does not exist or its manifest is missing. Invalid manifests throw (ZodError / SyntaxError).
 */
export async function loadRun(
  rootDir: string,
  outputDir: string,
  runId: string,
): Promise<RunManifest | null> {
  if (!isRunId(runId)) return null;
  const manifestPath = join(runPaths(rootDir, outputDir).runs, runId, "manifest.json");
  let raw: string;
  try {
    raw = await readFile(manifestPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  return RunManifestSchema.parse(JSON.parse(raw));
}
