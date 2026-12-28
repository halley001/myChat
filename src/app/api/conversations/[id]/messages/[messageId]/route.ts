import { z } from "zod";
import { deleteMessage } from "@/server/chat";
import { conversationId, endpoint, HttpError } from "@/server/http";
import { UPDATES } from "@/server/rate-limit";

export const DELETE = endpoint<{ id: string; messageId: string }>(UPDATES, async ({ uid, params }) => {
  const messageId = z.uuid().safeParse(params.messageId);
  if (!messageId.success) throw new HttpError(404, "Message not found.");
  await deleteMessage(uid, conversationId(params.id), messageId.data);
});
