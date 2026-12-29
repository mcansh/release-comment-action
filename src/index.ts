import * as core from "@actions/core";
import semver from "semver";
import { trimNewlines } from "trim-newlines";
import { z } from "zod";

import { execCmd } from "./exec";
import { findBoundingTags, type Tag } from "./tags";

/*
To run locally, you can provide inputs with `INPUT_` prefixes:

INPUT_DRY_RUN="true" \
INPUT_PACKAGE_NAME="react-router" \
INPUT_DIRECTORY_TO_CHECK="packages/." \
INPUT_GITHUB_REPOSITORY="remix-run/react-router" \
INPUT_INCLUDE_NIGHTLY="false" \
INPUT_ISSUE_LABELS_TO_REMOVE="awaiting release" \
INPUT_ISSUE_LABELS_TO_KEEP_OPEN="🗺️Roadmap" \
node ../release-comment-action/dist/index.js
*/

let PACKAGES = core.getInput("PACKAGES");
let PACKAGE_NAME = core.getInput("PACKAGE_NAME");
let DIRECTORY_TO_CHECK = core.getInput("DIRECTORY_TO_CHECK");
let DRY_RUN = core.getBooleanInput("DRY_RUN");
let GITHUB_REPOSITORY = core.getInput("GITHUB_REPOSITORY");
let INCLUDE_NIGHTLY = core.getBooleanInput("INCLUDE_NIGHTLY");
let PR_LABELS_TO_REMOVE = core.getInput("PR_LABELS_TO_REMOVE");
let ISSUE_LABELS_TO_REMOVE = core.getInput("ISSUE_LABELS_TO_REMOVE");
let ISSUE_LABELS_TO_KEEP_OPEN = core.getInput("ISSUE_LABELS_TO_KEEP_OPEN");

process.env.GH_TOKEN = core.getInput("GH_TOKEN", { required: !DRY_RUN });

let debug = console.debug;

type Release = {
  version: string;
  isStable: boolean;
};

async function getTargets() {
  if (!PACKAGES) {
    if (!PACKAGE_NAME)
      core.warning("`PACKAGE_NAME` is not set, we'll get all tags");
    return [
      {
        name: PACKAGE_NAME,
        directory: DIRECTORY_TO_CHECK,
        currentTag: undefined,
      },
    ];
  }
  if (PACKAGE_NAME) throw new Error("Use either PACKAGES or PACKAGE_NAME");

  let packages = z
    .record(z.string().trim().min(1), z.string().trim().min(1))
    .parse(JSON.parse(PACKAGES));
  if (!Object.keys(packages).length)
    throw new Error("PACKAGES must map package names to directories");

  let { stdout } = await execCmd("git", "tag", "--points-at", "HEAD");
  let tags = stdout.split("\n");
  return Object.entries(packages).flatMap(([name, directory]) => {
    let matches = tags.filter(
      (tag) =>
        tag.startsWith(name + "@") && semver.valid(tag.slice(name.length + 1))
    );
    if (matches.length > 1)
      throw new Error(`Multiple release tags for ${name} at HEAD`);
    return matches.map((currentTag) => ({ name, directory, currentTag }));
  });
}

function addReleases<K>(
  groups: Map<K, Set<Release>>,
  key: K,
  releases: Iterable<Release>
) {
  let group = groups.get(key) ?? new Set<Release>();
  for (let release of releases) group.add(release);
  groups.set(key, group);
}

async function main() {
  let commits = new Map<string, Set<Release>>();
  for (let { name, directory, currentTag } of await getTargets()) {
    let { latest, previous, isStable } = await findBoundingTags(
      name,
      !currentTag && INCLUDE_NIGHTLY,
      currentTag
    );
    let release = { version: currentTag ?? latest.clean, isStable };
    for (let commit of await getCommits(previous, latest, directory)) {
      addReleases(commits, commit, [release]);
    }
  }

  let pulls = new Map<number, Set<Release>>();
  let issues = new Map<number, Set<Release>>();
  for (let pr of await findMergedPRs([...commits.keys()])) {
    let releases = commits.get(pr.commit)!;
    addReleases(pulls, pr.number, releases);
    for (let issue of pr.issues) addReleases(issues, issue, releases);
  }

  for (let [number, releases] of pulls) {
    await commentOnPr(number, [...releases]);
  }
  for (let [number, releases] of issues) {
    await commentOnIssue(number, [...releases]);
  }
}

function releaseComment(
  releases: Release[],
  subject: "pull request" | "issue"
) {
  let versions = releases.map(({ version }) => "`" + version + "`").join(", ");
  if (PACKAGES) {
    return `We just published ${versions}. This ${subject} is included in ${
      releases.length === 1 ? "this release" : "these releases"
    }.`;
  }
  let verb = subject === "pull request" ? "includes" : "involves";
  return `🤖 Hello there,\n\nWe just published version ${versions} which ${verb} this ${subject}. If you'd like to take it for a test run please try it out and let us know what you think!\n\nThanks!`;
}

