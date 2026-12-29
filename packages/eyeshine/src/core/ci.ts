// CI environment detection and run ids.

export interface CiInfo {
  /** "github-actions" | "gitlab" | "jenkins" | "circleci" | "azure-pipelines" | "generic". */
  provider: string;
  sha?: string;
  ref?: string;
  /** Pull/merge request number. */
  pr?: number;
  /** Link to the CI run. */
  url?: string;
}

export type Env = Record<string, string | undefined>;

/** Returns the value of an environment variable, or undefined when missing or empty. */
function get(env: Env, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value === "" ? undefined : value;
}

/** Parses a PR number: only all-digit strings that parse to a positive integer. */
function prNumber(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value)) {
    return undefined;
  }
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function detectGithubActions(env: Env): CiInfo {
  const info: CiInfo = { provider: "github-actions" };
  const sha = get(env, "GITHUB_SHA");
  if (sha !== undefined) {
    info.sha = sha;
  }
  const ref = get(env, "GITHUB_HEAD_REF") ?? get(env, "GITHUB_REF_NAME");
  if (ref !== undefined) {
    info.ref = ref;
  }
  const pullMatch = get(env, "GITHUB_REF")?.match(/^refs\/pull\/(\d+)\//);
  const pr = prNumber(pullMatch?.[1]);
  if (pr !== undefined) {
    info.pr = pr;
  }
  const serverUrl = get(env, "GITHUB_SERVER_URL");
  const repository = get(env, "GITHUB_REPOSITORY");
  const runId = get(env, "GITHUB_RUN_ID");
  if (serverUrl !== undefined && repository !== undefined && runId !== undefined) {
    info.url = `${serverUrl}/${repository}/actions/runs/${runId}`;
  }
  return info;
}

function detectGitlab(env: Env): CiInfo {
  const info: CiInfo = { provider: "gitlab" };
  const sha = get(env, "CI_COMMIT_SHA");
  if (sha !== undefined) {
    info.sha = sha;
  }
  const ref = get(env, "CI_MERGE_REQUEST_SOURCE_BRANCH_NAME") ?? get(env, "CI_COMMIT_REF_NAME");
  if (ref !== undefined) {
    info.ref = ref;
  }
  const pr = prNumber(get(env, "CI_MERGE_REQUEST_IID"));
  if (pr !== undefined) {
    info.pr = pr;
  }
  const url = get(env, "CI_PIPELINE_URL");
  if (url !== undefined) {
    info.url = url;
  }
  return info;
}

function detectJenkins(env: Env): CiInfo {
  const info: CiInfo = { provider: "jenkins" };
  const sha = get(env, "GIT_COMMIT");
  if (sha !== undefined) {
    info.sha = sha;
  }
  const ref = get(env, "CHANGE_BRANCH") ?? get(env, "BRANCH_NAME") ?? get(env, "GIT_BRANCH");
  if (ref !== undefined) {
    info.ref = ref;
  }
  const pr = prNumber(get(env, "CHANGE_ID"));
  if (pr !== undefined) {
    info.pr = pr;
  }
  const url = get(env, "BUILD_URL");
  if (url !== undefined) {
    info.url = url;
  }
  return info;
}

function detectCircleCi(env: Env): CiInfo {
  const info: CiInfo = { provider: "circleci" };
  const sha = get(env, "CIRCLE_SHA1");
  if (sha !== undefined) {
    info.sha = sha;
  }
  const ref = get(env, "CIRCLE_BRANCH");
  if (ref !== undefined) {
    info.ref = ref;
  }
  const pullRequest = get(env, "CIRCLE_PULL_REQUEST");
  const pr = prNumber(pullRequest?.match(/(\d+)\/?$/)?.[1]);
  if (pr !== undefined) {
    info.pr = pr;
  }
  const url = get(env, "CIRCLE_BUILD_URL");
  if (url !== undefined) {
    info.url = url;
  }
  return info;
}

function detectAzurePipelines(env: Env): CiInfo {
  const info: CiInfo = { provider: "azure-pipelines" };
  const sha = get(env, "BUILD_SOURCEVERSION");
  if (sha !== undefined) {
    info.sha = sha;
  }
  const ref = get(env, "BUILD_SOURCEBRANCHNAME");
  if (ref !== undefined) {
    info.ref = ref;
  }
  const prRaw =
    get(env, "SYSTEM_PULLREQUEST_PULLREQUESTNUMBER") ?? get(env, "SYSTEM_PULLREQUEST_PULLREQUESTID");
  const pr = prNumber(prRaw);
  if (pr !== undefined) {
    info.pr = pr;
  }
  return info;
}

/**
 * Detects the CI provider from environment variables. Empty strings count as missing. Fields that cannot be
 * determined are omitted (not set to undefined). The first matching provider wins, in this order:
 *
 * - GitHub Actions (`GITHUB_ACTIONS === "true"`): sha `GITHUB_SHA`; ref `GITHUB_HEAD_REF` or else `GITHUB_REF_NAME`;
 *   pr from `GITHUB_REF` matching `refs/pull/<n>/...`; url `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`
 *   when all three are present.
 * - GitLab (`GITLAB_CI === "true"`): sha `CI_COMMIT_SHA`; ref `CI_MERGE_REQUEST_SOURCE_BRANCH_NAME` or else
 *   `CI_COMMIT_REF_NAME`; pr `CI_MERGE_REQUEST_IID`; url `CI_PIPELINE_URL`.
 * - Jenkins (`JENKINS_URL` set): sha `GIT_COMMIT`; ref `CHANGE_BRANCH` or else `BRANCH_NAME` or else `GIT_BRANCH`;
 *   pr `CHANGE_ID`; url `BUILD_URL`.
 * - CircleCI (`CIRCLECI === "true"`): sha `CIRCLE_SHA1`; ref `CIRCLE_BRANCH`; pr = trailing number of
 *   `CIRCLE_PULL_REQUEST` (e.g. ".../pull/42" → 42); url `CIRCLE_BUILD_URL`.
 * - Azure Pipelines (`TF_BUILD` equal to "true", case-insensitive): sha `BUILD_SOURCEVERSION`;
 *   ref `BUILD_SOURCEBRANCHNAME`; pr `SYSTEM_PULLREQUEST_PULLREQUESTNUMBER` or else `SYSTEM_PULLREQUEST_PULLREQUESTID`.
 * - Generic (`CI` equal to "true" (case-insensitive) or "1"): `{ provider: "generic" }`.
 *
 * PR numbers are only set when they parse as positive integers. Returns undefined outside CI.
 */
export function detectCi(env: Env = process.env): CiInfo | undefined {
  if (get(env, "GITHUB_ACTIONS") === "true") {
    return detectGithubActions(env);
  }
  if (get(env, "GITLAB_CI") === "true") {
    return detectGitlab(env);
  }
  if (get(env, "JENKINS_URL") !== undefined) {
    return detectJenkins(env);
  }
  if (get(env, "CIRCLECI") === "true") {
    return detectCircleCi(env);
  }
  const tfBuild = get(env, "TF_BUILD");
  if (tfBuild !== undefined && tfBuild.toLowerCase() === "true") {
    return detectAzurePipelines(env);
  }
  const ci = get(env, "CI");
  if (ci !== undefined && (ci.toLowerCase() === "true" || ci === "1")) {
    return { provider: "generic" };
  }
  return undefined;
}

/** True when `detectCi(env)` finds a provider. */
export function isCi(env: Env = process.env): boolean {
  return detectCi(env) !== undefined;
}

/**
 * Sortable run id from a UTC timestamp and 4 random hex characters: `YYYYMMDD-HHmmss-xxxx`,
 * e.g. "20261214-093005-3fa9". `random` returns numbers in [0, 1); the suffix is
 * `Math.floor(random() * 65536)` as 4 lowercase hex digits, zero-padded.
 */
export function createRunId(now: Date = new Date(), random: () => number = Math.random): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  const date = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}`;
  const time = `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
  const suffix = Math.floor(random() * 65536)
    .toString(16)
    .padStart(4, "0");
  return `${date}-${time}-${suffix}`;
}
