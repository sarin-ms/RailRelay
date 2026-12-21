import { validJourneyDate } from "./calendar.ts";
import { isoTimestamp, record, stationCode, type readLiveReport } from "./live-report.ts";

const minute = 60_000;
const dayMs = 86_400_000;
const trafficAge = 10 * minute;
const indiaDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" });
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" });

export function recentTrafficStation(report: NonNullable<ReturnType<typeof readLiveReport>>, now: number) {
  return report.state === "running" && report.updated !== undefined && now - report.updated <= trafficAge &&
    report.updated <= now ? stationCode(report.station) : undefined;
}

export function trafficClues(value: unknown, train: string, day: string, station: string, waiting: boolean, now: number) {
  const map = record(value);
  const meta = record(map?.meta);
  const timestamp = isoTimestamp(meta?.timestamp);
  const points = map?.data;
  const observed = meta?.observedAtMs;
  if (map?.success !== true || timestamp === undefined || now - timestamp > trafficAge || timestamp > now ||
      !Array.isArray(points) || !Array.isArray(observed) || points.length !== observed.length) return;

  const dayOffset = (Date.parse(indiaDate.format(timestamp)) - Date.parse(day)) / dayMs;
  const livePoints = points.flatMap((point, i) => {
    const time: unknown = observed[i];
    if (!Array.isArray(point) || !/^\d{5}$/.test(String(point[0])) || point[8] !== 1 ||
        typeof time !== "number" || !Number.isFinite(time) || time > now || now - time > trafficAge) return [];
    const from = stationCode(point[9]);
    const to = stationCode(point[11]);
    if (!from || !to || from === to) return [];
    return [{ train: String(point[0]), dayOffset: point[2], from, to, departed: point[7], time }];
  });
  const subject = livePoints.filter(point => point.train === train && point.dayOffset === dayOffset && point.from === station);
  const section = subject[0];
  if (subject.length !== 1) return;
  const candidates = livePoints
    .filter(point => point.train !== train && point.departed === 1)
    .sort((a, b) => b.time - a.time);
  const opposite = candidates.find(point => section.to === point.from && section.from === point.to);
  const ahead = waiting && section.departed === 0
    ? candidates.find(point => section.from === point.from && section.to === point.to) : undefined;
  return { from: section.from, to: section.to, opposite, ahead };
}

function summarize(delays: number[], threshold: number) {
  delays.sort((a, b) => a - b);
  const center = Math.floor(delays.length / 2);
  const median = !delays.length ? undefined : delays.length % 2 ? delays[center]
    : Math.round((delays[center - 1] + delays[center]) / 2);
  return { count: delays.length, late: delays.filter(delay => delay >= threshold).length, median };
}

export function weekdayDelays(value: unknown, train: string, station: string, day: string, threshold: number) {
  const data = record(value);
  if (data?.train_no !== train || data.station_code !== station || !Array.isArray(data.data)) return;
  const end = Date.parse(day);
  const start = end - 90 * dayMs;
  const selectedDay = new Date(end).getUTCDay();
  const recorded = new Map<string, number | null>();
  for (const row of data.data) {
    const item = record(row);
    if (!item || typeof item.date !== "string" || !validJourneyDate(item.date) ||
        typeof item.delay_min !== "number" || !Number.isFinite(item.delay_min)) continue;
    const when = Date.parse(item.date);
    if (when < start || when >= end) continue;
    const delay = Math.max(0, item.delay_min);
    const previous = recorded.get(item.date);
    recorded.set(item.date, previous === undefined || previous === delay ? delay : null);
  }
  const same: number[] = [];
  const others: number[] = [];
  for (const [date, late] of recorded) {
    if (late === null) continue;
    (new Date(date).getUTCDay() === selectedDay ? same : others).push(late);
  }
  return { weekday: weekday.format(end), same: summarize(same, threshold), others: summarize(others, threshold) };
}
