import type { Notice, StationTimingChange, TimetableStop } from "../shared/notice.ts";
import { parseJourney } from "./parse.ts";

const train = /^(?:train\s*(?:no\.?\s*)?)?(\d{5})\b(?!\s*\/)/i;
const stationHeading = /^stations?$/i;

// Some releases contain several tables, including both directions in a single
// table. Stop at the next header even when the column count stays the same.
function dataRows(rows: string[][], start: number, width: number) {
  const data: string[][] = [];
  for (let i = start; i < rows.length; i++) {
    const row = rows[i];
    if (row.length !== width || row.some(cell => stationHeading.test(cell) || train.test(cell))) break;
    data.push(row);
  }
  return data;
}

function times(cell: string) {
  // Weekdays appear on the first and last rows, and often at midnight.
  const value = cell.replace(/\s*\((?:mon|tue|wed|thu|fri|sat|sun)[A-Za-z,& /-]*\)?$/i, "")
    .replace(/\s*hrs?\.?$/i, "").replace(/([.:])\s+(?=\d)/g, "$1");
  const parts = value.split(/\s*[/–-]\s*/);
  if (parts.length > 2 || parts.some(part => !/^(?:[01]?\d|2[0-3])[:.][0-5]\d$/.test(part))) return [];
  return parts.map(part => part.replace(".", ":").padStart(5, "0"));
}

function readStops(rows: string[][], column: number, departure: string, arrival: string): TimetableStop[] {
  const stops: TimetableStop[] = [];
  let day = 1;
  let previous = -1;
  function event(time: string) {
    const minutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    if (minutes < previous) day++;
    // Don't interpret a typo such as 16:10 followed by 16:05 as another day.
    if (previous >= 0 && (minutes - previous + 1440) % 1440 > 720) return;
    previous = minutes;
    return { time, day };
  }

  for (const [index, row] of rows.entries()) {
    const station = row[row.length === 5 || column === 0 ? 2 : 0];
    const flag = row[column === 4 ? 3 : 1].replace(/[()\s.]/g, "").toLowerCase();
    if (/^[-–—]+$/.test(row[column]) && /^[-–—]*$/.test(flag)) continue;
    const [first, second] = times(row[column]);
    if (!station || station.length > 100 || !first) return [];
    if (index === 0) {
      if (flag !== "d" || second || first !== departure) return [];
      stops.push({ station, departure: event(first) });
    } else if (index === rows.length - 1) {
      const final = event(first);
      if (flag !== "a" || second || first !== arrival || !final) return [];
      stops.push({ station, arrival: final });
    } else {
      if (flag !== "a/d" || !second) return [];
      const arrive = event(first);
      const depart = event(second);
      if (!arrive || !depart) return [];
      stops.push({ station, arrival: arrive, departure: depart });
    }
  }
  return stops.length >= 2 ? stops : [];
}

export function timetable(rows: string[][], trainNumber: string, departure: string, arrival: string): TimetableStop[] {
  let result: TimetableStop[] = [];
  for (const [i, header] of rows.entries()) {
    let data: string[][];
    let column: number;
    if (header.length === 5 && stationHeading.test(header[2])) {
      const forward = train.exec(header[0])?.[1] === trainNumber;
      const backward = train.exec(header[4])?.[1] === trainNumber;
      if (forward === backward) continue;
      data = dataRows(rows, i + 1, 5);
      column = forward ? 0 : 4;
      if (backward) data.reverse();
    } else if (header.length === 1 && train.exec(header[0])?.[1] === trainNumber &&
      stationHeading.test(rows[i + 1]?.[0]) && /^timings?/i.test(rows[i + 1]?.[2])) {
      data = dataRows(rows, i + 2, 3);
      column = 2;
    } else if (header.length === 3 && (stationHeading.test(header[0]) || stationHeading.test(header[2]))) {
      column = stationHeading.test(header[0]) ? 2 : 0;
      if (train.exec(header[column])?.[1] !== trainNumber) continue;
      data = dataRows(rows, i + 1, 3);
    } else continue;
    const stops = readStops(data, column, departure, arrival);
    if (result.length && JSON.stringify(stops) !== JSON.stringify(result)) return [];
    result = stops;
  }
  return result;
}

function datedTrain(description: string, date: string, ongoing: boolean) {
  const header = train.exec(description);
  if (!header) return;
  const route = description.slice(header[0].length).trim().replace(/\s*[–—-]+\s*/, " – ");
  const parts = route.split(" – ");
  if (parts.length !== 2 || !parts[0] || !parts[1] || route.length > 150 || /https?:|@|\d{5}/i.test(route)) return;
  const to = parts[1].replace(/ (?:vanchinad |humsafar |uday |pearl city |pandian |silambu )?(?:superfast |sf )?(?:express(?: special)?|passenger|mail|memu|special)$/i, "");
  try {
    return { number: header[1], from: parts[0], to, name: route, ...parseJourney((ongoing ? "Effective from " : "") + date) };
  } catch {
    return;
  }
}

