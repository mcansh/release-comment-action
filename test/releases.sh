#!/usr/bin/env bash
set -euo pipefail

action="$PWD/dist/index.js"
export HISTORY_FIXTURE="$PWD/test/history.cjs"
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
cd "$repo"
export GIT_CONFIG_GLOBAL=/dev/null
unset GITHUB_REF
git init -q
git config user.email test@example.com
git config user.name Test
git config commit.gpgsign false

cat > gh <<'GH'
#!/usr/bin/env bash
set -eu
if [[ "$*" == *viewerDidAuthor* ]]; then exec node "$HISTORY_FIXTURE" "$@"; fi
case "$1 $2" in
  "api graphql")
    node - "$*" <<'JS'
let { execFileSync } = require("node:child_process");
let data = {repository:{}};
let page = nodes => ({nodes, pageInfo: {hasNextPage:false,endCursor:null}});
for (let [, alias, sha] of process.argv[2].matchAll(/(c\d+): object\(oid: "([a-f0-9]+)"/g)) {
  let number = Number(execFileSync("git", ["log","-1","--format=%s",sha]));
  data.repository[alias] = {associatedPullRequests:page([{number,merged:true,repository:{nameWithOwner:"owner/repo"},title:"change",body:"Fixes #42",closingIssuesReferences:page([])}])};
}
console.log(JSON.stringify({data}));
JS
    ;;
  *)
    if [[ -n "${RETRY:-}" ]]; then
      case "$2" in
        comment) printf '%s' "$5" > "body-$3" ;;
        close) if [[ "$RETRY" == fail ]]; then exit 1; fi; touch "closed-$3" ;;
        edit) touch "removed-$3" ;;
      esac
    fi
    echo "$*" | head -n 3 | tr '\n' ' ' >> calls; echo >> calls ;;
esac
GH
chmod +x gh
export PATH="$repo:$PATH"
export INPUT_GITHUB_REPOSITORY=owner/repo INPUT_GH_TOKEN=test INPUT_DRY_RUN=false INPUT_INCLUDE_NIGHTLY=true
export INPUT_PACKAGES='{"@demo/core":"core","cli":"cli","other":"other","empty":"empty"}'
export INPUT_PR_LABELS_TO_REMOVE=pending
mkdir core cli other empty
change() {
  local number=$1
  shift
  for package in "$@"; do echo "$number" >> "$package/file"; done
  git add core cli other empty
  GIT_COMMITTER_DATE="2024-01-01T00:00:00Z" git commit -qm "$number"
}

change 1 core cli other empty
git tag @demo/core@1.0.0
git tag other@2.0.0
git tag empty@1.0.0
change 2 core cli
git tag cli@4.0.0
change 3 cli
change 4 other
change 5 core cli
git tag @demo/core@1.1.0
git tag cli@4.1.0-pre.0
git tag empty@1.0.1
git tag v0.0.0-nightly-123
node "$action"

grep -q '^pr comment 2 .*`@demo/core@1.1.0`[.] This' calls
grep -q '^pr comment 3 .*`cli@4.1.0-pre.0`[.] This' calls
grep -q '^pr comment 5 .*`@demo/core@1.1.0`, `cli@4.1.0-pre.0`' calls
grep -q '^issue comment 42 .*@demo/core@1.1.0.*cli@4.1.0-pre.0' calls
test "$(grep -c '^pr comment' calls)" = 3
test "$(grep -c '^pr edit' calls)" = 2
test "$(grep -c '^issue comment' calls)" = 1
test "$(grep -c '^issue close' calls)" = 1

export RETRY=fail
: > calls
if node "$action" > result; then exit 1; fi
test "$(grep -c ' comment ' calls)" = 4
test ! -e closed-42
: > calls
RETRY=resume INPUT_PACKAGES='{"cli":"cli","@demo/core":"core"}' node "$action"
test "$(wc -l < calls)" -eq 1
grep -q '^issue close 42' calls
: > calls
RETRY=resume node "$action"
test ! -s calls
unset RETRY

change 6 other
node "$action"
test ! -s calls

INPUT_PACKAGES='' INPUT_PACKAGE_NAME=@demo/core INPUT_DIRECTORY_TO_CHECK=core INPUT_INCLUDE_NIGHTLY=false node "$action"
grep -q 'published version `1.1.0`' calls

: > calls
git tag other@2.0.1
git tag cli@4.1.1
if INPUT_PACKAGE_NAME=cli node "$action" > result; then exit 1; fi
grep -q 'Use either PACKAGES or PACKAGE_NAME' result
git tag other@2.0.2
if node "$action" > result; then exit 1; fi
grep -q 'Multiple release tags for other' result
test ! -s calls

change 7 other
git tag new@1.0.0
git tag other@2.0.3
INPUT_PACKAGES='{"new":"new","other":"other"}' node "$action" > result
grep -q 'Skipping new@1.0.0' result
grep -q '^pr comment 7 .*other@2.0.3' calls

for channel in pre alpha beta rc; do
  git tag "$channel@1.9.0" HEAD~2
  git tag "$channel@2.0.0-$channel.0" HEAD~1
  git tag "$channel@2.0.0-$channel.1"
  : > calls
  INPUT_PACKAGES="{\"$channel\":\"other\"}" node "$action"
  grep -q "^pr comment 7 .*$channel@2.0.0-$channel.1" calls
  test "$(grep -c '^pr comment' calls)" = 1
  : > calls
  GITHUB_REF="refs/tags/$channel@2.0.0-$channel.0" INPUT_PACKAGE_NAME="$channel" INPUT_PACKAGES='' INPUT_DIRECTORY_TO_CHECK=other node "$action"
  grep -q "^pr comment 6 .*2.0.0-$channel.0" calls
  test "$(grep -c '^pr comment' calls)" = 1
done

git tag maintenance@1.3.0 HEAD~2
git tag maintenance@2.0.0 HEAD~1
git tag maintenance@1.4.0
: > calls
INPUT_PACKAGES='' INPUT_PACKAGE_NAME=maintenance INPUT_DIRECTORY_TO_CHECK=other node "$action"
grep -q '^pr comment 6 .*`1.4.0`' calls
grep -q '^pr comment 7 .*`1.4.0`' calls

git tag gap@1.0.0 HEAD~1
git tag gap@1.1.0-beta.2
: > calls
if INPUT_PACKAGES='{"gap":"other"}' node "$action" > result; then exit 1; fi
grep -q 'No previous release found for gap@1.1.0-beta.2' result
test ! -s calls

git clone -q --depth=1 "file://$repo" shallow
if (cd shallow && node "$action" > result); then exit 1; fi
grep -q 'fetch-depth: 0' shallow/result
