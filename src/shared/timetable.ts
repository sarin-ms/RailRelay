import type { StationTimingChange, StopTime, TimetableStop } from "./notice.ts";

export function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function timeCell(value?: StopTime) {
  if (!value) return '—';
  return escapeHtml(value.time) + (value.day > 1 ? "<small>Day " + value.day + "</small>" : "");
}

export function renderTimetable(stops: TimetableStop[], added = false) {
  const id = added ? "added-stops-title" : "timetable-title";
  const title = added ? "Additional stops" : "Stops and timings";
  const timingNote = added ? "Times in IST." : "Times in IST. Day 1 is the journey start date.";
  const rows = stops.map(stop => "<tr><th scope=\"row\">" + escapeHtml(stop.station) +
    "</th><td>" + timeCell(stop.arrival) + "</td><td>" + timeCell(stop.departure) + "</td></tr>").join("");
  return '<section class="timetable" aria-labelledby="' + id + '">' +
    '<h3 id="' + id + '">' + title + '</h3><p>' + timingNote + '</p>' +
    '<div class="table-wrap"><table aria-labelledby="' + id + '"><thead><tr><th scope="col">Station</th>' +
    '<th scope="col">Arrival</th><th scope="col">Departure</th></tr></thead><tbody>' + rows +
    '</tbody></table></div></section>';
}

export function renderStationTimings(changes: StationTimingChange[]) {
  function changeCell(previous: string, revised: string) {
    return "<td>" + escapeHtml(previous) + ' <span aria-label="changed to">→</span> <strong>' +
      escapeHtml(revised) + "</strong></td>";
  }
  const rows = changes.map(({ station, existing, revised }) =>
    '<tr><th scope="row">' + escapeHtml(station) + "</th>" +
    changeCell(existing.arrival, revised.arrival) +
    changeCell(existing.departure, revised.departure) + "</tr>",
  ).join("");
  return '<section class="timetable station-timings" aria-labelledby="station-timings-title">' +
    '<h3 id="station-timings-title">Revised station timings</h3><p>Existing → revised · Times in IST</p>' +
    '<div class="table-wrap"><table aria-labelledby="station-timings-title"><thead><tr><th scope="col">Station</th>' +
    '<th scope="col">Arrival</th><th scope="col">Departure</th></tr></thead><tbody>' + rows +
    '</tbody></table></div></section>';
}
