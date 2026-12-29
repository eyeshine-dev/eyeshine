// GitHub Actions integration: job summary and the sticky pull-request comment. Uses the REST API through fetch.
import { appendFile, readFile as fsReadFile } from "node:fs/promises";

export interface GitHubContext {
  token: string;
  /** "owner/name". */
  repository: string;
  /** REST API root without trailing slash. */
  apiUrl: string;
  /** Pull request number of the triggering event; null when the event is not about a pull request. */
  pullRequest: number | null;
}

type Env = Record<string, string | undefined>;

type EventPayload = {
  pull_request?: { number?: unknown };
  issue?: { number?: unknown; pull_request?: unknown };
};

/**
 * GitHub Actions context from the environment, or null when not running on GitHub Actions
 * (`GITHUB_ACTIONS !== "true"`) or when the token (`GITHUB_TOKEN`, else `GH_TOKEN`) or `GITHUB_REPOSITORY` is missing.
 * - apiUrl = `GITHUB_API_URL` without trailing slashes, default "https://api.github.com".
 * - pullRequest: from the JSON event payload at `GITHUB_EVENT_PATH`: `pull_request.number`, else `issue.number` when the
 *   payload has `issue.pull_request`; null when there is no such number, no event path, or the file cannot be read or
 *   parsed.
 * @param readFile injectable for tests (default node:fs/promises readFile with "utf8").
 */
export async function githubContextFromEnv(
  env: Env,
  readFile: (path: string) => Promise<string> = (path) => fsReadFile(path, "utf8"),
): Promise<GitHubContext | null> {
  if (env.GITHUB_ACTIONS !== "true") return null;
  const token = env.GITHUB_TOKEN || env.GH_TOKEN;
  const repository = env.GITHUB_REPOSITORY;
  if (!token || !repository) return null;
  const apiUrl = (env.GITHUB_API_URL ?? "https://api.github.com").replace(/\/+$/, "");
  let pullRequest: number | null = null;
  const eventPath = env.GITHUB_EVENT_PATH;
  if (eventPath !== undefined) {
    try {
      const event = JSON.parse(await readFile(eventPath)) as EventPayload;
      const prNumber = event.pull_request?.number;
      if (typeof prNumber === "number") {
        pullRequest = prNumber;
      } else if (event.issue?.pull_request && typeof event.issue.number === "number") {
        pullRequest = event.issue.number;
      }
    } catch {
      // Unreadable or malformed event payload: no pull request number.
    }
  }
  return { token, repository, apiUrl, pullRequest };
}

/**
 * Appends `markdown` (plus a trailing "\n" when missing) to the file named by `GITHUB_STEP_SUMMARY`.
 * @returns false when the variable is not set (nothing written), true otherwise.
 */
export async function writeStepSummary(markdown: string, env: Env): Promise<boolean> {
  const file = env.GITHUB_STEP_SUMMARY;
  if (!file) return false;
  await appendFile(file, markdown.endsWith("\n") ? markdown : `${markdown}\n`);
  return true;
}
