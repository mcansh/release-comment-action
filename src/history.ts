import { z } from "zod";

import { graphql } from "./graphql";
import type { Announcement } from "./plan";

let response = z.object({
  repository: z.record(
    z.object({
      closed: z.boolean(),
      labels: z.object({
        nodes: z.array(z.object({ name: z.string() })),
        pageInfo: z.object({ hasNextPage: z.boolean() }),
      }),
      comments: z.object({
        nodes: z.array(
          z.object({ body: z.string(), viewerDidAuthor: z.boolean() })
        ),
        pageInfo: z.object({
          hasPreviousPage: z.boolean(),
          startCursor: z.string().nullable(),
        }),
      }),
    })
  ),
});

export type TargetState = {
  marker: string;
  announced: boolean;
  closed: boolean;
  labels?: string[];
};

export async function inspectTargets(
  targets: Announcement[],
  repository: string
) {
  let [owner, repo] = repository
    .split("/")
    .map((value) => JSON.stringify(value));
  let states = new Map<number, TargetState>();
  let pending: { target: Announcement; before: string | null }[] = targets.map(
    (target) => ({ target, before: null })
  );
  while (pending.length) {
    let batch = pending.splice(0, 8);
    let fields = batch.map(({ target, before }) => {
      let field = target.kind === "pr" ? "pullRequest" : "issue";
      return `t${target.number}: ${field}(number: ${target.number}) {
        closed
        labels(first: 100) { nodes { name } pageInfo { hasNextPage } }
        comments(last: 50, before: ${JSON.stringify(before)}) {
          nodes { body viewerDidAuthor }
          pageInfo { hasPreviousPage startCursor }
        }
      }`;
    });
    let data = await graphql(
      `repository(owner:${owner}, name:${repo}) { ${fields.join("\n")} }`,
      response
    );
    for (let { target, before } of batch) {
      let result = data.repository[`t${target.number}`];
      if (!result) throw new Error(`Missing target #${target.number}`);
      let { comments, closed, labels } = result;
      let tags = target.releases.map((release) => release.tag).sort();
      let marker = `<!-- release-comment-action:${encodeURIComponent(
        JSON.stringify(tags)
      )} -->`;
      let announced = comments.nodes.some(
        (comment) => comment.viewerDidAuthor && comment.body.endsWith(marker)
      );
      if (!announced && comments.pageInfo.hasPreviousPage) {
        let cursor = comments.pageInfo.startCursor;
        if (!cursor || cursor === before)
          throw new Error("Invalid comment cursor");
        pending.push({ target, before: cursor });
        continue;
      }
      states.set(target.number, {
        marker,
        announced,
        closed,
        labels: labels.pageInfo.hasNextPage
          ? undefined
          : labels.nodes.map((label) => label.name),
      });
    }
  }
  return states;
}
