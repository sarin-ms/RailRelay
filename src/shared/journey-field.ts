import type { Notice } from "./notice.ts";
import { journeys } from "./site.ts";
import { escapeHtml } from "./timetable.ts";

const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
const weekdayFormat = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const fullFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeZone: "UTC" });

export function renderJourneyField(notice: Notice) {
  const { dates, effectiveFrom, rangeEnd } = notice;
  if (effectiveFrom || rangeEnd || dates.length < 2) {
    const label = effectiveFrom ? "Effective date" : rangeEnd ? "Journey window" : "Journey start date";
    return "<dt>" + label + "</dt><dd>" + escapeHtml(journeys(notice, true)) + "</dd>";
  }

  const months = new Map<string, string[]>();
  for (const value of [...new Set(dates)].sort()) {
    const date = new Date(value + "T00:00:00Z");
    const label = monthFormat.format(date);
    const day = '<li><time datetime="' + escapeHtml(value) + '">' +
      '<span class="sr-only">' + escapeHtml(fullFormat.format(date)) + '</span>' +
      '<span aria-hidden="true">' + escapeHtml(weekdayFormat.format(date)) + '</span>' +
      '<strong aria-hidden="true">' + date.getUTCDate() + '</strong></time></li>';
    const days = months.get(label);
    if (days) days.push(day);
    else months.set(label, [day]);
  }
  const rows = Array.from(months, ([label, days]) =>
    '<li class="journey-month"><span class="journey-month-label">' + escapeHtml(label) + '</span>' +
    '<ul class="journey-days" role="list">' + days.join("") + '</ul></li>');
  return '<dt>Journey start dates</dt><dd><ul class="journey-months" role="list">' + rows.join("") + '</ul></dd>';
}
