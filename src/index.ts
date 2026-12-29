import * as core from "@actions/core";
import semver from "semver";
import { z } from "zod";

import { findMergedPRs } from "./discovery";
import { planAnnouncements, type Announcement, type Release } from "./plan";
import { inspectTargets, type TargetState } from "./history";
import { execCmd } from "./exec";
import { findBoundingTags, type Tag } from "./tags";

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

async function getTargets() {
  let shallow = await execCmd("git", "rev-parse", "--is-shallow-repository");
  if (shallow.stdout === "true") {
    throw new Error(
      "Release history is incomplete. Check out with fetch-depth: 0."
    );
  }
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

async function main() {
  let commits = new Map<string, Set<Release>>();
  for (let { name, directory, currentTag } of await getTargets()) {
    let range = await findBoundingTags(
      name,
      !currentTag && INCLUDE_NIGHTLY,
      currentTag
    );
    if (!range) {
      core.warning(
        `Skipping ${currentTag}: no earlier package tags in history.`
      );
      continue;
    }
    let { latest, previous, isStable } = range;
    let release = {
      tag: latest.raw,
      version: currentTag ?? latest.clean,
      isStable,
    };
    for (let commit of await getCommits(previous, latest, directory)) {
      let releases = commits.get(commit) ?? new Set<Release>();
      releases.add(release);
      commits.set(commit, releases);
    }
  }

  let pulls = await findMergedPRs([...commits.keys()], GITHUB_REPOSITORY);
  let targets = planAnnouncements(commits, pulls);
  let states = await inspectTargets(targets, GITHUB_REPOSITORY);
  let operations = [];
  for (let target of targets) {
    operations.push(
      ...(await planOperations(target, states.get(target.number)!))
    );
  }
  for (let { kind, action, number, args, preview } of operations) {
    if (DRY_RUN) {
      debug(`[dry-run] would ${preview}`);
    } else {
      await execCmd(
        "gh",
        kind,
        action,
        String(number),
        ...args,
        "--repo",
        GITHUB_REPOSITORY
      );
    }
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
    `refs/tags/${from.raw}..refs/tags/${to.raw}`,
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

async function planOperations(
  { kind, number, releases }: Announcement,
  state: TargetState
) {
  let isPr = kind === "pr";
  let target = `${isPr ? "PR" : "issue"} #${number}`;
  let body = releaseComment(releases, isPr ? "pull request" : "issue");
  let operations = [];
  if (!state.announced)
    operations.push({
      kind,
      number,
      action: "comment",
      args: ["--body", body + "\n\n" + state.marker],
      preview: `comment on ${target}: ${body}`,
    });
  let remove = isPr ? PR_LABELS_TO_REMOVE : ISSUE_LABELS_TO_REMOVE;
  let keepOpen = isPr ? "" : ISSUE_LABELS_TO_KEEP_OPEN.toLowerCase();
  let close = !isPr && !state.closed;
  let labels = state.labels;
  if (!labels && (keepOpen || remove)) {
    try {
      labels = await getIssueLabels(number);
    } catch (error) {
      if (keepOpen) close = false;
      core.warning(`Could not verify labels for #${number}: ${String(error)}`);
    }
  }
  let current = new Set(labels?.map((label) => label.toLowerCase()));
  if (keepOpen && current.has(keepOpen)) close = false;
  remove = remove
    .split(",")
    .map((label) => label.trim())
    .filter(
      (label) =>
        label.toLowerCase() !== keepOpen && current.has(label.toLowerCase())
    )
    .join(",");
  if (close)
    operations.push({
      kind,
      number,
      action: "close",
      args: [],
      preview: `close ${target}`,
    });
  if (remove && releases.some((release) => release.isStable)) {
    operations.push({
      kind,
      number,
      action: "edit",
      args: ["--remove-label", remove],
      preview: `remove label "${remove}" from ${target}`,
    });
  }
  return operations;
}

async function getIssueLabels(issue: number) {
  let { stdout } = await execCmd(
    "gh",
    "api",
    "--paginate",
    "--slurp",
    `repos/${GITHUB_REPOSITORY}/issues/${issue}/labels?per_page=100`
  );
  let pages = z
    .array(z.array(z.object({ name: z.string() })))
    .nonempty()
    .parse(JSON.parse(stdout));
  return pages.flat().map((label) => label.name);
}

main().then(
  () => {
    process.exit(0);
  },
  (error: unknown) => {
    core.setFailed(`Action failed with error ${error}`);
  }
);
