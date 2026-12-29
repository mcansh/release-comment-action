export type Release = {
  tag: string;
  version: string;
  isStable: boolean;
};

export type Announcement = {
  kind: "pr" | "issue";
  number: number;
  releases: Release[];
};

export function planAnnouncements(
  commits: Map<string, Set<Release>>,
  pulls: { commit: string; number: number; issues: number[] }[]
): Announcement[] {
  let targets = new Map<number, Announcement>();
  function add(
    kind: Announcement["kind"],
    number: number,
    releases: Set<Release>
  ) {
    let target = targets.get(number);
    if (!target) {
      target = { kind, number, releases: [] };
      targets.set(number, target);
    }
    if (target.kind !== kind)
      throw new Error(`Conflicting target types for #${number}`);
    for (let release of releases) {
      if (!target.releases.some((item) => item.tag === release.tag))
        target.releases.push(release);
    }
  }

  for (let pr of pulls) {
    let releases = commits.get(pr.commit);
    if (!releases) throw new Error(`Unknown release commit ${pr.commit}`);
    add("pr", pr.number, releases);
    for (let issue of pr.issues) add("issue", issue, releases);
  }
  for (let target of targets.values()) {
    target.releases.sort((a, b) => a.tag.localeCompare(b.tag, "en"));
  }
  return [...targets.values()].sort((a, b) =>
    a.kind === b.kind ? a.number - b.number : a.kind === "pr" ? -1 : 1
  );
}
