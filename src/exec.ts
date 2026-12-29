import { type ExecaReturnValue, execa } from "execa";

export async function execCmd(
  command: string,
  ..._args: string[]
): Promise<ExecaReturnValue> {
  let args = _args.filter((arg) => arg.length > 0);
  console.debug(`> ${command} ${args.join(" ")}`);
  let result = await execa(command, args);
  return result;
}
