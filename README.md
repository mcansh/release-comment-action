# release-comment-action

A GitHub Action to automatically comment on Pull Requests and related issues about a release. Used by [Remix][remix] and [React Router][react_router].

## Usage

Basic usage can be enabled simply by using the following.

```yaml
- name: 📝 Comment on related issues and pull requests
  uses: remix-run/release-comment-action@0.4.1
```

To follow only `remix@<version>` tags and commits that affect `./packages`, set `PACKAGE_NAME` and `DIRECTORY_TO_CHECK`.

```yaml
- name: 📝 Comment on related issues and pull requests
  uses: remix-run/release-comment-action@0.4.1
  with:
    DIRECTORY_TO_CHECK: "./packages"
    PACKAGE_NAME: "remix"
```

### Independently versioned packages

Run the action once per release commit after pushing all package tags. Check out the release commit with full history and tags. Replace `<ref>` with a revision that includes `PACKAGES`.

```yaml
- uses: actions/checkout@v4
  with:
    fetch-depth: 0
- uses: remix-run/release-comment-action@<ref>
  with:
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

### Options

| Option             | Required | Default                  |
| ------------------ | -------- | ------------------------ |
| GH_TOKEN           | n        | ${{ github.token }}      |
| GITHUB_REPOSITORY  | n        | ${{ github.repository }} |
| DIRECTORY_TO_CHECK | n        | ./                       |
| PACKAGES           | n        |                          |
| PACKAGE_NAME       | n        |                          |

[remix]: https://github.com/remix-run/remix
[react_router]: https://github.com/remix-run/react-router

### Issue closure

The action reads GitHub's closing references and local references such as `Fixes #42` in PR descriptions. Use `ISSUE_LABELS_TO_KEEP_OPEN` to specify a single label, such as `Roadmap`. The action checks every page of labels, ignores case, and leaves the issue open if the lookup fails.

The action searches for merged PRs in batches of up to eight commits per GitHub request. It checks every matching PR, including merges into release branches, and follows additional pages of PRs and linked issues. It ignores Changesets version PRs and linked issues outside the current repository.

### Preview the plan

Set `DRY_RUN: "true"` to see the comments, issue closures, and label removals without writing to GitHub. The action plans all targets before the first write. It orders package versions by tag and processes each PR or issue once per run. Give the job read access to contents, issues, and pull requests for previews. Live runs also need write access to issues and pull requests.

### Retry a release

Each comment includes a hidden marker for the sorted release tags. On a rerun, the action searches earlier comments by the same GitHub account. It skips existing announcements, closed issues, and labels already removed. A retry can finish a failed closure without posting another comment.

Keep the same GitHub identity and serialize runs for the same release. Concurrent jobs can both see an empty comment history. Older comments without markers do not count as announcements.
