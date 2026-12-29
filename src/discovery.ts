import { z } from "zod";

import { graphql } from "./graphql";
import { getIssuesClosedViaBody } from "./references";

let pageInfo = z.object({
  hasNextPage: z.boolean(),
  endCursor: z.string().nullable(),
});
let number = z.number().int().positive();
let issuePage = z.object({
  nodes: z.array(
    z.object({ number, repository: z.object({ nameWithOwner: z.string() }) })
  ),
  pageInfo,
});
let pullPage = z.object({
  nodes: z.array(
    z.object({
      number,
      merged: z.boolean(),
      repository: z.object({ nameWithOwner: z.string() }),
      title: z.string(),
      body: z.string(),
      closingIssuesReferences: issuePage,
    })
  ),
  pageInfo,
});

let issueFields = `nodes { number repository { nameWithOwner } }
  pageInfo { hasNextPage endCursor }`;

function nextCursor({ hasNextPage, endCursor }: z.infer<typeof pageInfo>) {
  if (!hasNextPage) return null;
  if (!endCursor) throw new Error("Missing GraphQL cursor for the next page");
  return endCursor;
}

async function linkedIssues(
  pr: z.infer<typeof pullPage>["nodes"][number],
  repository: string
) {
  let issues = new Set(getIssuesClosedViaBody(pr.body));
  let page = pr.closingIssuesReferences;
  while (true) {
    for (let issue of page.nodes) {
      if (
        issue.repository.nameWithOwner.toLowerCase() ===
        repository.toLowerCase()
      ) {
        issues.add(issue.number);
      }
    }
    let cursor = nextCursor(page.pageInfo);
    if (!cursor) return [...issues];
    let [owner, repo] = repository
      .split("/")
      .map((value) => JSON.stringify(value));
    let after = JSON.stringify(cursor);
    let data = await graphql(
      `repository(owner: ${owner}, name: ${repo}) {
        pullRequest(number: ${pr.number}) {
          closingIssuesReferences(first: 100, after: ${after}) { ${issueFields} }
        }
      }`,
      z.object({
        repository: z.object({
          pullRequest: z.object({ closingIssuesReferences: issuePage }),
        }),
      })
    );
    page = data.repository.pullRequest.closingIssuesReferences;
  }
}

type MergedPR = { commit: string; number: number; issues: number[] };

export async function findMergedPRs(
  commits: string[],
  repository: string
): Promise<MergedPR[]> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) {
    throw new Error("GITHUB_REPOSITORY must be owner/repository");
  }
  let [owner, repo] = repository
    .split("/")
    .map((value) => JSON.stringify(value));
  let pending: { commit: string; cursor: string | null }[] = [
    ...new Set(commits),
  ].map((commit) => ({ commit, cursor: null }));
  let issuesByPr = new Map<number, number[]>();
  let result = new Map<string, MergedPR>();
  let batchSize = 8;
  for (let i = 0; i < pending.length; ) {
    let batch = pending.slice(i, i + batchSize);
    i += batch.length;
    let fields = batch.map(({ commit, cursor }, index) => {
      let after = JSON.stringify(cursor);
      return `c${index}: object(oid: ${JSON.stringify(commit)}) {
        ... on Commit {
          associatedPullRequests(first: 5, after: ${after}) {
            nodes {
              number title body merged repository { nameWithOwner }
              closingIssuesReferences(first: 100) { ${issueFields} }
            }
            pageInfo { hasNextPage endCursor }
          }
        }
      }`;
    });
    let data = await graphql(
      `repository(owner:${owner}, name:${repo}) { ${fields.join("\n")} }`,
      z.object({
        repository: z.record(z.object({ associatedPullRequests: pullPage })),
      })
    );
    for (let [index, { commit }] of batch.entries()) {
      let page = data.repository[`c${index}`]?.associatedPullRequests;
      if (!page) throw new Error(`Missing GitHub associations for ${commit}`);
      for (let pr of page.nodes) {
        if (
          !pr.merged ||
          pr.repository.nameWithOwner.toLowerCase() !== repository.toLowerCase()
        )
          continue;
        if (/^chore: update version for release( \(pre\))?$/i.test(pr.title))
          continue;
        let issues = issuesByPr.get(pr.number);
        if (!issues) {
          issues = await linkedIssues(pr, repository);
          issuesByPr.set(pr.number, issues);
        }
        result.set(`${commit}:${pr.number}`, {
          commit,
          number: pr.number,
          issues,
        });
      }
      let cursor = nextCursor(page.pageInfo);
      if (cursor) pending.push({ commit, cursor });
    }
  }
  return [...result.values()];
}