async function getCommits(
  from: Tag,
  to: Tag,
  directory: string
): Promise<Array<string>> {
  let gitCommitsResult = await execCmd(
    "git",
    "log",
    "--pretty=format:%H",
    `${from.raw}...${to.raw}`,
    "--",
    directory
  );

  if (gitCommitsResult.stderr) {
    core.error(gitCommitsResult.stderr);
    throw new Error(gitCommitsResult.stderr);
  }

  if (gitCommitsResult.stdout.trim() === "") {
    if (PACKAGES) return [];
    throw new Error("No commits found between tags");
  }

  let gitCommits = gitCommitsResult.stdout.split("\n");
  debug(`> commitCount: ${gitCommits.length}`);
  return gitCommits;
}

async function commentOnPr(number: number, releases: Release[]) {
  let prComment = releaseComment(releases, "pull request");
  debug(`\nPR: https://github.com/${GITHUB_REPOSITORY}/pull/${number}`);
  if (DRY_RUN) {
    debug(`[dry-run] would comment on PR #${number}: ${prComment}`);
    return;
  }
  await execCmd("gh", "pr", "comment", String(number), "--body", prComment);
  if (PR_LABELS_TO_REMOVE && releases.some((release) => release.isStable)) {
    await execCmd(
      "gh",
      "pr",
      "edit",
      String(number),
      "--remove-label",
      PR_LABELS_TO_REMOVE
    );
  }
}

async function commentOnIssue(issue: number, releases: Release[]) {
  let issueComment = releaseComment(releases, "issue");
  let isStable = releases.some((release) => release.isStable);

  debug(`Issue: https://github.com/${GITHUB_REPOSITORY}/issues/${issue}`);

  let shouldClose = true;
  if (ISSUE_LABELS_TO_KEEP_OPEN) {
    try {
      let labels = await getIssueLabels(String(issue));
      console.log("Labels on issue #" + issue + ": " + labels.join(", "));
      shouldClose = !labels.includes(ISSUE_LABELS_TO_KEEP_OPEN);
    } catch (err) {
      debug(`⚠️ Unable to get labels for issue #${issue}: ${String(err)}`);
    }
  }

  if (DRY_RUN) {
    debug(`[dry-run] would comment on issue #${issue}: ${issueComment}`);
    if (shouldClose) {
      debug(`[dry-run] would close issue #${issue}`);
    }
    if (ISSUE_LABELS_TO_REMOVE && isStable) {
      debug(
        `[dry-run] would remove label "${ISSUE_LABELS_TO_REMOVE}" from issue #${issue}`
      );
    }
  } else {
    // Comment on linked issue
    await execCmd(
      "gh",
      "issue",
      "comment",
      String(issue),
      "--body",
      issueComment
    );

    // Close linked issue
    if (shouldClose) {
      await execCmd("gh", "issue", "close", String(issue));
    } else {
      debug(
        `Skipping close of issue #${issue} due to "${ISSUE_LABELS_TO_KEEP_OPEN}" label`
      );
    }

    // Remove labels from linked issue
    if (ISSUE_LABELS_TO_REMOVE && isStable) {
      await execCmd(
        "gh",
        "issue",
        "edit",
        String(issue),
        "--remove-label",
        ISSUE_LABELS_TO_REMOVE
      );
    }
  }
}

type MergedPR = {
  commit: string;
  number: number;
  issues: Array<number>;
};

async function getIssuesClosedViaBody(prBody: string): Promise<Array<number>> {
  if (!prBody) return [];

  /**
   * This regex matches for one of github's issue references for auto linking an issue to a PR
   * as that only happens when the PR is sent to the default branch of the repo
   * https://docs.github.com/en/issues/tracking-your-work-with-issues/linking-a-pull-request-to-an-issue#linking-a-pull-request-to-an-issue-using-a-keyword
   */
  let regex =
    /(close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)(:)?\s#([0-9]+)/gi;

  let matches = prBody.match(regex);
  if (!matches) return [];

  let issuesMatch = matches.map((match) => {
    let [, issueNumber] = match.split(" #");
    return parseInt(issueNumber, 10);
  });

  return issuesMatch;
}

let pullRequestResultSchema = z.object({
  number: z.number(),
  title: z.string(),
  url: z.string(),
  body: z.string(),
});

