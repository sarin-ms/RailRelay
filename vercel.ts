const configuredOrigin = process.env.RAILRELAY_WORKER_URL?.trim();
const worker = configuredOrigin ? new URL(configuredOrigin) : undefined;

if (worker && (worker.protocol !== "https:" || worker.pathname !== "/" ||
  worker.username || worker.password || worker.search || worker.hash)) {
  throw new Error("RAILRELAY_WORKER_URL must be an HTTPS origin such as https://railrelay.example.workers.dev");
}

export const config = {
  framework: null,
  buildCommand: "npm run build",
  regions: ["bom1"],
  outputDirectory: ".cloudflare/output/v1/workers/default/assets",
  rewrites: worker ? [
    { source: "/api/schedule", destination: new URL("/api/schedule", worker).href },
    { source: "/api/notices", destination: new URL("/api/notices", worker).href },
    { source: "/notices/:id", destination: new URL("/notices/:id", worker).href },
    { source: "/terms", destination: new URL("/terms", worker).href },
    { source: "/sitemap.xml", destination: new URL("/sitemap.xml", worker).href },
  ] : [],
};
