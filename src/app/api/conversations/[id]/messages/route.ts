import { z } from "zod";
import { sendMessage } from "@/server/chat";
import { conversationId, endpoint, readBody } from "@/server/http";
import { MESSAGES } from "@/server/rate-limit";

const Body = z.object({
  id: z.uuid(),
  text: z.string().trim().min(1, "Write a message first.").max(4000, "That message is too long."),
});

export const POST = endpoint<{ id: string }>(MESSAGES, async ({ uid, params, request }) => {
  const { id, text } = await readBody(request, Body);
  await sendMessage(uid, conversationId(params.id), id.toLowerCase(), text);
});
