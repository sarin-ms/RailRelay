import type { Notice } from "../shared/notice.ts";
import type { RailwayDocument } from "./railway-html.ts";
import { parseJourney } from "./parse.ts";
import { addedStops, stationChanges, timetable } from "./railway-tables.ts";

export const firstRelease = "2026-11-01";

export function issueDate(paragraphs: string[]) {
  // Publication dates come only from the official masthead, never the timetable or reservation date.
  const header = paragraphs.slice(0, 4).join(" ").slice(0, 300);
  const date = /(?:^|\bS?outhern Railway\s+Press Release\s+)No\.?\s*[\d ]+[A-Z]?\s*\/\s*20\d\d\s*[-–]\s*(?:20)?\d\d\s+(\d{1,2})\.\s*(\d{1,2})\.\s*(20\d\d)\b/i.exec(header);
  return date && parseJourney(date[1] + "." + date[2] + "." + date[3]).dates[0];
}

function journey(value: string, count?: string) {
  let dates = value.replace(/\((?:(?:mon|tues|wednes|thurs|fri|satur|sun)days?|today|tomorrow|yesterday|and|[,&\s])+\)/gi, " ")
    .replace(/([a-z])(?=20\d\d)/gi, "$1 ").replace(/(\d)(st|nd|rd|th)(?=[a-z])/gi, "$1$2 ")
    .replace(/^on (?:and )?/i, "").replace(/\s+/g, " ").trim();
  dates = dates.replace(/^(?:mon|tues|wednes|thurs|fri|satur|sun)days?,?\s+(?=\d)/i, "")
    .replace(/^(?:every )?((?:mon|tues|wednes|thurs|fri|satur|sun)day)s? from /i,
    /\bto\b/i.test(dates) ? "every $1 from " : "");
  const result = parseJourney(dates + (count ? " (" + count + " services)" : ""));
  if (!result.dates.length || result.dates.length > 400) throw new Error("Invalid journey");
  return result;
}

function clock(value: string) {
  if (!/^(?:[01]?\d|2[0-3])[.:][0-5]\d$/.test(value)) throw new Error("Invalid time");
  return value.replace(".", ":").padStart(5, "0");
}

function route(number: string, description: string) {
  const name = description.replace(/\s*\((?:running )?via .+?\)/i, "").replace(/[., ]+$/, "")
    .replace(/\s*[–—]\s*|\s+-\s*|-\s+/, " – ").trim();
  const [from, destination, extra] = name.split(" – ");
  if (extra || !from || !destination || name.length > 155 || /https?:|@|\d{5}/i.test(name)) return;
  const to = destination.replace(/ (?:(?:pinakini|kerala|sampark kranti|charminar|circar|pallavan|vaigai|vivek|seshadri|nethravathi|coromandel|himsagar|one[ -]way|shatabdi|jan shatabdi|weekly|amrit bharat|duronto|garib ?rath|vande bharat|kaveri|humsafar|sabari|superfast|memu|sf|un-?reserved) )*(?:express(?: special)?|passenger|mail|special|memu)$/i, "");
  return { number, from, to, name };
}

function duration(text: string) {
  const match = /^(\d+)\s*(hours?|hrs?|minutes?|mins?)\b(?:\s*(?:and )?(\d+)\s*(?:minutes?|mins?))?/i.exec(text);
  if (!match) return;
  const minutes = Number(match[1]) * (/^h/i.test(match[2]) ? 60 : 1) + Number(match[3] ?? 0);
  if (minutes > 0 && minutes <= 1440) return minutes;
}

