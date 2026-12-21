import { validJourneyDate } from "./calendar.ts";
import { railwayReasons, readLiveReport } from "./live-report.ts";
import { liveContext } from "./live-context.ts";
import { lokoOrigin, stationLabels } from "./live-stations.ts";
import type { Feed } from "../shared/notice.ts";
import { dateLabel } from "../shared/site.ts";

const endpoint = lokoOrigin + "/api/v1/train/live/status";
const cacheMs = 60000;
const indiaDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" });
const indiaTime = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function todayInIndia() {
  return indiaDate.format(new Date());
}

export function liveStatus() {
  const dialog = document.querySelector<HTMLDialogElement>("#liveDialog")!;
  const title = dialog.querySelector("#live-title")!;
  const form = dialog.querySelector<HTMLFormElement>("#liveForm")!;
  const date = dialog.querySelector<HTMLInputElement>("#liveDate")!;
  const check = dialog.querySelector<HTMLButtonElement>("#liveCheck")!;
  const result = dialog.querySelector<HTMLElement>("#liveResult")!;
  const bulletins = dialog.querySelector<HTMLElement>("#liveBulletins")!;
  const reasons = dialog.querySelector<HTMLElement>("#liveReasons")!;
  const stations = stationLabels();
  const context = liveContext(dialog, stations);
  const cache = new Map<string, { checked: number; report: ReturnType<typeof readLiveReport> }>();
  let rateLimitedUntil = 0;
  let train = "";
  let current: AbortController | undefined;

  function reset() {
    current?.abort();
    context.reset();
    result.replaceChildren();
    bulletins.hidden = true;
    reasons.replaceChildren();
    check.disabled = false;
    check.textContent = "Check status";
  }

  document.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const trigger = event.target.closest<HTMLButtonElement>("button[data-live-train]");
    const number = trigger?.dataset.liveTrain ?? "";
    if (!/^\d{5}$/.test(number) || dialog.open) return;
    reset();
    train = number;
    title.textContent = "Live status · " + train;
    const today = todayInIndia();
    const selected = trigger?.dataset.liveDay ?? "";
    date.max = today;
    date.value = validJourneyDate(selected) && selected <= today ? selected : today;
    dialog.showModal();
  });

  date.addEventListener("input", reset);
  dialog.addEventListener("close", () => {
    if (!dialog.open) reset();
  });

  async function loadStatus(number: string, day: string, signal: AbortSignal) {
    const key = number + "/" + day;
    const now = Date.now();
    for (const [run, entry] of cache) if (now - entry.checked >= cacheMs) cache.delete(run);
    let entry = cache.get(key);
    try {
      if (!entry) {
        if (now < rateLimitedUntil) {
          result.textContent = "Loko is busy. Try again in a minute.";
          return;
        }
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "omit",
          body: JSON.stringify({ train_number: number, date: day }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
        });
        if (signal.aborted) return;
        if (response.status === 429) {
          rateLimitedUntil = Date.now() + cacheMs;
          result.textContent = "Loko is busy. Try again in a minute.";
          return;
        }
        if (!response.ok && response.status !== 404) throw new Error();
        const report = response.ok ? readLiveReport(await response.json()) : undefined;
        if (signal.aborted) return;
        entry = { checked: Date.now(), report };
        cache.set(key, entry);
      }
      if (!entry.report || (entry.report.day && entry.report.day !== day)) {
        result.textContent = "No live report for this date. Check the journey start date or try NTES.";
        return;
      }
      const { state, label, station, delay, departureReported, updated } = entry.report;
      const heading = document.createElement("strong");
      heading.textContent = state === "running" && delay !== undefined
        ? label + (delay ? " · " + delay + " min late" : " · On time as reported") : label;
      const checked = document.createElement("small");
      checked.textContent = updated !== undefined && updated <= entry.checked
        ? "Reported " + dateLabel(indiaDate.format(updated), true) + " at " + indiaTime.format(updated) + " IST"
        : "Checked at " + indiaTime.format(entry.checked) + " IST. Station reports may lag.";
      result.replaceChildren(heading);
      if (station && (state === "running" || state === "end")) {
        const location = document.createElement("p");
        location.textContent = "Last reported station · " + stations.format(station);
        result.append(location);
        void stations.resolve([station], signal).then(() => {
          if (!signal.aborted) location.textContent = "Last reported station · " + stations.format(station);
        });
        if (state === "running" && departureReported === false) {
          const departure = document.createElement("p");
          departure.textContent = "Departure from this station hasn’t been reported yet.";
          result.append(departure);
        }
      }
      result.append(checked);
      context.show(number, day, entry.report);
    } catch {
      if (!signal.aborted) result.textContent = "Live status is unavailable. Try again or check NTES.";
    }
  }

  async function loadBulletins(number: string, day: string, signal: AbortSignal) {
    try {
      const params = new URLSearchParams({ q: number, date: day });
      const response = await fetch("/api/notices?" + params, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      });
      if (!response.ok) throw new Error();
      const { items } = await response.json() as Feed;
      if (signal.aborted) return;
      const matching = railwayReasons(items, number, day);
      if (!matching.length) {
        reasons.textContent = "No matching railway bulletin with a reason.";
        return;
      }
      const list = document.createElement("ul");
      for (const item of matching) {
        const row = document.createElement("li");
        const reason = document.createElement("p");
        reason.textContent = item.status + " · " + item.reason;
        const source = document.createElement("a");
        source.href = item.source;
        source.target = "_blank";
        source.rel = "noopener";
        source.textContent = item.rangeEnd ? "See bulletin for affected trips" : "Read railway bulletin";
        row.append(reason, source);
        list.append(row);
      }
      reasons.replaceChildren(list);
    } catch {
      if (!signal.aborted) reasons.textContent = "Couldn’t check railway bulletins.";
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const day = date.value;
    if (!train || !validJourneyDate(day) || day > todayInIndia() || check.disabled) return;
    current?.abort();
    context.reset();
    current = new AbortController();
    const { signal } = current;
    check.disabled = true;
    check.textContent = "Checking…";
    result.textContent = "Looking up train status…";
    bulletins.hidden = false;
    reasons.textContent = "Checking railway bulletins…";
    await Promise.all([loadStatus(train, day, signal), loadBulletins(train, day, signal)]);
    if (signal.aborted) return;
    check.disabled = false;
    check.textContent = "Refresh status";
  });
}
