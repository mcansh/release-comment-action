# release-comment-action

Announce releases on merged pull requests and their linked issues.

## Usage

Check out the release commit with complete history. Replace `<ref>` with a revision of the action that includes the inputs you use. Preview the results before enabling writes.

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0
- uses: remix-run/release-comment-action@<ref>
  with:
    DRY_RUN: "true"
```

For a single package, add `PACKAGE_NAME: "remix"` and `DIRECTORY_TO_CHECK: "./packages"` under `with`. This selects `remix@<version>` tags and commits that affect `./packages`.

### Independently versioned packages

Run the action once per release commit after pushing all package tags.

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0
- uses: remix-run/release-comment-action@<ref>
  with:
    DRY_RUN: "true"
    PACKAGES: |
      {
        "@demo/core": "packages/core",
        "cli": "packages/cli"
      }
```

`PACKAGES` maps each package name to its directory. Omit `PACKAGE_NAME` and `DIRECTORY_TO_CHECK`. The action skips packages without a matching tag on `HEAD` and ignores global nightly tags.

For example, if the release commit has tags `@demo/core@1.1.0` and `cli@4.2.1`, the action checks each directory against its own previous release. A PR that changed both packages gets one comment listing both tags. A linked issue also gets one comment per run. The action removes configured labels if at least one listed release is stable.

When a package has no earlier tags in the release history, the action warns and skips that package. Other packages still get comments. The action stops before posting if a package has multiple version tags on the release commit or the checkout is shallow.

### Release ranges

With a single package, the action uses the triggering tag or a matching tag on `HEAD`. If neither exists, it uses the most recent matching tag reachable from `HEAD`.

The action checks commits reachable from the release tag that the previous tag does not include. Stable releases compare against the highest earlier stable version in the same major. A new major such as `2.0.0` compares against the previous major. The first prerelease in a channel, such as `2.0.0-rc.0`, uses the same stable baseline. Later numbered prereleases require the preceding number in that channel. Nightly releases compare against the previous matching tag.

### Issue closure

The action reads GitHub's closing references and local references such as `Fixes #42` in PR descriptions. Use `ISSUE_LABELS_TO_KEEP_OPEN` to specify a single label, such as `Roadmap`. The action checks every page of labels, ignores case, and leaves the issue open if the lookup fails.

The action asks GitHub for PRs associated with up to eight commits per request. It checks merged PRs in the same repository and follows additional pages of PRs and linked issues. It ignores Changesets version PRs and linked issues outside the current repository.

### Preview the plan

Set `DRY_RUN: "true"` to see the comments, issue closures, and label removals without writing to GitHub. The action plans all targets before the first write. It orders package versions by tag and processes each PR or issue once per run. Give the job read access to contents, issues, and pull requests for previews. Live runs also need write access to issues and pull requests.

### Retry a release

Each comment includes a hidden marker for the sorted release tags. On a rerun, the action searches earlier comments by the same GitHub account. It skips existing announcements, closed issues, and labels already removed. A retry can finish a failed closure without posting another comment.

Keep the same GitHub identity and serialize runs for the same release. Concurrent jobs can both see an empty comment history. Older comments without markers do not count as announcements.

### Inputs

| Input                       | Default                    | Purpose                                                   |
| --------------------------- | -------------------------- | --------------------------------------------------------- |
| `GH_TOKEN`                  | `${{ github.token }}`      | Authenticate GitHub CLI requests                          |
| `GITHUB_REPOSITORY`         | `${{ github.repository }}` | Target repository in `owner/repo` format                  |
| `DIRECTORY_TO_CHECK`        | `./`                       | Limit changes to one directory                            |
| `PACKAGE_NAME`              | Unset                      | Select a single package's tags                            |
| `PACKAGES`                  | Unset                      | Map package names to directories as JSON                  |
| `INCLUDE_NIGHTLY`           | `true`                     | Include global nightly tags outside multi-package mode    |
| `DRY_RUN`                   | `false`                    | Preview writes                                            |
| `PR_LABELS_TO_REMOVE`       | Unset                      | Comma-separated PR labels to remove on stable releases    |
| `ISSUE_LABELS_TO_REMOVE`    | Unset                      | Comma-separated issue labels to remove on stable releases |
| `ISSUE_LABELS_TO_KEEP_OPEN` | Unset                      | Single label that prevents automatic closure              |

## Development

1. Run `pnpm install --frozen-lockfile` to install dependencies.
2. Run `pnpm test` to build and test the action.
3. Commit the updated `dist` files with your source changes.

CI checks types, lint, formatting, tests, and the committed bundle on pull requests and pushes to `main`. It never pushes changes.
