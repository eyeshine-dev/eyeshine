// Playwright reporter: starts the eyeshine run before the workers and finalises the manifest at the end.
// Usage: reporter: [["list"], ["eyeshine/playwright/reporter"]]
import { dirname } from "node:path";
import type { FullConfig, FullResult, Reporter } from "@playwright/test/reporter";
import { createRunId, detectCi } from "../core/ci";
import { type LoadedConfig, loadConfigSync } from "../core/config-loader";
import { formatRunSummary } from "../core/messages";
import { beginRunSync, finalizeRun } from "../core/run-store";
import { VERSION } from "../version";

export interface EyeshineReporterOptions {
  /** Explicit eyeshine config file (default: searched from the Playwright config directory). */
  configFile?: string;
  /** Print the run summary (default true). */
  summary?: boolean;
}

class EyeshineReporter implements Reporter {
  private loaded: LoadedConfig | undefined;

  constructor(private readonly options: EyeshineReporterOptions = {}) {}

  onBegin(config: FullConfig): void {
    // Must stay synchronous: Playwright does not await onBegin and workers start right after it.
    const cwd = config.configFile ? dirname(config.configFile) : process.cwd();
    this.loaded = loadConfigSync({
      cwd,
      ...(this.options.configFile ? { configFile: this.options.configFile } : {}),
    });
    const ci = detectCi();
    beginRunSync(this.loaded.rootDir, this.loaded.config.outputDir, {
      id: createRunId(),
      runner: "playwright",
      startedAt: new Date().toISOString(),
      ...(ci ? { ci } : {}),
    });
  }

  async onEnd(_result: FullResult): Promise<{ status?: FullResult["status"] } | undefined> {
    if (!this.loaded) return undefined;
    const { rootDir, config } = this.loaded;
    const { manifest, dir } = await finalizeRun(rootDir, config.outputDir, { toolVersion: VERSION, config });
    if (this.options.summary !== false && manifest.summary.total > 0) {
      process.stdout.write(`\n${formatRunSummary(manifest, dir)}\n`);
    }
    if (config.review.failOnPending && manifest.summary.pendingReview > 0) return { status: "failed" };
    return undefined;
  }

  printsToStdio(): boolean {
    return false;
  }
}

// Playwright loads reporters through their default export.
// biome-ignore lint/style/noDefaultExport: required by the Playwright reporter API
export default EyeshineReporter;
