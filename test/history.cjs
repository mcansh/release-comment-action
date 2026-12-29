let { existsSync, readFileSync } = require("node:fs");
let query = process.argv.join(" ");
let repository = {};
for (let [, alias, number] of query.matchAll(
  /(t\d+): (?:issue|pullRequest)\(number: (\d+)\)/g
)) {
  let body = existsSync("body-" + number)
    ? readFileSync("body-" + number, "utf8")
    : "";
  let earlier = !query.includes('before: "older"') && !!body;
  repository[alias] = {
    closed: existsSync("closed-" + number),
    labels: {
      nodes: existsSync("removed-" + number) ? [] : [{ name: "pending" }],
      pageInfo: { hasNextPage: !!process.env.MORE_LABELS },
    },
    comments: {
      nodes: body ? [{ body, viewerDidAuthor: !earlier }] : [],
      pageInfo: {
        hasPreviousPage: earlier,
        startCursor: earlier ? "older" : null,
      },
    },
  };
}
console.log(JSON.stringify({ data: { repository } }));
