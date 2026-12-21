import { weekdayDelays } from "./live-context-data.ts";
import { record, stationCode, type readLiveReport, type ScheduledStop } from "./live-report.ts";
import type { stationLabels } from "./live-stations.ts";

const historyCacheMs = 15 * 60_000;
type LiveReport = NonNullable<ReturnType<typeof readLiveReport>>;
interface HistoryRun {
  number: string;
  day: string;
  report: LiveReport;
  signal: AbortSignal;
}

function line(tag: "strong" | "p" | "small", text: string) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function metric(label: string, sample: { count: number; late: number; median?: number }) {
  const figure = document.createElement("dl");
  figure.className = "live-history-metric";
  const term = document.createElement("dt");
  term.textContent = label;
  const value = document.createElement("dd");
  value.append(line("strong", sample.late + " of " + sample.count), line("small", "Median " + sample.median + " min"));
  figure.append(term, value);
  return figure;
}

export function liveHistory(
  dialog: HTMLDialogElement,
  stations: ReturnType<typeof stationLabels>,
  lookup: (path: string, signal: AbortSignal, body?: { train: string }) => Promise<unknown>,
  unavailable: (element: HTMLElement, fallback: string) => void,
) {
  const button = dialog.querySelector<HTMLButtonElement>("#liveHistory")!;
  const panel = dialog.querySelector<HTMLElement>("#liveHistoryPanel")!;
  const field = panel.querySelector<HTMLElement>(".live-history-field")!;
  const picker = panel.querySelector<HTMLSelectElement>("#liveHistoryStop")!;
  const hint = panel.querySelector<HTMLElement>("#liveHistoryHint")!;
  const result = panel.querySelector<HTMLElement>("#liveHistoryResult")!;
  const retry = panel.querySelector<HTMLButtonElement>("#liveHistoryRetry")!;
  const cache = new Map<string, { data: unknown; fetched: number }>();
  let cachedTrain = "";
  let run: HistoryRun | undefined;
  let request: AbortController | undefined;
  let stops: ScheduledStop[] = [];
  let defaultStop = "";
  let loadingStops = false;

  function reset() {
    request?.abort();
    run = undefined;
    stops = [];
    defaultStop = "";
    loadingStops = false;
    panel.hidden = field.hidden = retry.hidden = true;
    button.setAttribute("aria-expanded", "false");
    picker.replaceChildren();
    hint.textContent = "";
    result.replaceChildren();
  }

  function show(journey: HistoryRun) {
    if (journey.number !== cachedTrain) cache.clear();
    cachedTrain = journey.number;
    run = journey;
  }

  async function loadHistory() {
    if (!run) return;
    const { number, day, report } = run;
    request?.abort();
    request = new AbortController();
    const signal = AbortSignal.any([request.signal, run.signal]);
    const stop = stops.find(item => item.code === picker.value);
    retry.hidden = true;
    hint.textContent = stop && stop.code === defaultStop
      ? stop.code === report.station ? "Current scheduled stop"
        : report.state === "end" ? "Scheduled destination" : "Next scheduled stop"
      : "";
    if (!stop) {
      result.textContent = "Choose a stop to see its arrival history.";
      return;
    }
    if (!stop.arrival) {
      result.textContent = stations.format(stop.code) + " has no scheduled arrival for this train. Choose another stop for arrival history.";
      return;
    }

    const { code } = stop;
    result.textContent = "Checking arrivals at " + stations.format(code) + "…";
    try {
      let history = cache.get(code);
      if (!history || Date.now() - history.fetched >= historyCacheMs) {
        const params = new URLSearchParams({ duration: "3m", station_code: code });
        const data = await lookup("/api/v1/train/" + number + "/delays?" + params, signal);
        if (signal.aborted) return;
        history = { data, fetched: Date.now() };
        cache.set(code, history);
      }
      const reportedDelay = report.state === "running" ? report.delay : undefined;
      const threshold = reportedDelay || 15;
      const summary = weekdayDelays(history.data, number, code, day, threshold);
      if (!summary) {
        result.textContent = "Loko returned no usable arrival history for " + stations.format(code) + ".";
        return;
      }
      const { weekday, same, others } = summary;
      const label = stations.format(code, record(history.data)?.station_name);
      picker.selectedOptions[0].textContent = label;
      result.replaceChildren();
      if (same.count < 4) {
        const why = !same.count ? "No arrivals were recorded for " + weekday + " starts in the past 90 days."
          : "Only " + same.count + (same.count === 1 ? " arrival was" : " arrivals were") +
            " recorded for " + weekday + " starts in the past 90 days. That’s too few to judge a pattern.";
        result.append(line("p", why));
      } else {
        const metrics = document.createElement("div");
        metrics.className = "live-history-metrics";
        metrics.append(metric(weekday + " starts", same));
        if (others.count >= 4) metrics.append(metric("Other weekdays", others));
        result.append(
          line("strong", "Arrivals " + threshold + "+ min late"),
          metrics,
          line("small", (reportedDelay ? "Using the live delay as the threshold. " : "") +
            "Past 90 days, grouped by journey start weekday."),
        );
      }
      const source = document.createElement("a");
      source.href = "https://loko.devh.in/train/delay/" + number + "/" + code + "/";
      source.target = "_blank";
      source.rel = "noopener";
      source.textContent = "View arrival records on Loko";
      result.append(source);
    } catch {
      if (signal.aborted) return;
      unavailable(result, "Couldn’t load weekday history.");
      retry.hidden = false;
    }
  }

  async function loadStops() {
    if (!run || loadingStops) return;
    const { number, report, signal } = run;
    loadingStops = true;
    retry.hidden = true;
    result.textContent = "Loading scheduled stops…";
    try {
      let choices = report.stops;
      if (!choices.some(stop => stop.arrival)) {
        const response = record(await lookup("/api/v1/train/schedule", signal, { train: number }));
        const timetable = record(response?.data) ?? response;
        if (timetable?.train_number === number && Array.isArray(timetable.stations)) {
          choices = timetable.stations.flatMap(value => {
            const stop = record(value);
            const code = stationCode(stop?.code);
            if (!code || stop?.is_stop !== true) return [];
            stations.format(code, stop.name);
            return [{ code, arrival: typeof stop.arr_time === "string" && /^\d{1,2}:\d{2}/.test(stop.arr_time) }];
          });
        }
      }
      if (signal.aborted) return;
      if (!choices.length) {
        result.textContent = "Loko has no scheduled stops for this train.";
        return;
      }
      await stations.resolve(choices.map(stop => stop.code), signal);
      if (signal.aborted) return;
      stops = choices;
      const current = stops.find(stop => stop.arrival && stop.code === report.station);
      const next = stops.find(stop => stop.arrival && stop.code === report.nextStation);
      const firstArrival = report.state === "not_started" ? stops.find(stop => stop.arrival) : undefined;
      defaultStop = report.arrivalStation ?? current?.code ?? next?.code ?? firstArrival?.code ?? "";
      const placeholder = new Option("Choose a scheduled stop", "");
      placeholder.disabled = true;
      picker.replaceChildren(placeholder, ...stops.map(stop => new Option(stations.format(stop.code), stop.code)));
      picker.value = defaultStop;
      field.hidden = false;
      await loadHistory();
    } catch {
      if (signal.aborted) return;
      unavailable(result, "Couldn’t load the scheduled stops.");
      retry.hidden = false;
    } finally {
      if (!signal.aborted) loadingStops = false;
    }
  }

  button.onclick = () => {
    panel.hidden = !panel.hidden;
    button.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden && !stops.length) void loadStops();
  };
  picker.onchange = loadHistory;
  retry.onclick = () => field.hidden ? loadStops() : loadHistory();

  return { reset, show };
}
