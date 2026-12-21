import { recentTrafficStation, trafficClues, weekdayDelays } from "./live-context-data.ts";
import { record, stationCode, type readLiveReport } from "./live-report.ts";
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
  const historyButton = dialog.querySelector<HTMLButtonElement>("#liveHistory")!;
  const trafficResult = dialog.querySelector<HTMLElement>("#liveTrafficResult")!;
  const historyResult = dialog.querySelector<HTMLElement>("#liveHistoryResult")!;
  let run: { number: string; day: string; report: LiveReport; signal: AbortSignal } | undefined;
  let request: AbortController | undefined;
  let map: { data: unknown; fetched: number } | undefined;
  let history: { key: string; data: unknown; fetched: number } | undefined;
  let rateLimitedUntil = 0;

  function reset() {
    request?.abort();
    run = undefined;
    panel.hidden = true;
    trafficButton.disabled = historyButton.disabled = false;
    trafficResult.replaceChildren();
    historyResult.replaceChildren();
  }

  function show(number: string, day: string, report: LiveReport) {
    const station = stationCode(report.station);
    if ((!station && !report.arrivalStation) || (report.state !== "running" && report.state !== "end")) return;
    request = new AbortController();
    run = { number, day, report, signal: request.signal };
    trafficButton.hidden = report.state !== "running" || !station;
    panel.hidden = false;
  }

  async function fetchLoko(path: string, signal: AbortSignal): Promise<unknown> {
    if (Date.now() < rateLimitedUntil) throw new Error();
    const response = await fetch(lokoOrigin + path, {
      credentials: "omit", signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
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

  historyButton.onclick = async () => {
    if (!run || historyButton.disabled) return;
    const { number, day, report, signal } = run;
    const station = report.arrivalStation;
    if (!station) {
      historyResult.textContent = "Loko couldn’t identify a scheduled arrival near the last reported position.";
      return;
    }
    historyButton.disabled = true;
    historyResult.textContent = "Checking recorded arrival delays…";
    try {
      const key = number + "/" + station;
      if (history?.key !== key || Date.now() - history.fetched >= 15 * minute) {
        const params = new URLSearchParams({ duration: "3m", station_code: station });
        const data = await fetchLoko("/api/v1/train/" + number + "/delays?" + params, signal);
        if (signal.aborted) return;
        history = { key, data, fetched: Date.now() };
      }
      const reportedDelay = report.state === "running" ? report.delay : undefined;
      const threshold = reportedDelay || 15;
      const summary = weekdayDelays(history.data, number, station, day, threshold);
      if (!summary) {
        await stations.resolve([station], signal);
        if (!signal.aborted) historyResult.textContent = "Loko returned no usable arrival history for " + stations.format(station) + ".";
        return;
      }
      const { weekday, same, others } = summary;
      const label = stations.format(station, record(history.data)?.station_name);
      historyResult.replaceChildren(detail("strong", label + " arrivals · " + weekday + " starts"));
      if (station !== report.station) {
        historyResult.append(detail("small", report.state === "end" ? "Scheduled destination" : "Next scheduled stop"));
      }
      if (same.count === 0) {
        historyResult.append(detail("p", "No arrivals were recorded for " + weekday + " starts in the previous 90 days."));
      } else if (same.count < 4) {
        const samples = same.count === 1 ? "1 recorded arrival" : same.count + " recorded arrivals";
        historyResult.append(detail("p", "Only " + samples + " in the previous 90 days. There’s too little data to judge a pattern."));
      } else {
        historyResult.append(detail("p", same.late + " of " + same.count + " recorded arrivals were at least " +
          threshold + " min late. The median delay was " + same.median + " min."));
        if (others.count >= 4) {
          historyResult.append(detail("p", "On other weekdays, " + others.late + " of " + others.count +
            " were at least " + threshold + " min late. The median delay was " + others.median + " min."));
        }
        historyResult.append(detail("small", (reportedDelay ? "Compared with the currently reported delay. " : "") +
          "Recorded arrivals from the previous 90 days, grouped by the train’s journey start weekday."));
      }
      const source = document.createElement("a");
      source.href = "https://loko.devh.in/train/delay/" + number + "/" + station + "/";
      source.target = "_blank";
      source.rel = "noopener";
      source.textContent = "View arrival records on Loko";
      historyResult.append(source);
    } catch {
      if (!signal.aborted) unavailable(historyResult, "Couldn’t load weekday history.");
    } finally {
      if (!signal.aborted) historyButton.disabled = false;
    }
  };

  return { reset, show };
}
