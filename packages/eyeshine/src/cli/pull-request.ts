// Which pull request a person means on their computer, and their GitHub session to read it.
import { spawnSync } from "node:child_process";
import type { GitHubContext } from "./github";

type Env = Record<string, string | undefined>;
/** Output of a command, or null when it fails or does not exist. */
export type Run = (command: string, args: readonly string[]) => string | null;

export const runIn =
  (cwd: string): Run =>
  (command, args) => {
    const { status, stdout } = spawnSync(command, args, { cwd, encoding: "utf8", windowsHide: true });
    return status === 0 ? stdout.trim() : null;
  };

export interface PullRequestAddress {
  host: string;
  /** "owner/name". */
  repository: string;
  number: number;
}

const NAME = "[\\w.-]+";

/** Host and repository of a Git remote (`https://host/o/r.git`, `git@host:o/r.git`, `ssh://git@host/o/r`), or null. */
export function parseRemote(url: string): Pick<PullRequestAddress, "host" | "repository"> | null {
  const match =
    url.match(
      new RegExp(`^(?:https?|ssh)://(?:[^@/]+@)?(${NAME})(?::\\d+)?/(${NAME}/${NAME}?)(?:\\.git)?/?$`),
    ) ?? url.match(new RegExp(`^(?:[^@/]+@)?(${NAME}):(${NAME}/${NAME}?)(?:\\.git)?/?$`));
  const [, host, repository] = match ?? [];
  if (host === undefined || repository === undefined) return null;
  // Without a dot it is an alias of the SSH configuration of this computer ("github-work"), and ssh.github.com is the name
  // for networks that block the port of SSH.
  const known = host.includes(".") && host.toLowerCase() !== "ssh.github.com";
  return { host: known ? host.toLowerCase() : "github.com", repository };
}

/**
 * The pull request that `text` names: its address in the browser, or its number (`5`, `#5`) in the repository of
 * `GH_REPO` (the variable of the `gh` command), else of the remotes `upstream` and `origin`, in this order.
 * @throws {TypeError} when it is neither of both.
 * @throws {Error} when no remote says which repository it is.
 */
export function findPullRequest(text: string, env: Env, run: Run): PullRequestAddress {
  const address = text.match(new RegExp(`^https://(${NAME})/(${NAME}/${NAME})/pull/(\\d+)(?:[/?#].*)?$`));
  if (address) {
    const [, host = "", repository = "", number] = address;
    return { host: host.toLowerCase(), repository, number: Number(number) };
  }
  if (!/^#?[1-9]\d*$/.test(text))
    throw new TypeError(`--pr: "${text}" is not the number or the address of a pull request`);
  const number = Number(text.replace("#", ""));
  const [, host = "github.com", repository] =
    env.GH_REPO?.match(new RegExp(`^(?:(${NAME})/)?(${NAME}/${NAME})$`)) ?? [];
  if (repository !== undefined) return { host, repository, number };
  for (const remote of ["upstream", "origin"]) {
    const url = run("git", ["remote", "get-url", remote]);
    const found = url === null ? null : parseRemote(url);
    if (found !== null) return { ...found, number };
  }
  throw new Error(
    "--pr: this folder has no Git remote on GitHub. Pass the address of the pull request instead",
  );
}

/** Root of the REST API of a GitHub: github.com, Enterprise Cloud with its own domain (ghe.com) or Enterprise Server. */
function apiUrlOf(host: string): string {
  if (host === "github.com") return "https://api.github.com";
  return host.endsWith(".ghe.com") ? `https://api.${host}` : `https://${host}/api/v3`;
}

/**
 * The context to read a pull request with the person's own session: `GH_TOKEN` or `GITHUB_TOKEN`, else the one of the `gh`
 * command. A token is only sent to its own GitHub, because the host can come from the remote of any clone: for another
 * host those variables do not count, but `GH_ENTERPRISE_TOKEN` or the session of `gh` there.
 * @throws {Error} saying how to sign in when there is no session.
 */
export function pullRequestContext(address: PullRequestAddress, env: Env, run: Run): GitHubContext {
  const { host, repository, number } = address;
  const fromEnv = host === "github.com" ? env.GH_TOKEN || env.GITHUB_TOKEN : env.GH_ENTERPRISE_TOKEN;
  const token = fromEnv || run("gh", ["auth", "token", "--hostname", host]);
  if (!token)
    throw new Error(
      "--pr needs your GitHub session: install the gh command (https://cli.github.com) and run " +
        `"gh auth login${host === "github.com" ? "" : ` --hostname ${host}`}". ` +
        "Or download the questions from the pull request and use --from",
    );
  const apiUrl = (env.GITHUB_API_URL || apiUrlOf(host)).replace(/\/+$/, "");
  return { token, repository, apiUrl, pullRequest: number };
}
