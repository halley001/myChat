"use client";

import { useEffect } from "react";

export default function ErrorPage({ error }: { error: Error }) {
  useEffect(() => console.error(error), [error]);
  return (
    <main className="card">
      <h1>Something went wrong</h1>
      <p>Your messages are safe. Reload the page to carry on.</p>
      <button className="primary" onClick={() => location.reload()}>Reload</button>
    </main>
  );
}
