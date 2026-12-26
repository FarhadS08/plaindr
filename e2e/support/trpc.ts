import type { Request } from "@playwright/test";
import {
  TRPCError,
  type inferRouterInputs,
  type inferRouterOutputs,
} from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import { TRPC_ERROR_CODES_BY_KEY } from "@trpc/server/rpc";
import superjson from "superjson";
import type { AppRouter } from "../../server/routers";
import { json, type Reply } from "./reply";

type SerializedInput = Parameters<typeof superjson.deserialize>[0];
type Inputs = inferRouterInputs<AppRouter>;
type Outputs = inferRouterOutputs<AppRouter>;

/**
 * Fake procedures, typed after the real router: when a procedure is renamed
 * or changes its input, `pnpm check` finds the outdated fake.
 */
export type Procedures = {
  [Group in keyof Outputs]?: {
    [Name in keyof Outputs[Group]]?: (
      input: Name extends keyof Inputs[Group] ? Inputs[Group][Name] : never
    ) => Outputs[Group][Name];
  };
};

const PREFIX = "/api/trpc/";

/** Answer a batch of tRPC calls. Null if one of them has no fake. */
export function answerTrpc(
  request: Request,
  procedures: Procedures
): Reply | null {
  const url = new URL(request.url());
  if (!url.pathname.startsWith(PREFIX)) return null;

  const inputs: Record<number, SerializedInput> =
    request.method() === "POST"
      ? request.postDataJSON()
      : JSON.parse(url.searchParams.get("input") ?? "{}");
  const paths = decodeURIComponent(url.pathname.slice(PREFIX.length)).split(
    ","
  );
  const calls = paths.map(path => findProcedure(procedures, path));
  if (!calls.every(call => call !== undefined)) return null;

  return json(
    calls.map((call, index) => {
      const input = inputs[index] && superjson.deserialize(inputs[index]);
      return run(paths[index], () => call(input));
    })
  );
}

function findProcedure(
  procedures: Procedures,
  path: string
): ((input: unknown) => unknown) | undefined {
  const [group, name] = path.split(".");
  const groups = procedures as Record<
    string,
    Record<string, (input: unknown) => unknown> | undefined
  >;
  return groups[group]?.[name];
}

function run(path: string, call: () => unknown) {
  try {
    return { result: { data: superjson.serialize(call()) } };
  } catch (error) {
    if (!(error instanceof TRPCError)) throw error;
    return {
      error: superjson.serialize({
        message: error.message,
        code: TRPC_ERROR_CODES_BY_KEY[error.code],
        data: {
          code: error.code,
          httpStatus: getHTTPStatusCodeFromError(error),
          path,
        },
      }),
    };
  }
}
