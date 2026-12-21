import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig(({ mode }) => ({
  worker: {
    name: "railrelay",
    compatibilityDate: "2026-12-14",
    entrypoint: "./src/worker/index.ts",
    triggers: [triggers.scheduled({ schedule: "*/15 * * * *" }), triggers.scheduled({ schedule: "* * * * *" })],
    assets: { runWorkerFirst: ["/api/*", "/notices/*", "/terms", "/terms/", "/sitemap.xml"] },
    env: {
      ASSETS: bindings.assets(),
      AI: bindings.ai(),
      RAILWAY_SOURCE_TOKEN: bindings.secret(),
      DISCORD_PUBLIC_KEY: bindings.secret(),
      DISCORD_GUILD_ID: bindings.secret(),
      DISCORD_CONTRIBUTORS: bindings.secret(),
      DISCORD_LOG_CHANNEL_ID: bindings.secret(),
      DISCORD_BOT_TOKEN: bindings.secret(),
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