export function addedStops(rows: string[][], text: string): Notice[] {
  if (/\b(?:withdrawn?|withdrawal|cancelled|discontinued|until|up to|till)\b/i.test(text)) return [];
  const stations = new Map<string, string>();
  for (const match of text.matchAll(/\b(?:additional|temporary|extra|new)\s+(?:stoppage|stop|halt)s? at ([\p{L}. -]{2,80}?) (?:railway )?station\b/giu)) {
    stations.set(match[1].toLowerCase(), match[1]);
  }
  if (!stations.size) return [];

  const notices: Notice[] = [];
  const conflicts = new Set<string>();
  function add(description: string, date: string, ongoing: boolean, station: string, cell?: string) {
    if (!stations.has(station.toLowerCase())) return;
    const item = datedTrain(description, date, ongoing);
    if (!item) return;
    const stop: TimetableStop = { station };
    if (cell !== undefined) {
      const [arrival, departure] = times(cell);
      if (!arrival || !departure) return;
      stop.arrival = { time: arrival, day: 1 };
      stop.departure = { time: departure, day: 1 };
    }
    const notice: Notice = { ...item, status: "Stop added", change: "Additional stop", impact: station, addedStops: [stop] };
    for (const previous of notices) {
      if (previous.number !== notice.number || previous.impact !== station) continue;
      if (JSON.stringify(previous) === JSON.stringify(notice)) return;
      // A second date period can have different timings or no times at all.
      const end = (n: Notice) => n.effectiveFrom ? "9999-12-31" : n.rangeEnd ?? n.dates.at(-1)!;
      if (previous.dates[0] <= end(notice) && notice.dates[0] <= end(previous)) conflicts.add(item.number);
    }
    notices.push(notice);
  }

  for (const [index, header] of rows.entries()) {
    if (header.length === 5 && stationHeading.test(header[2])) {
      for (const column of [0, 4]) {
        const match = /^(.+?)\s+with effect from (?:journey commencing on )?(.+)$/i.exec(header[column]);
        if (!match) continue;
        for (const row of dataRows(rows, index + 1, 5)) add(match[1], match[2], true, row[2], row[column]);
      }
    } else if ((header.length === 4 || header.length === 3) && /train no/i.test(header[1]) && /journey commencing/i.test(header[2])) {
      const station = header.length === 4
        ? /^timings? at (.+?) (?:(?:railway )?station|in hrs)\b/i.exec(header[3])?.[1]
        : stations.size === 1 ? [...stations.values()][0] : undefined;
      if (!station || (header.length === 3 && !/\btemporary stoppage\b/i.test(text))) continue;
      for (const row of rows.slice(index + 1)) {
        if (row.length === 1 && /^(?:up|down) trains$/i.test(row[0])) continue;
        if (!train.test(row[1])) break;
        if (row.length === header.length) add(row[1], row[2], /with effect from/i.test(header[2]), station, row[3]);
      }
    } else if (header.length === 3 && /train no/i.test(header[0]) && /section/i.test(header[1])) {
      const station = /^revised dates of stoppage at (.+?)\s*\(/i.exec(header[2])?.[1];
      if (!station) continue;
      for (const row of rows.slice(index + 1)) {
        if (row.length !== 3 || !/^\d{5}$/.test(row[0])) break;
        add(row[0] + " " + row[1], row[2], false, station);
      }
    }
  }
  return notices.filter(item => !conflicts.has(item.number));
}

function stationTimes(value: string) {
  const terminal = /\s*\((arr|dep)\.?\)$/i.exec(value);
  const [first, second] = times(value.slice(0, terminal?.index));
  if (first && second && !terminal) return { arrival: first, departure: second };
  if (!first || second || !terminal) return;
  return terminal[1].toLowerCase() === "arr" ? { arrival: first, departure: "—" } : { arrival: "—", departure: first };
}

export function stationChanges(rows: string[][], text: string): Notice[] {
  const dates = [...text.matchAll(/\bwith effect from (?:the )?journey commencing on (?:and from )?(\d{1,2}[./-]\d{1,2}[./-]20\d\d)\b/gi)];
  const notices = new Map<string, Notice>();
  const conflicts = new Set<string>();
  for (const [index, header] of rows.entries()) {
    if (!/train no/i.test(header[0]) || !stationHeading.test(header[1]) ||
        !/^existing\b/i.test(header[2]) || !/^revised\b/i.test(header[3])) continue;
    const ownDate = header.length === 5 && /with effect from/i.test(header[4]);
    if (!ownDate && !(header.length === 4 && dates.length === 1)) continue;
    for (const row of rows.slice(index + 1)) {
      if (row.length !== header.length || !train.test(row[0])) break;
      const item = datedTrain(row[0], ownDate ? row[4] : dates[0][1], true);
      const station = row[1];
      const existing = stationTimes(row[2]);
      const revised = stationTimes(row[3]);
      if (!item || !station || station.length > 80 || !existing || !revised) continue;
      if ((existing.arrival === "—") !== (revised.arrival === "—") ||
          (existing.departure === "—") !== (revised.departure === "—")) continue;
      if (existing.arrival === revised.arrival && existing.departure === revised.departure) continue;
      const timing: StationTimingChange = { station, existing, revised };
      const key = item.number + "/" + item.dates[0];
      const prior = notices.get(key)?.stationTimings ?? [];
      const duplicate = prior.find(t => t.station === station);
      if (duplicate) {
        if (JSON.stringify(duplicate) !== JSON.stringify(timing)) conflicts.add(key);
        continue;
      }
      const stationTimings = [...prior, timing];
      notices.set(key, { ...item, status: "Rescheduled", change: "Station timings revised",
        impact: prior.length ? stationTimings.length + " stations" : station, stationTimings });
    }
  }
  for (const key of conflicts) notices.delete(key);
  return [...notices.values()];
}
