export function getIssuesClosedViaBody(body: string): number[] {
  let prose = body
    .replace(/<!--[^]*?(?:-->|$)/g, " ")
    .replace(/^[ \t]*(`{3,}|~{3,})[^]*?(?:^[ \t]*\1[ \t]*$|(?![^]))/gm, " ")
    .replace(/^(?:[ \t]*>| {4}|\t).*$/gm, " ")
    .replace(/(`+)[^`]*?\1/g, " ");
  let keyword =
    /(?:^|[^\p{L}\p{N}_-])(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?):?[ \t]+#(\d+)(?![\p{L}\p{N}_])/giu;
  let issues = new Set<number>();
  for (let [, digits] of prose.matchAll(keyword)) {
    let number = Number(digits);
    if (Number.isSafeInteger(number) && number > 0) issues.add(number);
  }
  return [...issues];
}
