import { z } from "zod";
import { startConversation } from "@/server/chat";
import { endpoint, readBody } from "@/server/http";
import { LOOKUPS } from "@/server/rate-limit";

const Body = z.object({ email: z.string().trim().pipe(z.email("Enter a valid email address.").max(254)) });

export const POST = endpoint(LOOKUPS, async ({ uid, request }) => {
  const { email } = await readBody(request, Body);
  return { id: await startConversation(uid, email) };
});
