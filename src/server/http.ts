import "server-only";
import type { z } from "zod";
import { currentCaller, type Caller } from "./auth";
import { enforce, type Limit } from "./rate-limit";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Handler<P> = (call: Caller & { params: P; request: Request }) => Promise<unknown>;

/** Wrap an API handler with sign-in, rate limiting and error responses. */
export function endpoint<P>(limit: Limit, handler: Handler<P>) {
  return async (request: Request, context: { params: Promise<P> }): Promise<Response> => {
    try {
      const caller = await currentCaller(request);
      await enforce(limit, caller.uid);
      const result = await handler({ ...caller, params: await context.params, request });
      return respond(result === undefined ? 204 : 200, result);
    } catch (error) {
      if (error instanceof HttpError) return respond(error.status, { detail: error.message });
      console.error(error);
      return respond(500, { detail: "Something went wrong. Try again." });
    }
  };
}

function respond(status: number, body: unknown): Response {
  const headers = { "Cache-Control": "no-store" };
  return body === undefined
    ? new Response(null, { status, headers })
    : Response.json(body, { status, headers });
}

export async function readBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  const parsed = schema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    throw new HttpError(422, parsed.error.issues[0]?.message ?? "Invalid request.");
  }
  return parsed.data;
}

export function conversationId(id: string): string {
  if (!/^[0-9a-f]{64}$/.test(id)) throw new HttpError(404, "Conversation not found.");
  return id;
}
