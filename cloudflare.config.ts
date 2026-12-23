import { bindings, defineConfig, defineWorker } from "cf/config";
import { createWorkersResponseStoreSelfContainedConfig } from "@vinext/cloudflare/cache/config";

const cache = await createWorkersResponseStoreSelfContainedConfig({
  worker: "verified-properties-ke",
  bucket: "verified-properties-ke-response-store-cache-bodies",
});

/**
 * One origin on the apex (prompt `free-tier-hosting` part C). No fetch routes and no Vercel
 * fallthrough: the prefix split the WASM codecs forced is gone now that the browser encodes images.
 * `domains` is applied when the Worker is deployed, which only happens on the owner's explicit
 * approval — `www` is redirected to the apex by a zone Redirect Rule, so it costs no Worker request
 * and needs no second custom domain (see docs/OPERATIONS.md).
 */
export default defineConfig({
  worker: defineWorker({
    ...cache,
    name: "verified-properties-ke",
    domains: ["verifiedproperties.co.ke"],
    // Keeps the workers.dev host alive for smoke tests; adding `domains` would otherwise disable it.
    workersDev: true,
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-20",
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ...cache.env,
      ASSETS: bindings.assets(),
    },
  }),
});
