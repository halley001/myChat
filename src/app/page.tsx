import { connection } from "next/server";
import { App } from "@/components/App";
import { clientConfig } from "@/server/settings";

export default async function Page() {
  // Render per request: the page carries a fresh CSP nonce and runtime settings.
  await connection();
  return <App config={clientConfig()} />;
}
