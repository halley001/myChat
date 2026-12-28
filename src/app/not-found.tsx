import Link from "next/link";
import { connection } from "next/server";

export default async function NotFound() {
  await connection(); // Per request, so its scripts carry the CSP nonce.
  return (
    <main className="card">
      <h1>Page not found</h1>
      <Link className="primary" href="/">Go to myChat</Link>
    </main>
  );
}
