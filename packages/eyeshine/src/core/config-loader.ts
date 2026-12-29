// Finds and loads `eyeshine.config.*`.
import { existsSync, readFileSync, statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { createJiti } from "jiti";
import { ZodError } from "zod";
import { type EyeshineConfig, type ResolvedConfig, resolveConfig } from "./schema/config";

/** Candidate file names, in priority order. */
export const CONFIG_FILE_NAMES = [
  "eyeshine.config.ts",
  "eyeshine.config.mts",
  "eyeshine.config.js",
  "eyeshine.config.mjs",
  "eyeshine.config.json",
] as const;

export interface LoadedConfig {
  config: ResolvedConfig;
  /** Absolute path of the loaded file; null when no file was found (defaults only). */
  file: string | null;
  /** Directory every relative path of the config is resolved against: the config file's directory, else `cwd`. */
  rootDir: string;
}

export interface LoadConfigOptions {
  /** Directory to start searching from. Default `process.cwd()`. */
  cwd?: string;
  /** Explicit config file (absolute, or relative to `cwd`). When given, no search happens and it must exist. */
  configFile?: string;
  /** Values merged over the file's config before validation (see mergeConfig). */
  overrides?: EyeshineConfig;
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** Checks CONFIG_FILE_NAMES in `dir`, then walks up until a `.git` entry or the file-system root. */
async function searchDir(dir: string): Promise<string | null> {
  for (const name of CONFIG_FILE_NAMES) {
    const candidate = join(dir, name);
    if (await isFile(candidate)) {
      return candidate;
    }
  }
  if (await exists(join(dir, ".git"))) {
    return null;
  }
  const parent = dirname(dir);
  return parent === dir ? null : searchDir(parent);
}

/**
 * Locates the config file.
 * - With `configFile`: returns its absolute path (resolved against `cwd`), or throws an Error mentioning the path when
 *   it does not exist.
 * - Otherwise checks every name of CONFIG_FILE_NAMES in `cwd`, then in each parent directory. The search stops after
 *   checking a directory that contains a `.git` entry (repository root) or the file-system root.
 * Returns null when nothing is found.
 */
export async function findConfigFile(cwd: string, configFile?: string): Promise<string | null> {
  if (configFile !== undefined) {
    const path = resolve(cwd, configFile);
    if (!(await isFile(path))) {
      throw new Error(`Config file not found: ${path}`);
    }
    return path;
  }
  return searchDir(resolve(cwd));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Recursively merges two records: `override` wins, plain objects merge, everything else replaces. */
function deepMerge(base: unknown, override: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return override;
  }
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) {
      continue;
    }
    const current = result[key];
    result[key] = isPlainObject(current) && isPlainObject(value) ? deepMerge(current, value) : value;
  }
  return result;
}

/**
 * Deep-merges `override` into `base` and returns a new object (inputs untouched): plain objects are merged
 * recursively, every other value (arrays included) in `override` replaces the base value, `undefined` values in
 * `override` are ignored.
 */
export function mergeConfig(base: EyeshineConfig, override: EyeshineConfig): EyeshineConfig {
  return deepMerge(base, override) as EyeshineConfig;
}

/**
 * Loads, merges and validates the configuration.
 * - `.json` files are read with JSON.parse; `.ts/.mts/.js/.mjs` files are imported with jiti and may use
 *   `export default` (a `default` property is unwrapped) — `defineConfig` from this package is optional.
 * - The result is validated with `resolveConfig`. When validation fails, throws an Error whose message starts with
 *   `Invalid eyeshine config in <file or "overrides">:` followed by the zod issues (path and message of each).
 */
export async function loadConfig(options: LoadConfigOptions = {}): Promise<LoadedConfig> {
  const cwd = options.cwd ?? process.cwd();
  const file = await findConfigFile(cwd, options.configFile);

  let raw: unknown = {};
  if (file !== null) {
    if (extname(file) === ".json") {
      raw = JSON.parse(await readFile(file, "utf8"));
    } else {
      const jiti = createJiti(import.meta.url);
      const mod: unknown = await jiti.import(file);
      raw = unwrapModule(mod);
    }
  }

  return finishLoading(raw, file, cwd, options.overrides);
}

function unwrapModule(mod: unknown): unknown {
  return isPlainObject(mod) && "default" in mod ? mod.default : mod;
}

function finishLoading(
  raw: unknown,
  file: string | null,
  cwd: string,
  overrides: EyeshineConfig | undefined,
): LoadedConfig {
  const fileConfig = raw as EyeshineConfig;
  const merged = overrides !== undefined ? mergeConfig(fileConfig, overrides) : fileConfig;
  let config: ResolvedConfig;
  try {
    config = resolveConfig(merged);
  } catch (error) {
    if (error instanceof ZodError) {
      const issues = error.issues
        .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
        .join("\n");
      throw new Error(`Invalid eyeshine config in ${file ?? "overrides"}:\n${issues}`);
    }
    throw error;
  }
  return { config, file, rootDir: file === null ? resolve(cwd) : dirname(file) };
}

function isFileSync(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Synchronous version of findConfigFile (same rules). */
export function findConfigFileSync(cwd: string, configFile?: string): string | null {
  if (configFile !== undefined) {
    const path = resolve(cwd, configFile);
    if (!isFileSync(path)) throw new Error(`Config file not found: ${path}`);
    return path;
  }
  let dir = resolve(cwd);
  for (;;) {
    for (const name of CONFIG_FILE_NAMES) {
      const candidate = join(dir, name);
      if (isFileSync(candidate)) return candidate;
    }
    if (existsSync(join(dir, ".git"))) return null;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Synchronous version of loadConfig, for hooks that cannot await (e.g. Playwright's reporter `onBegin`).
 * TypeScript/JavaScript configs are loaded with jiti's synchronous require.
 */
export function loadConfigSync(options: LoadConfigOptions = {}): LoadedConfig {
  const cwd = options.cwd ?? process.cwd();
  const file = findConfigFileSync(cwd, options.configFile);
  let raw: unknown = {};
  if (file !== null) {
    raw =
      extname(file) === ".json"
        ? JSON.parse(readFileSync(file, "utf8"))
        : unwrapModule(createJiti(import.meta.url)(file));
  }
  return finishLoading(raw, file, cwd, options.overrides);
}
