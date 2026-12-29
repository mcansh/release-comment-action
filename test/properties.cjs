let assert = require("node:assert/strict");
let { test } = require("node:test");
let { planAnnouncements } = require("./plan.js");
let { getIssuesClosedViaBody } = require("./references.js");

test("closing references require complete keywords and positive issue numbers", () => {
  for (let verb of [
    "close",
    "CLOSES",
    "Closed",
    "fix",
    "Fixes",
    "fixed",
    "resolve",
    "RESOLVES",
    "resolved",
  ]) {
    for (let space of [" ", ": ", "\t", "   "]) {
      let reference = verb + space + "#23";
      assert.deepEqual(getIssuesClosedViaBody(reference + " " + reference), [
        23,
      ]);
      for (let prefix of ["pre", "é", "_", "> ", "    ", "<!-- "]) {
        assert.deepEqual(getIssuesClosedViaBody(prefix + reference), []);
      }
    }
  }
  for (let value of ["0", "-4", "3abc", "9007199254740992"]) {
    assert.deepEqual(getIssuesClosedViaBody("Fixes #" + value), []);
  }
});

test("each target gets the union of its releases regardless of input order and duplication", () => {
  let releases = ["a@1.2.3", "b@4.0.0", "c@0.2.0"].map((tag) => ({
    tag,
    version: tag,
    isStable: true,
  }));
  for (let left = 1; left < 8; left++) {
    for (let right = 1; right < 8; right++) {
      let subset = (mask) => releases.filter((_, i) => mask & (1 << i));
      let commits = new Map([
        ["a", new Set(subset(left))],
        ["b", new Set(subset(right).reverse())],
      ]);
      let a = { commit: "a", number: 1, issues: [3, 3] };
      let b = { commit: "b", number: 2, issues: [3] };
      let expected = [
        { kind: "pr", number: 1, releases: subset(left) },
        { kind: "pr", number: 2, releases: subset(right) },
        { kind: "issue", number: 3, releases: subset(left | right) },
      ];
      for (let order of [
        [a, b],
        [b, a],
        [a, b, a, b],
      ]) {
        assert.deepEqual(planAnnouncements(commits, order), expected);
      }
    }
  }
});