function service(line: string, rows: string[][]): Notice | Notice[] | undefined {
  // Ignore route headings, earlier announcements, and incidental mentions of other trains.
  const train = /\bTrain\s*No\.?\s*(\d{5})\s+(.+)/i.exec(line);
  if (!train || /https?:|@/i.test(line)) return;
  const original = /^(.+?) that left .+?on (\d{1,2}\.\d{1,2}\.20\d\d) will run on its original route\./i.exec(train[2]);
  if (original) {
    const info = route(train[1], original[1]);
    if (info) return { ...info, ...journey(original[2]), status: "Service change", change: "Original route restored",
      impact: "Diversion withdrawn" };
  }
  if (/\b(?:withdrawn|not be|restored|stands cancelled|instead of|earlier notified)\b/i.test(line)) return;
  const body = train[2].replace(/, which was earlier rescheduled to leave at .+?, will now be re-rescheduled/i, " will be rescheduled")
    .replace(/(20\d\d)\s*will\s*be\b/i, "$1 will be")
    .replace(/ +at (the \w+ day) (\d\d\.\d\d) hrs/i, " at $2 hrs $1");
  const cancelled = /^(.+?) (?:is|will be) (?:fully )?cancelled on (.+)$/i.exec(body);
  if (cancelled) {
    const trainInfo = route(train[1], cancelled[1]);
    if (trainInfo) return { ...trainInfo, ...journey(cancelled[2]), status: "Cancelled", change: "Full route", impact: "Service cancelled" };
  }
  const short = /^(.+?) will be short[ -]terminated at (.+?) on and from (.+)$/i.exec(body);
  if (short) {
    const trainInfo = route(train[1], short[1]);
    if (trainInfo) return { ...trainInfo, ...journey(short[3]), status: "Cancelled", change: "Partial cancellation",
      terminatesAt: short[2], impact: "Terminates at " + short[2] };
  }
  const noTime = /^(.+?) scheduled to leave .+? on (.+?) (?:is|will be) fully cancelled\.?$/i.exec(body);
  if (noTime) {
    const info = route(train[1], noTime[1]);
    if (info) return { ...info, ...journey(noTime[2]), status: "Cancelled", change: "Full route", impact: "Service cancelled" };
  }
  const extra = /^(.+?) will be temporarily augmented with (.{2,100}? coach(?:es)?) from (.+)$/i.exec(body);
  if (extra) {
    const info = route(train[1], extra[1]);
    if (info) return extra[3].split(/ and from /i).map(period => ({
      ...info, ...journey(period), status: "Service change", change: "Additional coaches", impact: extra[2],
    }));
  }
  const coach = /^(.+?) journey commencing (.+?) will be provided with (.+?coach(?:es)?)\.?$/i.exec(body);
  if (coach) {
    const info = route(train[1], coach[1]);
    if (info) {
      const dates = coach[2].endsWith(" " + info.from) ? coach[2].slice(0, -info.from.length).trim() : coach[2];
      return { ...info, ...journey(dates), status: "Service change", change: "Additional coaches", impact: coach[3] };
    }
  }
  const departure = /^(.{3,180}?) (will leave|leaving|scheduled to leave|(?:scheduled )?that left|which left) (?:on )?(.{2,75}?) at (\d{1,2}[.:]\d\d)\s*(?:hrs?\.?)? (.+)$/i.exec(body);
  if (!departure || /\b(?:previously|earlier|cancelled)\b/i.test(departure[1])) return;
  const [, description, action, from, time, tail] = departure;
  const info = route(train[1], description);
  if (!info) return;
  const start = clock(time);
  if (/^(?:will leave|leaving)$/i.test(action) && /\bspecial\b/i.test(info.name)) {
    const trip = /^(.+?) (?:and |& )?(?:will )?reach(?:ing)? (.{2,80}?) at (\d{1,2}[.:]\d\d)\s*hrs?\.?,?\s*(?:on )?(?:the )?((?:same|next|second|third|fourth|fifth|[2-5](?:nd|rd|th)) day)?(.*)$/i.exec(tail);
    if (!trip) return;
    const [, dates, to, end, day, suffix] = trip;
    const extension = /will be extended to run on (.+?)(?: \(|$)/i.exec(suffix);
    if (/^leaving$/i.test(action) && !extension) return;
    const count = /\((\d+) (?:services?|trips?)\)/i.exec(suffix)?.[1];
    const arrival = clock(end);
    const weekday = /^((?:mon|tues|wednes|thurs|fri|satur|sun)day)s?\b/i.exec(suffix)?.[1];
    const stops = timetable(rows, info.number, start, arrival);
    return { ...info, from, to, ...journey(extension?.[1] ?? dates, count), status: "Special", change: start,
      impact: "Departs from " + from, arrival: arrival + " IST" + (day || weekday ? " · " + (day || weekday) : ""), stops: stops.length ? stops : undefined };
  }
  const change = /^(.+?) (?:will be|is|has been|will remain|will(?= regulated)) (.+)$/i.exec(tail);
  if (!change) return;
  const base = { ...info, ...journey(change[1]) };
  const what = change[2].trim().replace(/\.$/, "");
  if (/^(?:fully )?cancel(?:led|lated)(?: in full)?$/i.test(what)) {
    return { ...base, status: "Cancelled", change: "Full route", impact: "Service cancelled" };
  }
  const termination = /^short[ -]terminated at (.+?)(?:\. The train| and |$)/i.exec(what);
  if (termination) {
    return { ...base, status: "Cancelled", change: "Partial cancellation", terminatesAt: termination[1],
      impact: "Terminates at " + termination[1] };
  }
  const diverted = /^diverted (?:to run )?via (?:via )?(.+)/i.exec(what);
  if (diverted) {
    const via = diverted[1].split(/\s+(?:with additional|skipping|duly skipping|\(skipping)\b/i)[0].replace(/[,. ]+$/, "");
    const skipped = /skipping (?:the )?(?:stoppages?|stops?) (?:at )?(.+)/i.exec(what)?.[1]
      .split(/[,.] Additional\b/i)[0].replace(/[.) ]+$/, "");
    if (!via || via.length > 500 || /\d{5}/.test(via)) return;
    return { ...base, status: "Diverted", change: "Route change", impact: "Via " + via.split(/,| and /)[0], via, skipped };
  }
  const delay = /^(?:regulated(?:\s*\/\s*delayed)?|delayed)(?: en\s?route)? (?:by|for) (.+)$/i.exec(what);
  if (delay) {
    const minutes = duration(delay[1]);
    if (minutes) return { ...base, status: "Delayed", change: "+" + minutes + " min", impact: "Planned delay en route" };
  }
  const later = /^rescheduled to leave .+? at (\d{1,2}[.:]\d\d)\s*hrs?(?: on (\d{1,2}\.\d{1,2}\.20\d\d))?/i.exec(what);
  if (later) {
    const end = clock(later[1]);
    const next = later[2] ? (Date.parse(journey(later[2]).dates[0]) - Date.parse(base.dates[0])) / 86400000 : 0;
    const minutes = (Date.parse("2000-01-01T" + end + "Z") - Date.parse("2000-01-01T" + start + "Z")) / 60000 + next * 1440;
    const claim = /late by (.+)/i.exec(what);
    if (minutes <= 0 || minutes > 1440 || (claim && duration(claim[1]) !== minutes)) return;
    return { ...base, status: "Rescheduled", change: start + " → " + end + (next ? " next day" : ""), impact: "Leaves " + minutes + " min later" };
  }
}

function tableService(row: string[], header: string, text: string): Notice | undefined {
  const match = /^(?:Train No\.? *)?(\d{5})\s+(.+)/i.exec(row[1]);
  const train = match && route(match[1], match[2]);
  if (/extension period/i.test(header)) {
    const info = row.length === 9 && /^\d{5}$/.test(row[1]) ? route(row[1], row[2] + " – " + row[3] + " Special") : train;
    if (!info) return;
    const [from, to, trips] = row.slice(-3);
    const weekday = row[row.length === 9 ? 4 : 2];
    if (!/^\d+$/.test(trips)) return;
    const dates = journey(trips === "1" ? from : "Every " + weekday + " from " + from + " to " + to, trips);
    return { ...info, ...dates, status: "Special", change: "Service extended", impact: "Additional trips" };
  }
  if (/existing train no/i.test(header) && /revised/i.test(header)) {
    const old = train || (/^\d{5}$/.test(row[1]) && route(row[1], row[2]));
    const revised = /^(?:Train No\.? *)?(\d{5})\b/i.exec(train ? row[2] : row[3])?.[1];
    const date = train ? row[3] : /with effect from journey commencing on (.+?):/i.exec(text)?.[1];
    if (old && revised && date) return { ...old, ...journey("Effective from " + date), status: "Service change",
      change: old.number + " → " + revised, impact: "New train number " + revised };
  }
  if (train && /existing composition.*revised composition/i.test(header)) {
    const date = row.at(-1)?.match(/\d{1,2}\.\d{1,2}\.20\d{2}/g);
    const composition = row.at(-2)!;
    if (date?.length === 1 && /\bcoach/i.test(composition)) return { ...train, ...journey(date[0]),
      status: "Service change", change: "Revised coaches", impact: composition };
  }
  if (/re-rescheduled.*re-regulated/i.test(header) && /^\d{5}$/.test(row[1])) {
    const info = route(row[1], row[2]);
    const mins = duration(row[4]);
    if (info && mins) return { ...info, ...journey(row[3]), status: "Service change", change: "Revised delay",
      impact: "Rescheduled or regulated by " + mins + " min" };
  }
}

function extraServices(text: string, rows: string[][]): Notice[] {
  const result: Notice[] = [];
  const pair = /additional stoppage will be provided for Train No\.?\s*(\d{5})\/(\d{5}) .+? at (.{2,70}) and (.{2,70}) stations Ex\. (.+?) with effect from (.+?) & Ex\. (.+?) with effect from (.+?20\d\d)\b/i.exec(text);
  if (pair && rows[0]?.[2] === "Station") {
    const key = (s: string) => s.toLowerCase().replace(/(.)\1+/g, "$1");
    for (const col of [0, 4]) {
      const number = pair[col ? 2 : 1];
      const description = rows[0][col]?.split(number)[1];
      const info = description && route(number, description);
      if (!info || info.from !== pair[col ? 7 : 5]) continue;
      const stops = rows.filter(row => row.length === 5 && [key(pair[3]), key(pair[4])].includes(key(row[2])));
      if (stops.length !== 2 || stops[0][2] === stops[1][2]) continue;
      if (col) stops.reverse();
      const addedStops = stops.map(row => {
        const [arrival, departure] = row[col].split("/");
        return { station: row[2], arrival: { time: clock(arrival), day: 1 }, departure: { time: clock(departure), day: 1 } };
      });
      result.push({ ...info, ...journey("Effective from " + pair[col ? 8 : 6]), status: "Stop added",
        change: "Additional stops", impact: addedStops.map(stop => stop.station).join(", "), addedStops });
    }
  }
  const restored = /restored to its original terminal, i\.e\. ([^,]+),/i.exec(text);
  if (restored && /journey commencing/i.test(rows[0]?.[1])) {
    for (const [description, date] of rows.slice(1)) {
      const pair = /^(\d{5}) (.+)/.exec(description);
      const info = pair && route(pair[1], pair[2]);
      if (info && /^\d/.test(date)) result.push({ ...info, ...journey("Effective from " + date), status: "Service change",
        change: "Terminal restored", impact: restored[1] });
    }
  }
  const frequency = /Train No\.? (\d{5})\/(\d{5}) (.+?) [–-] (.+?) [–-] .+?will be restored to operate ([a-z]+ days a week \(except \w+\)) with effect from (.+?)\./i.exec(text);
  if (frequency) {
    const [, a, b, from, to, pattern, date] = frequency;
    for (const [number, start, end] of [[a, from, to], [b, to, from]]) {
      const info = route(number, start + " – " + end);
      if (info) result.push({ ...info, ...journey("Effective from " + date), status: "Service change",
        change: "Frequency restored", impact: pattern });
    }
  }
  if (/extended service/i.test(text) && rows[0]?.[2] === "Station") {
    for (const column of [0, 4]) {
      const header = /Train No\.?\s*(\d{5}) (.+?) with effect from journey commencing on (.+)/i.exec(rows[0][column]);
      if (!header) continue;
      const info = route(header[1], header[2]);
      if (!info) continue;
      const first = rows[column ? rows.length - 1 : 1];
      const last = rows[column ? 1 : rows.length - 1];
      const stops = timetable(rows, info.number, clock(first[column]), clock(last[column]));
      if (stops.length) result.push({ ...info, from: first[2], to: last[2], ...journey("Effective from " + header[3]),
        status: "Service change", change: "Route extended", impact: first[2] + " → " + last[2], stops });
    }
  }
  return result;
}

export function parseRelease({ paragraphs, rows }: RailwayDocument, today: string) {
  const issued = issueDate(paragraphs);
  if (!issued || issued < firstRelease || issued > today) return;
  const text = paragraphs.join(" ");
  const notices: Notice[] = [];
  let review = false;
  function collect(extract: () => Notice | Notice[] | undefined) {
    try {
      const items = extract();
      if (items) notices.push(...(Array.isArray(items) ? items : [items]));
    } catch {
      // A malformed date or time must not suppress the other trains in the release.
      review = true;
    }
  }
  collect(() => addedStops(rows, text));
  collect(() => stationChanges(rows, text));
  collect(() => extraServices(text, rows));
  const header = rows[0]?.join(" ") ?? "";
  for (const row of rows.slice(1)) collect(() => tableService(row, header, text));
  for (const line of paragraphs) collect(() => service(line, rows));

  // A stated trial period takes precedence over an open-ended table heading.
  const trial = /for a period of (six|three|one|\d+) months?\b/i.exec(text);
  for (const item of notices) {
    if (trial && item.status === "Stop added" && item.effectiveFrom) {
      const months = ({ one: 1, three: 3, six: 6 } as Record<string, number>)[trial[1].toLowerCase()] ?? Number(trial[1]);
      if (!months || months > 120) return;
      const end = new Date(item.dates[0]);
      const day = end.getUTCDate();
      end.setUTCMonth(end.getUTCMonth() + months, 1);
      end.setUTCDate(Math.min(day - 1, new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()));
      delete item.effectiveFrom;
      item.rangeEnd = end.toISOString().slice(0, 10);
    }
  }
  const found = new Set(notices.map(item => item.number));
  const numbers = (text + " " + rows.flat().join(" ")).match(/\b\d{5}\b/g) ?? [];
  if (numbers.some(number => !found.has(number) && !notices.some(item => item.change.endsWith("→ " + number)))) review = true;
  return { issued, notices, review };
}
