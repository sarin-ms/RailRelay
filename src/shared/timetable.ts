import type { StopTime, TimetableStop } from "./notice.ts";

export function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function timeCell(value?: StopTime) {
  if (!value) return '—';
  return escapeHtml(value.time) + (value.day > 1 ? "<small>Day " + value.day + "</small>" : "");
}

export function renderTimetable(stops: TimetableStop[]) {
  const rows = stops.map(stop => "<tr><th scope=\"row\">" + escapeHtml(stop.station) +
    "</th><td>" + timeCell(stop.arrival) + "</td><td>" + timeCell(stop.departure) + "</td></tr>").join("");
  return '<section class="timetable" aria-labelledby="timetable-title">' +
    '<h3 id="timetable-title">Stops and timings</h3><p>Times in IST. Day 1 is the journey start date.</p>' +
    '<div class="table-wrap"><table aria-labelledby="timetable-title"><thead><tr><th scope="col">Station</th>' +
    '<th scope="col">Arrival</th><th scope="col">Departure</th></tr></thead><tbody>' + rows +
    '</tbody></table></div></section>';
}
