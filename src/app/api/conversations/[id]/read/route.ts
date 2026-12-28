import { markRead } from "@/server/chat";
import { conversationId, endpoint } from "@/server/http";
import { UPDATES } from "@/server/rate-limit";

export const POST = endpoint<{ id: string }>(UPDATES, ({ uid, params }) =>
  markRead(uid, conversationId(params.id)),
);
