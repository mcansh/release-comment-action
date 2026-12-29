#!/usr/bin/env bash
set -euo pipefail
action="$PWD/dist/index.js"
export HISTORY_FIXTURE="$PWD/test/history.cjs"
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
cd "$repo"
export GIT_CONFIG_GLOBAL=/dev/null
git init -q
git -c user.name=test -c user.email=test@example.org commit -qm initial --allow-empty
git tag lib@1.0.0
echo change > file
git add file
git -c user.name=test -c user.email=test@example.org commit -qm change
git tag lib@1.0.1

cat > gh <<'GH'
#!/usr/bin/env bash
set -eu
if [[ "$*" == *viewerDidAuthor* ]]; then exec node "$HISTORY_FIXTURE" "$@"; fi
case "$1 $2" in
  "api graphql") echo '{"data":{"repository":{"c0":{"associatedPullRequests":{"nodes":[{"merged":true,"repository":{"nameWithOwner":"owner/repo"},"number":1,"title":"test","body":"prefix #12. Fixes\t#18. Closes:  #19. fixed #20. RESOLVED #21. Fixes #0. `fix #33`\n> fix #34\n```\nfix #35\n```\n<!-- fix #36 -->","closingIssuesReferences":{"nodes":[],"pageInfo":{"hasNextPage":false,"endCursor":null}}}],"pageInfo":{"hasNextPage":false,"endCursor":null}}}}}}' ;;
  "api --paginate")
    case "$*" in
      */18/labels*) echo '[[],[{"name":"Roadmap"}]]' ;;
      */19/labels*) exit 1 ;;
      */20/labels*) echo '[[]]' ;;
      */21/labels*) echo '[]' ;;
      *) exit 2 ;;
    esac ;;
  *) echo "$1 $2 $3" >> writes ;;
esac
GH
chmod +x gh
export PATH="$repo:$PATH" INPUT_GITHUB_REPOSITORY=owner/repo INPUT_GH_TOKEN=test
export MORE_LABELS=true INPUT_INCLUDE_NIGHTLY=false INPUT_PACKAGES='{"lib":"."}' INPUT_ISSUE_LABELS_TO_KEEP_OPEN=roadmap
INPUT_DRY_RUN=true node "$action" > preview
test ! -e writes
grep -q 'would close issue #20' preview
test "$(grep -c 'would close' preview)" = 1
INPUT_DRY_RUN=false node "$action"
diff -u - writes <<'EXPECTED'
pr comment 1
issue comment 18
issue comment 19
issue comment 20
issue close 20
issue comment 21
EXPECTED
