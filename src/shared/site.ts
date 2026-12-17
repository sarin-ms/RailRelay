import type { Notice } from "./notice.ts";

export const siteOrigin = "https://rail-relay-tau.vercel.app";

const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function dateLabel(value: string, full = false) {
  return (full ? fullDate : shortDate).format(new Date(value + "T00:00:00Z"));
}

export function journeys(notice: Notice, full = false) {
  const first = dateLabel(notice.dates[0], full);
  if (notice.effectiveFrom) return "From " + dateLabel(notice.dates[0], true);
  if (notice.rangeEnd) {
    const crossYear = notice.dates[0].slice(0, 4) !== notice.rangeEnd.slice(0, 4);
    const window = dateLabel(notice.dates[0], full || crossYear) + " – " + dateLabel(notice.rangeEnd, true);
    if (!notice.tripCount) return window;
    const trips = notice.tripCount + (notice.tripCount === 1 ? " trip" : " trips");
    return window + " · " + trips + (full ? " in this window. Check the train’s operating days." : "");
  }
  if (full) return notice.dates.map(value => dateLabel(value, true)).join(", ");
  if (notice.dates.length === 1) return dateLabel(notice.dates[0], true);
  return first + " + " + (notice.dates.length - 1) + " more";
}

export function noticePath(id: string) {
  return "/notices/" + encodeURIComponent(id);
}
