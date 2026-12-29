#!/usr/bin/env bash
set -euo pipefail

action="$PWD/dist/index.js"
export HISTORY_FIXTURE="$PWD/test/history.cjs"
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
cd "$repo"
export GIT_CONFIG_GLOBAL=/dev/null
git init -q
git config user.email test@example.com
git config user.name Test
git commit -qm initial --allow-empty
git tag lib@1.0.0
for i in {1..9}; do
  echo "$i" >> file
  git add file
  git commit -qm "$i"
done
git tag lib@1.1.0

cat > gh <<'GH'
#!/usr/bin/env node
let assert = require("node:assert/strict");
let args = process.argv.slice(2);
assert.deepEqual(args.slice(0, 2), ["api", "graphql"]);
let query = args.find(arg => arg.startsWith("query="));
if (query.includes("viewerDidAuthor")) { require(process.env.HISTORY_FIXTURE); process.exit(0); }
let page = (nodes, endCursor = null) => ({
  nodes, pageInfo: {hasNextPage: !!endCursor, endCursor}
});
let issue = (number, nameWithOwner = "Owner/Repo") => ({number, repository: {nameWithOwner}});
let pull = (number, title = "change") => ({
  number, title, merged:true,repository:{nameWithOwner:"owner/repo"}, body: "Fixes #42", closingIssuesReferences: page([])
});
let data = {};
if (query.includes("associatedPullRequests(")) {
  let aliases = [...query.replace(/\n/g," ").matchAll(/(c\d+): object\(.*?associatedPullRequests\(([^)]*)\)/g)];
  assert.ok(aliases.length > 0 && aliases.length <= 8);
  data.repository = {};
  for (let [, key, args] of aliases) {
    let pr = pull(10);
    pr.closingIssuesReferences = page([issue(42), issue(90, "other/repo")], "issues");
    data.repository[key] = {associatedPullRequests:args.includes('after: "pulls"')
      ? page([pull(11),{...pull(13),merged:false},{...pull(14),repository:{nameWithOwner:"foreign/repo"}}])
      : page([pr, pull(12, "chore: Update version for release")], "pulls")};
  }
} else {
  assert.match(query, /pullRequest\(number: 10\)/);
  assert.match(query, /after: "issues"/);
  data.repository = {pullRequest: {closingIssuesReferences: page([issue(43)])}};
}
console.log(JSON.stringify(process.env.INVALID ? {data, errors: [{message:"partial"}]} : {data}));
GH
chmod +x gh
export PATH="$repo:$PATH" INPUT_DRY_RUN=true INPUT_INCLUDE_NIGHTLY=false
export INPUT_GITHUB_REPOSITORY=owner/repo INPUT_PACKAGES='{"lib":"."}'
node "$action" > result
for target in 'PR #10' 'PR #11' 'issue #42' 'issue #43'; do
  test "$(grep -c "would comment on $target" result)" = 1
done
test "$(grep -c 'would comment on' result)" = 4
if INVALID=true node "$action" > result; then exit 1; fi
! grep -q 'would comment on' result
