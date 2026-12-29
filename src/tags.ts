import semver from "semver";

import { execCmd } from "./exec";

export type Tag = {
  clean: string;
  raw: string;
};

let nightly = "v0.0.0-nightly-";

function parseTag(raw: string, prefix: string, includeNightly: boolean) {
  let clean = raw.slice(prefix.length);
  if (raw.startsWith(nightly)) {
    if (!includeNightly) return;
    clean = raw;
  } else if (!raw.startsWith(prefix)) {
    return;
  }
  if (semver.valid(clean)) return { raw, clean };
}

export async function findBoundingTags(
  packageName: string,
  includeNightly: boolean,
  currentTag?: string
) {
  let prefix = packageName ? `${packageName}@` : "";
  function parseTags(output: string) {
    return output
      .split("\n")
      .flatMap((raw) => parseTag(raw, prefix, includeNightly) ?? []);
  }

  async function history(ref: string) {
    let { stdout } = await execCmd(
      "git",
      "tag",
      `--merged=${ref}`,
      "--sort=-version:refname",
      "--sort=-creatordate",
      "--",
      `${prefix}*`,
      prefix && includeNightly ? `${nightly}*` : ""
    );
    return parseTags(stdout);
  }

  async function currentRelease() {
    if (currentTag) return parseTag(currentTag, prefix, includeNightly);
    let ref = process.env.GITHUB_REF;
    if (ref?.startsWith("refs/tags/")) {
      return parseTag(ref.slice("refs/tags/".length), prefix, includeNightly);
    }
    let { stdout } = await execCmd("git", "tag", "--points-at", "HEAD");
    let matches = parseTags(stdout);
    if (matches.length > 1)
      throw new Error(
        "Multiple release tags at HEAD. Specify PACKAGE_NAME or trigger on a tag."
      );
    return matches[0] ?? (await history("HEAD"))[0];
  }
  let latest = await currentRelease();
  if (!latest)
    throw new Error(
      `No valid release tag found for ${packageName || "this repository"}`
    );

  let { raw } = latest;
  let tags = (await history(`refs/tags/${raw}`)).filter(
    (tag) => tag.raw !== raw
  );
  let isStable = !semver.prerelease(latest.clean);
  let previous = latest.clean.startsWith(nightly)
    ? tags[0]
    : findPreviousRelease(latest, tags);
  if (!previous) {
    if (currentTag && !tags.length) return;
    throw new Error(`No previous release found for ${latest.raw}`);
  }
  return { previous, latest, isStable };
}

function findPreviousRelease(latest: Tag, tags: Tag[]) {
  let version = new semver.SemVer(latest.clean);
  let identifiers = version.prerelease;
  let sequence = identifiers[identifiers.length - 1];
  if (typeof sequence === "number" && sequence > 0 && identifiers.length > 1) {
    let prior = [...identifiers.slice(0, -1), sequence - 1].join(".");
    let expected = `${version.major}.${version.minor}.${version.patch}-${prior}`;
    return tags.find((tag) => semver.eq(tag.clean, expected));
  }
  let major =
    version.minor === 0 && version.patch === 0
      ? version.major - 1
      : version.major;
  return tags
    .filter(
      (tag) =>
        !semver.prerelease(tag.clean) &&
        semver.major(tag.clean) === major &&
        semver.lt(tag.clean, version)
    )
    .sort((a, b) => semver.rcompare(a.clean, b.clean))[0];
}
