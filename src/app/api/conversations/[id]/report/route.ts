import { z } from "zod";
import { report } from "@/server/chat";
import { conversationId, endpoint, readBody } from "@/server/http";
import { REPORTS } from "@/server/rate-limit";

const Body = z.object({
  reason: z.string().trim().min(1, "Say what happened first.").max(1000, "That's too long."),
});

export const POST = endpoint<{ id: string }>(REPORTS, async ({ uid, params, request }) => {
  const { reason } = await readBody(request, Body);
  await report(uid, conversationId(params.id), reason);
});
