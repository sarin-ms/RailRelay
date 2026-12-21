import type { PublishedNotice } from "../shared/notice.ts";
import { validJourneyDate } from "./calendar.ts";

const statusNames = {
  running: "Running",
  end: "Journey ended",
  not_started: "Departure pending",
  cancelled: "Cancelled",
} as const;

export function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

export function stationCode(value: unknown) {
  return typeof value === "string" && /^[A-Z][A-Z0-9]{1,6}$/.test(value) ? value : undefined;
}

export function isoTimestamp(value: unknown) {
  if (typeof value !== "string" || !/T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) return;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

export function readLiveReport(value: unknown) {
  const root = record(value);
  if (!root || root.success === false) return;
  const data = record(root.data) ?? root;
  const state = data.running_status;
  if (typeof state !== "string" || !Object.hasOwn(statusNames, state)) return;

  const station = typeof data.curStn === "string" && /^[\p{L}\p{N} .'/()-]{1,90}$/u.test(data.curStn.trim())
    ? data.curStn.trim() : undefined;
  const delay = typeof data.delay === "number" && Number.isSafeInteger(data.delay) && data.delay >= 0
    ? data.delay : undefined;
  const departureReported = typeof data.departedCurStn === "boolean" ? data.departedCurStn : undefined;
  const reportedDay = typeof data.start_date === "string" ? data.start_date : "";
  const parts = /^(\d{2})-(\d{2})-(\d{4})$/.exec(reportedDay);
  const day = parts ? [parts[3], parts[2], parts[1]].join("-") : reportedDay;
  const status = state as keyof typeof statusNames;
  return {
    state: status, label: statusNames[status], station, delay, departureReported,
    updated: isoTimestamp(data.lastUpdateIsoDate),
    day: validJourneyDate(day) ? day : undefined,
  };
}

export function railwayReasons(items: PublishedNotice[], train: string, day: string) {
  return items.filter(item => {
    if (item.number !== train || item.journeyDate !== day || item.sample || !item.reason?.trim() ||
        item.status === "Special" || item.status === "Stop added") return false;
    try {
      const { protocol, hostname } = new URL(item.source);
      return protocol === "https:" && (hostname === "indianrailways.gov.in" || hostname.endsWith(".indianrailways.gov.in"));
    } catch {
      return false;
    }
  });
}
