// `eyeshine ui --from <dir|zip>`: review the runs of a CI artifact locally. Updates write baselines into the local
// checkout; the artifact itself is only read.
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

export interface FromSource {
  /** Absolute directory that contains `runs/` (use it as the UI's output directory). */
  outputDir: string;
  kind: "directory" | "zip";
  /** Removes temporary files (zip extraction); no-op for directories. */
  cleanup: () => Promise<void>;
}

export interface FromOptions {
  /** Directory for temporary extraction (e.g. os.tmpdir()). */
  tempRoot: string;
  /** ZIP reader (core/zip readZip); entry names are already safe relative paths. */
  unzip: (archive: Uint8Array) => Array<{ name: string; data: Uint8Array }>;
  /** Maximum archive size in bytes. Default 1 GiB. */
  maxArchiveBytes?: number;
}

/** True when `error` is a Node.js ENOENT ("no such file or directory") failure. */
function isEnoent(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/** True when `path` exists and is a directory. */
async function isDir(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** True when `data` starts with the ZIP local file header magic ("PK\x03\x04"). */
function hasZipMagic(data: Uint8Array): boolean {
  return data.length >= 4 && data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04;
}

/**
 * The directory under `base` that holds eyeshine runs: the first of `base`, `base/.eyeshine` and each immediate
 * subdirectory of `base` in alphabetical order (artifacts are often downloaded into a folder named after them), that
 * contains a `runs` directory; then the same check on `<subdirectory>/.eyeshine`. null when none does.
 */
export async function findOutputDir(base: string): Promise<string | null> {
  const candidates = [base, join(base, ".eyeshine")];
  let names: string[];
  try {
    const dirents = await readdir(base, { withFileTypes: true });
    names = dirents
      .filter((dirent) => dirent.isDirectory())
      .map((dirent) => dirent.name)
      .sort();
  } catch {
    names = [];
  }
  for (const name of names) {
    if (name === ".eyeshine") continue; // already tried as `base/.eyeshine`
    candidates.push(join(base, name), join(base, name, ".eyeshine"));
  }
  for (const candidate of candidates) {
    if (await isDir(join(candidate, "runs"))) return candidate;
  }
  return null;
}

/**
 * Resolves `--from <path>` (relative to `cwd`):
 * - missing → `Error("--from: <path> does not exist")`
 * - a directory → `{ outputDir: findOutputDir(abs), kind: "directory", cleanup: no-op }`;
 *   no runs → `Error("--from: no eyeshine runs in <path> (expected a runs/ directory)")`
 * - a file larger than maxArchiveBytes → `Error("--from: <path> is larger than <n> bytes")`
 * - a file whose first 4 bytes are not "PK\x03\x04" → `Error("--from: <path> is not a directory or a ZIP archive")`
 * - a ZIP: `dir = mkdtemp(join(tempRoot, "eyeshine-from-"))`; every entry is written to `resolve(dir, name)` (parent
 *   directories created) after checking that this path starts with `dir + sep` (else remove `dir` and throw
 *   `Error("--from: unsafe entry <name>")`); then `findOutputDir(dir)`; no runs → remove `dir` and throw the "no
 *   eyeshine runs" error; errors from `unzip` → remove `dir` and rethrow. cleanup = `rm(dir, { recursive: true,
 *   force: true })`.
 */
export async function prepareFrom(path: string, cwd: string, options: FromOptions): Promise<FromSource> {
  const abs = resolve(cwd, path);
  const stats = await stat(abs).catch((error: unknown) => {
    if (isEnoent(error)) {
      throw new Error(`--from: ${path} does not exist`);
    }
    throw error;
  });
  if (stats.isDirectory()) {
    const outputDir = await findOutputDir(abs);
    if (outputDir === null) {
      throw new Error(`--from: no eyeshine runs in ${path} (expected a runs/ directory)`);
    }
    return { outputDir, kind: "directory", cleanup: async () => {} };
  }
  const maxBytes = options.maxArchiveBytes ?? 1024 ** 3;
  if (stats.size > maxBytes) {
    throw new Error(`--from: ${path} is larger than ${maxBytes} bytes`);
  }
  const data = await readFile(abs);
  if (!hasZipMagic(data)) {
    throw new Error(`--from: ${path} is not a directory or a ZIP archive`);
  }
  const dir = await mkdtemp(join(options.tempRoot, "eyeshine-from-"));
  try {
    const entries = options.unzip(data);
    for (const entry of entries) {
      const target = resolve(dir, entry.name);
      if (!target.startsWith(dir + sep)) {
        throw new Error(`--from: unsafe entry ${entry.name}`);
      }
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, entry.data);
    }
    const outputDir = await findOutputDir(dir);
    if (outputDir === null) {
      throw new Error(`--from: no eyeshine runs in ${path} (expected a runs/ directory)`);
    }
    return { outputDir, kind: "zip", cleanup: () => rm(dir, { recursive: true, force: true }) };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
