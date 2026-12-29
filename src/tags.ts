import semver from "semver";

import { execCmd } from "./exec";

export type Tag = {
  clean: string;
  raw: string;
};

export async function findBoundingTags(
  packageName: string,
  includeNightly: boolean,
  currentTag?: string
) {
  let prefix = packageName ? `${packageName}@` : "";
  let nightly = "v0.0.0-nightly-";
  let { stdout, stderr } = await execCmd(
    "git",
    "tag",
    "--list",
    currentTag ? "--merged=HEAD" : "",
    "--sort=-creatordate",
    "--",
    `${prefix}*`,
    packageName && includeNightly ? `${nightly}*` : ""
  );
  if (stderr) throw new Error(stderr);

  let tags: Tag[] = [];
  for (let raw of stdout.split("\n")) {
    if (raw.startsWith(prefix)) {
      tags.push({ raw, clean: raw.slice(prefix.length) });
    } else if (includeNightly && raw.startsWith(nightly)) {
      tags.push({ raw, clean: raw });
    }
  }

  let latest = currentTag
    ? tags.find((tag) => tag.raw === currentTag)
    : tags[0];
  if (!latest || !semver.valid(latest.clean)) {
    throw new Error(
      `No valid release tag found for ${
        currentTag || packageName || "this repository"
      }`
    );
  }

  let previous = tags[1];
  if (currentTag) {
    let version = latest.clean;
    tags = tags
      .filter((tag) => semver.valid(tag.clean) && semver.lt(tag.clean, version))
      .sort((a, b) => semver.rcompare(a.clean, b.clean));
    previous = tags[0];
  }

  let prerelease = semver.prerelease(latest.clean);
  let isStable = prerelease === null;
  if (isStable || prerelease?.join(".") === "pre.0") {
    previous = findPreviousStableRelease(latest, tags);
  } else if (prerelease && !latest.clean.startsWith(nightly)) {
    if (typeof prerelease[1] !== "number") {
      throw new Error(`Unable to parse prerelease ${latest.raw}`);
    }
    let priorTag =
      prefix +
      latest.clean.replace(
        `-${prerelease.join(".")}`,
        `-${prerelease[0]}.${prerelease[1] - 1}`
      );
    let prior = tags.find((tag) => tag.raw === priorTag);
    if (!prior) {
      throw new Error(`Unable to find prior prerelease tag ${priorTag}`);
    }
    previous = prior;
  }
  if (!previous) throw new Error(`No previous tag found for ${latest.raw}`);

  console.debug(JSON.stringify({ latest, previous, isStable }));
  return { previous, latest, isStable };
}

function findPreviousStableRelease(latest: Tag, tags: Tag[]): Tag {
  let expectedMajor = semver.major(latest.clean);
  if (semver.minor(latest.clean) === 0 && semver.patch(latest.clean) === 0) {
    expectedMajor -= 1;
  }
  let previous = tags.find(
    (tag) =>
      tag.raw !== latest.raw &&
      semver.prerelease(tag.clean) === null &&
      semver.major(tag.clean) === expectedMajor
  );
  if (!previous) {
    throw new Error(
      `No previous stable release found for ${latest.raw} in major version ${expectedMajor}`
    );
  }
  return previous;
}
