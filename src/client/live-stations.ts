import { record, stationCode } from "./live-report.ts";

export const lokoOrigin = "https://lokox.devh.in";

export function stationLabels() {
  const names = new Map<string, string>();

  function format(code: string, name?: unknown) {
    if (typeof name === "string" && name.trim() && name.trim() !== code) names.set(code, name.trim());
    const known = names.get(code);
    return known ? known + " (" + code + ")" : code;
  }

  async function resolve(codes: string[], signal: AbortSignal) {
    const missing = [...new Set(codes)].filter(code => stationCode(code) && !names.has(code));
    if (!missing.length) return;
    try {
      const response = await fetch(lokoOrigin + "/api/v1/resolve/names", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request_stations: missing, request_trains: [] }),
        credentials: "omit",
        signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      });
      if (!response.ok) return;
      const stations = record(record(await response.json())?.stations);
      if (!stations || signal.aborted) return;
      for (const code of missing) format(code, stations[code]);
    } catch {
      // The station code remains available when the name lookup fails.
    }
  }

  return { format, resolve };
}
