import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": path("./src"),
      // Only a build-time guard, which Next.js resolves itself.
      "server-only": path("./tests/empty.ts"),
    },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    // The files share one set of emulators and wipe them between tests.
    fileParallelism: false,
  },
});
