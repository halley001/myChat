import { setBlocked } from "@/server/chat";
import { conversationId, endpoint } from "@/server/http";
import { UPDATES } from "@/server/rate-limit";

export const PUT = endpoint<{ id: string }>(UPDATES, ({ uid, params }) =>
  setBlocked(uid, conversationId(params.id), true),
);

export const DELETE = endpoint<{ id: string }>(UPDATES, ({ uid, params }) =>
  setBlocked(uid, conversationId(params.id), false),
);
