import { bindings, defineConfig } from "cf/config";

export default defineConfig(({ mode }) => ({
  worker: {
    name: "railrelay",
    compatibilityDate: "2026-12-14",
    entrypoint: "./src/worker/index.ts",
    assets: { runWorkerFirst: ["/api/*"] },
    env: {
      DB: bindings.d1(mode === "development"
        ? { id: "e16de19c-d139-472a-bc8d-a317c143e725" }
        : { name: "railrelay" }),
    },
    observability: {
      enabled: true,
      traces: { enabled: true, headSamplingRate: 0.01 },
    },
  },
}));
