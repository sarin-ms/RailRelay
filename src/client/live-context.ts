import { recentTrafficStation, trafficClues } from "./live-context-data.ts";
import { stationCode, type readLiveReport } from "./live-report.ts";
import { liveHistory } from "./live-history.ts";
import { lokoOrigin, type stationLabels } from "./live-stations.ts";

const minute = 60_000;
type LiveReport = NonNullable<ReturnType<typeof readLiveReport>>;

function detail(tag: "strong" | "p" | "small", text: string) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

export function liveContext(dialog: HTMLDialogElement, stations: ReturnType<typeof stationLabels>) {
  const panel = dialog.querySelector<HTMLElement>("#liveContext")!;
  const trafficButton = dialog.querySelector<HTMLButtonElement>("#liveTraffic")!;
  const trafficResult = dialog.querySelector<HTMLElement>("#liveTrafficResult")!;
  const history = liveHistory(dialog, stations, fetchLoko, unavailable);
  let run: { number: string; day: string; report: LiveReport; signal: AbortSignal } | undefined;
  let request: AbortController | undefined;
  let map: { data: unknown; fetched: number } | undefined;
  let rateLimitedUntil = 0;

  function reset() {
    request?.abort();
    history.reset();
    run = undefined;
    panel.hidden = true;
    trafficButton.disabled = false;
    trafficResult.replaceChildren();
  }

  function show(number: string, day: string, report: LiveReport) {
    const station = stationCode(report.station);
    if (report.state === "cancelled") return;
    request = new AbortController();
    run = { number, day, report, signal: request.signal };
    history.show(run);
    trafficButton.hidden = report.state !== "running" || !station;
    panel.hidden = false;
  }

  async function fetchLoko(path: string, signal: AbortSignal, body?: { train: string }): Promise<unknown> {
    if (Date.now() < rateLimitedUntil) throw new Error();
    const response = await fetch(lokoOrigin + path, {
      credentials: "omit", signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    if (response.status === 429) {
      rateLimitedUntil = Date.now() + minute;
      throw new Error();
    }
    if (response.status === 404) return;
    if (!response.ok) throw new Error();
    return response.json();
  }

  function unavailable(element: HTMLElement, fallback: string) {
    element.textContent = Date.now() < rateLimitedUntil ? "Loko is busy. Try again in a minute." : fallback;
  }

  trafficButton.onclick = async () => {
    if (!run || trafficButton.disabled) return;
    const { number, day, report, signal } = run;
    const station = recentTrafficStation(report, Date.now());
    if (!station) {
      trafficResult.textContent = "Refresh live status to check for traffic near a recently reported station.";
      return;
    }
    trafficButton.disabled = true;
    trafficResult.textContent = "Checking nearby trains…";
    try {
      if (!map || Date.now() - map.fetched >= 5 * minute) {
        const data = await fetchLoko("/api/v1/live/map", signal);
        if (signal.aborted) return;
        map = { data, fetched: Date.now() };
      }
      const clues = trafficClues(map.data, number, day, station, report.departureReported === false, Date.now());
      if (!clues) {
        trafficResult.textContent = "Loko doesn’t have enough recent movement data to compare trains on this section.";
        return;
      }
      const sectionLabel = () => stations.format(clues.from) + " → " + stations.format(clues.to);
      const section = detail("strong", sectionLabel());
      trafficResult.replaceChildren(section);
      if (clues.opposite) {
        trafficResult.append(detail("p", "Possible crossing · Train " + clues.opposite.train +
          " was reported on this section in the opposite direction."));
      }
      if (clues.ahead) {
        trafficResult.append(detail("p", "Possible train ahead · Train " + clues.ahead.train +
          " was reported on this section in the same direction."));
      }
      if (!clues.opposite && !clues.ahead) {
        trafficResult.append(detail("p", "No recent movement report suggests a crossing or a train ahead here."));
      }
      trafficResult.append(detail("small", "These are possible explanations from movement reports. The reason for the halt remains unconfirmed."));
      await stations.resolve([clues.from, clues.to], signal);
      if (!signal.aborted) section.textContent = sectionLabel();
    } catch {
      if (!signal.aborted) unavailable(trafficResult, "Couldn’t load nearby trains.");
    } finally {
      if (!signal.aborted) trafficButton.disabled = false;
    }
  };

  return { reset, show };
}
