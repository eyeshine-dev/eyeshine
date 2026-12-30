// The questions that the visual tests of a pull request could not answer, from the artifacts that the action uploads
// (action.yml). They are looked up by commit and not in the comment, which pull requests from forks do not have.
import type { GitHubContext } from "../cli/github";
import { MAX_ARCHIVE_BYTES, questionsInZips } from "../core/questions";
import type { Question } from "../core/schema/question";
import { GitHubApiError } from "./api";
import { getPullRequestBranch } from "./git";

/** End of the name of the artifact with the questions; the start is the `report-name` of the action. */
const SUFFIX = "-questions";

export interface PullRequestQuestions {
  questions: Question[];
  /** Branch and last commit of the pull request. */
  branch: string;
  sha: string;
  /** Whether some workflow of that commit has not finished: more questions can still come. */
  running: boolean;
}

interface Artifact {
  id: number;
  name: string;
  size_in_bytes: number;
  expired: boolean;
  created_at: string;
}

async function get(ctx: GitHubContext, path: string, fetchImpl: typeof fetch): Promise<Response> {
  const response = await fetchImpl(`${ctx.apiUrl}${path}`, {
    headers: {
      authorization: `Bearer ${ctx.token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!response.ok) throw new GitHubApiError("GET", path, response.status);
  return response;
}

/**
 * The questions without a recorded answer in the last commit of a pull request: the ones of the newest artifact of each
 * name, because a workflow can run more than once for a commit and several jobs can use the action.
 * @throws {GitHubApiError} when GitHub answers with an error.
 * @throws {Error} when an artifact has expired or is too large.
 */
export async function pullRequestQuestions(
  ctx: GitHubContext,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<PullRequestQuestions> {
  const { headRef: branch, headSha: sha } = await getPullRequestBranch(ctx, fetchImpl);
  const base = `/repos/${ctx.repository}/actions`;
  const runs = (await (await get(ctx, `${base}/runs?head_sha=${sha}&per_page=100`, fetchImpl)).json()) as {
    workflow_runs: { id: number; status: string }[];
  };
  const newest = new Map<string, Artifact>();
  for (const { id } of runs.workflow_runs) {
    const list = (await (await get(ctx, `${base}/runs/${id}/artifacts?per_page=100`, fetchImpl)).json()) as {
      artifacts: Artifact[];
    };
    for (const artifact of list.artifacts) {
      if (!artifact.name.endsWith(SUFFIX)) continue;
      const known = newest.get(artifact.name);
      if (known === undefined || known.created_at < artifact.created_at) newest.set(artifact.name, artifact);
    }
  }
  const archives: Uint8Array[] = [];
  for (const { id, name, expired, size_in_bytes: size } of newest.values()) {
    if (expired) throw new Error(`GitHub has already deleted ${name}: run the visual tests again`);
    if (size > MAX_ARCHIVE_BYTES) throw new Error(`${name} is larger than ${MAX_ARCHIVE_BYTES} bytes`);
    // GitHub answers with a redirection to its storage; fetch does not send the token there.
    const archive = await get(ctx, `${base}/artifacts/${id}/zip`, fetchImpl);
    archives.push(new Uint8Array(await archive.arrayBuffer()));
  }
  return {
    questions: questionsInZips(archives),
    branch,
    sha,
    running: runs.workflow_runs.some(({ status }) => status !== "completed"),
  };
}
