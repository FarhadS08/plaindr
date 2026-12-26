import { lastLines, run } from "./command.mjs";

export async function measureTypeErrors(checkout) {
  const result = await run(
    "pnpm",
    ["exec", "tsc", "--noEmit", "--pretty", "false"],
    { cwd: checkout }
  );
  const errors = countTypeErrors(result.stdout);
  if (result.exitCode !== 0 && errors === 0) throw new Error(lastLines(result));
  return { type_errors: errors };
}

export function countTypeErrors(output) {
  return output.split("\n").filter(line => /\berror TS\d+:/.test(line)).length;
}
