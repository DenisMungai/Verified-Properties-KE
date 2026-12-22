import { defineConfig } from "vite";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";
import { responseStoreAdapter } from "@vinext/cloudflare/cache/response-store-adapter";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      {
        find: "@/lib/storage/image-processing",
        replacement: path.join(root, "src/lib/storage/image-processing.worker.ts"),
      },
      {
        find: "@/lib/verification/documents",
        replacement: path.join(root, "src/lib/verification/documents.worker.ts"),
      },
    ],
  },
  plugins: [
    vinext({
      cache: responseStoreAdapter({ mode: "self-contained" }),
    }),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
});
