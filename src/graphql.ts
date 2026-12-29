import { z } from "zod";

import { execCmd } from "./exec";

export async function graphql<T extends object>(
  fields: string,
  schema: z.ZodType<T>
) {
  let { stdout } = await execCmd(
    "gh",
    "api",
    "graphql",
    "--raw-field",
    `query=query { ${fields} }`
  );
  let response = z
    .object({ data: z.unknown(), errors: z.never().optional() })
    .parse(JSON.parse(stdout));
  return schema.parse(response.data);
}