async function findMergedPRs(commits: Array<string>): Promise<MergedPR[]> {
  let CHANGESET_PR_TITLES = [
    "chore: update version for release",
    "chore: update version for release (pre)",
  ];
  let result = await Promise.all(
    commits.map(async (commit) => {
      let prResult = await execCmd(
        "gh",
        "pr",
        "list",
        "--search",
        commit,
        "--state",
        "merged",
        "--json",
        "number,title,url,body"
      );

      if (prResult.stderr) {
        core.error(prResult.stderr);
        throw new Error(prResult.stderr);
      }
      let parsed = JSON.parse(prResult.stdout);

      if (parsed.length === 0) return;

      let pr = parsed[0] ? pullRequestResultSchema.parse(parsed[0]) : null;

      if (!pr) return;

      if (CHANGESET_PR_TITLES.includes(pr.title.toLowerCase())) {
        debug(`skipping changeset PR ${pr.number}`);
        return;
      }

      let linkedIssues = await getIssuesLinkedToPullRequest(pr.url);
      let issuesClosedViaBody = await getIssuesClosedViaBody(pr.body);

      debug(
        JSON.stringify({ pr: pr.number, linkedIssues, issuesClosedViaBody })
      );

      let uniqueIssues = new Set([...linkedIssues, ...issuesClosedViaBody]);

      return {
        commit,
        number: pr.number,
        issues: [...uniqueIssues],
      };
    })
  );

  return result.filter((pr: any): pr is MergedPR => pr != undefined);
}

let referencedIssueResultSchema = z.object({
  data: z.object({
    resource: z.object({
      closingIssuesReferences: z.object({
        nodes: z.array(z.object({ number: z.number() })),
        pageInfo: z.object({
          hasNextPage: z.boolean(),
          endCursor: z.string().nullable(),
        }),
      }),
    }),
  }),
});

async function getIssuesLinkedToPullRequest(
  prHtmlUrl: string
): Promise<Array<number>> {
  let gql = String.raw;

  let query = gql`
    query ($prHtmlUrl: URI!, $endCursor: String) {
      resource(url: $prHtmlUrl) {
        ... on PullRequest {
          closingIssuesReferences(first: 100, after: $endCursor) {
            nodes {
              number
            }
            pageInfo {
              hasNextPage
              endCursor
            }
          }
        }
      }
    }
  `;

  let result = await execCmd(
    "gh",
    "api",
    "graphql",
    "--paginate",
    "--field",
    `prHtmlUrl=${prHtmlUrl}`,
    "--raw-field",
    `query=${trimNewlines(query)}`
  );

  if (result.stderr) {
    core.error(result.stderr);
    throw new Error(result.stderr);
  }

  debug(result.stdout);

  let parsed = JSON.parse(result.stdout);

  let valid = referencedIssueResultSchema.safeParse(parsed);

  if (!valid.success) {
    core.error(`Unexpected result from graphql query`);
    core.error(JSON.stringify(valid.error));
    throw new Error(`Unexpected result from graphql query`);
  }

  return valid.data.data.resource.closingIssuesReferences.nodes.map(
    (node) => node.number
  );
}

let issueLabelsSchema = z.object({
  data: z.object({
    repository: z.object({
      issue: z.object({
        number: z.number(),
        title: z.string(),
        url: z.string(),
        labels: z.object({
          nodes: z.array(
            z.object({
              name: z.string(),
            })
          ),
        }),
      }),
    }),
  }),
});

async function getIssueLabels(number: string): Promise<Array<string>> {
  let gql = String.raw;

  let query = gql`
    query ($owner: String!, $repo: String!, $number: Int!) {
      repository(owner: $owner, name: $repo) {
        issue(number: $number) {
          number
          title
          url
          labels(first: 25) {
            nodes {
              name
            }
          }
        }
      }
    }
  `;

  let [owner, repo] = GITHUB_REPOSITORY.split("/");
  let result = await execCmd(
    "gh",
    "api",
    "graphql",
    "--field",
    `owner=${owner}`,
    "--field",
    `repo=${repo}`,
    "--field",
    `number=${number}`,
    "--raw-field",
    `query=${trimNewlines(query)}`
  );

  if (result.stderr) {
    core.error(result.stderr);
    throw new Error(result.stderr);
  }

  debug(result.stdout);

  let parsed = JSON.parse(result.stdout);

  let valid = issueLabelsSchema.safeParse(parsed);

  if (!valid.success) {
    core.error(`Unexpected result from graphql query`);
    core.error(JSON.stringify(valid.error));
    throw new Error(`Unexpected result from graphql query`);
  }

  return valid.data.data.repository.issue.labels.nodes.map((node) => node.name);
}

main().then(
  () => {
    process.exit(0);
  },
  (error: unknown) => {
    core.setFailed(`Action failed with error ${error}`);
  }
);
