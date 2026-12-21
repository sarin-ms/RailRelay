import { maxNoticeCount, type Notice, type StationTimingChange, type TimetableStop } from "../shared/notice.ts";

const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const monthPattern = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/gi;

function iso(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month, day));
  if (date.getUTCMonth() !== month || date.getUTCDate() !== day || year < 2000 || year > 2100) {
    throw new Error("Check the calendar date.");
  }
  return date.toISOString().slice(0, 10);
}

function expandNumericDate(_raw: string, a: string, b: string, c: string) {
  if (a.length !== 4 && c.length !== 4) throw new Error("Include a four-digit journey year.");
  const [year, day] = a.length === 4 ? [a, c] : [c, a];
  iso(Number(year), Number(b) - 1, Number(day));
  return day + " " + months[Number(b) - 1] + " " + year;
}

const malayalamMonths = [
  "ജനുവരി", "ഫെബ്രുവരി", "മാർച്ച്", "ഏപ്രിൽ", "മേയ്", "ജൂൺ", "ജൂലൈ", "ഓഗസ്റ്റ്",
  "സെപ്റ്റംബർ", "ഒക്ടോബർ", "നവംബർ", "ഡിസംബർ",
];

export function normalizeMalayalamDates(text: string) {
  const month = "(" + malayalamMonths.join("|") + ")";
  const dates = new RegExp("\\b(20\\d{2}) +" + month + " +(\\d{1,2})\\b", "gu");
  return text.replace(dates, (_, year, name, day) => day + " " + months[malayalamMonths.indexOf(name)] + " " + year)
    .replace(new RegExp("\\b(\\d{1,2}) +" + month + " +(20\\d{2})\\b", "gu"),
      (_, day, name, year) => day + " " + months[malayalamMonths.indexOf(name)] + " " + year);
}

function parseDates(value: string): Pick<Notice, "dates" | "rangeEnd"> {
  const text = normalizeMalayalamDates(value).toLowerCase()
    .replace(/\b(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})\b/g, expandNumericDate)
    .replace(/\b(?:until|till)\b/g, "to")
    .replace(/(\d)(st|nd|rd|th)\b/g, "$1")
    .replace(/\((?:mon|tues|wednes|thurs|fri|satur|sun)days?\)/g, "")
    .replace(/\b(?:from|on)\b/g, "").trim();
  const range = text.split(/\s+(?:to|through|-)\s+/);
  if (range.length === 2) {
    const [first, last] = range;
    const allMonths = [...text.matchAll(monthPattern)];
    const years = text.match(/\b20\d\d\b/g) || [];
    if (!allMonths.length || !years.length) throw new Error("Include the month and year of the range.");
    const endpoints = [first, last].map((part, index) => {
      const days = part.match(/\b\d{1,2}\b/g);
      const month = allMonths[index] ?? allMonths[0];
      if (days?.length !== 1 || /[^\s.,0-9]/.test(part.replace(monthPattern, ""))) {
        throw new Error("Check both ends of the date range.");
      }
      return iso(Number(years[index] ?? years[0]), months.indexOf(month[0].slice(0, 3)), Number(days[0]));
    });
    if (endpoints[1] < endpoints[0]) throw new Error("Check the order and years of the range.");
    return { dates: [endpoints[0]], rangeEnd: endpoints[1] };
  }

  const dates = new Set<string>();
  const groups = text.split(/(20\d{2})\b/);
  if (groups.length < 3 || !/^[.,\s]*$/.test(groups.at(-1)!)) {
    throw new Error("Include the full journey dates and year.");
  }
  for (let i = 0; i < groups.length - 1; i += 2) {
    const group = groups[i].replace(/\band\b|&/g, ",");
    const matches = [...group.matchAll(monthPattern)];
    if (!matches.length) throw new Error("Include a month for each set of dates.");
    const monthFirst = /^[,\s]*[a-z]/.test(group);
    for (const [index, match] of matches.entries()) {
      const start = monthFirst ? match.index + match[0].length : (matches[index - 1]?.index ?? 0);
      const end = monthFirst ? matches[index + 1]?.index ?? group.length : match.index;
      const days = group.slice(start, end).replace(monthPattern, "").trim().split(/[,\s]+/).filter(Boolean);
      if (!days.length || days.some(day => !/^\d{1,2}$/.test(day))) {
        throw new Error("Use a date list or one date range.");
      }
      for (const day of days) dates.add(iso(Number(groups[i + 1]), months.indexOf(match[0].slice(0, 3)), Number(day)));
    }
    const tail = group.slice(matches.at(-1)!.index + matches.at(-1)![0].length);
    if (!monthFirst && /[^,\s]/.test(tail)) throw new Error("Check the last journey date.");
  }
  return { dates: [...dates].sort() };
}

const statedDelay = /\b(?:delayed|regulated|delay|regulation)(?: en\s?route)?(?: (?:by|for|of)| *[:\-])? +(\d+) *(hours?|hrs?|minutes?|mins?)\b(?: *(?:(?:and|&) *)?(\d+) *(?:minutes?|mins?)\b)?/i;

function delayMinutes(match: RegExpMatchArray) {
  return Number(match[1]) * (/^h/i.test(match[2]) ? 60 : 1) + Number(match[3] || 0);
}

const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

type Journey = Pick<Notice, "dates" | "rangeEnd" | "tripCount" | "effectiveFrom">;

export function parseJourney(value: string): Journey {
  const effective = /^(?:effective from|with effect from|w\.?e\.?f\.?)\b[.: ]*/i;
  const ongoing = /(?:\s+onwards?|\s+until further notice)\.?$/i;
  const open = effective.test(value) || ongoing.test(value);
  value = value.replace(effective, "").replace(ongoing, "").trim();
  const count = value.match(/\s*\(\s*(\d+)\s+(?:trips?|services?)\s*\)\.?$/i);
  const tripCount = count ? Number(count[1]) : undefined;
  const schedule = value.slice(0, count?.index).trim();
  const weekly = schedule.match(/^every (\w+) from (.+)$/i);
  if (!weekly) {
    const result = parseDates(schedule);
    if (tripCount === undefined) {
      return open && !result.rangeEnd && result.dates.length === 1 ? { ...result, effectiveFrom: true } : result;
    }
    // A count alone doesn't establish which days the train operates.
    const days = result.rangeEnd
      ? (Date.parse(result.rangeEnd) - Date.parse(result.dates[0])) / 86400000 + 1
      : result.dates.length;
    if (!tripCount || tripCount > days || (!result.rangeEnd && tripCount !== days)) {
      throw new Error("Check the journey dates and number of trips.");
    }
    return result.rangeEnd ? { ...result, tripCount } : result;
  }

  const weekday = weekdays.indexOf(weekly[1].toLowerCase());
  if (weekday < 0) throw new Error("Check the weekly operating day.");
  const { dates: [start], rangeEnd } = parseDates(weekly[2]);
  if (!rangeEnd) throw new Error("Include both dates of the weekly schedule.");

  const first = new Date(start);
  const last = Date.parse(rangeEnd);
  first.setUTCDate(first.getUTCDate() + (weekday - first.getUTCDay() + 7) % 7);
  const dates: string[] = [];
  while (first.getTime() <= last) {
    dates.push(first.toISOString().slice(0, 10));
    first.setUTCDate(first.getUTCDate() + 7);
  }
  if (!dates.length || (tripCount !== undefined && dates.length !== tripCount)) {
    throw new Error("Check the operating day, date range, and number of services.");
  }
  return { dates };
}

function clock(input: string) {
  const time = input.match(/\b(\d{1,2})[:.](\d{2})\s*(am|pm)?\b/i);
  if (!time) throw new Error("Provide departure times as HH:MM with AM/PM or in 24-hour time.");
  const hour = Number(time[1]);
  const minute = Number(time[2]);
  if (minute > 59 || (time[3] ? hour < 1 || hour > 12 : hour > 23)) throw new Error("Check the departure time.");
  const h = time[3] ? hour % 12 + (time[3].toLowerCase() === "pm" ? 12 : 0) : hour;
  return { minutes: h * 60 + minute, time: String(h).padStart(2, "0") + ":" + time[2] };
}

function parseStops(lines: string[]): TimetableStop[] {
  let previous = -1;
  let day = 1;
  function event(raw: string) {
    const stamp = raw.trim().match(/^(\d{1,2}[:.]\d{2}(?:[ \t]*(?:am|pm))?)(?:[ \t]*\(([^)]+)\))?$/i);
    if (!stamp) throw new Error("Check the time format in the detailed stops.");
    const { minutes, time } = clock(stamp[1]);
    if (minutes < previous) day++;
    previous = minutes;
    return { time, day };
  }

  return lines.map((line, index) => {
    const row = line.match(/^(.+?) - (?=\d)(.+)$/);
    if (!row) throw new Error("Check the station and time in the detailed stops.");
    const [arrival, departure, extra] = row[2].split(/\s*\/\s*/);
    const station = row[1];
    if (extra !== undefined) throw new Error("Include at most one arrival and one departure per stop.");
    if (departure !== undefined) return { station, arrival: event(arrival), departure: event(departure) };
    if (/\(departure\)$/i.test(arrival) || index === 0) return { station, departure: event(arrival) };
    if (/\(arrival\)$/i.test(arrival) || index === lines.length - 1) return { station, arrival: event(arrival) };
    throw new Error("Label a single intermediate time as Arrival or Departure.");
  });
}

function attachStops(text: string, notices: Notice[], errors: string[]) {
  const headings = [...text.matchAll(/^(?:train *(?:(?:no|number)[.: ]*)?)?(\d{5})\b *[:.-]? *\p{L}[^\n]*$/gimu)];
  const timetableEnd = text.search(/^(?:coach composition|advance reservation|railfans of kerala)\b/im);
  const end = timetableEnd < 0 ? text.length : timetableEnd;
  for (const [index, header] of headings.entries()) {
    if (header.index >= end) break;
    const notice = notices.find(item => item.number === header[1]);
    if (!notice) continue;
    const sectionEnd = Math.min(headings[index + 1]?.index ?? end, end);
    const lines = text.slice(header.index + header[0].length, sectionEnd).trim().split("\n");
    try {
      if (lines.length < 2) throw new Error("Include the first and last stops as well as intermediate times.");
      notice.stops = parseStops(lines);
    } catch (error) {
      errors.push(notice.number + " · " + (error instanceof Error ? error.message : "Check the detailed stops."));
    }
  }
}

function parseStationTimings(text: string): StationTimingChange[] {
  const timingLines = [...text.matchAll(/^(?:existing|revised) timings\b/gim)];
  if (!timingLines.length) return [];

  const blocks = [...text.matchAll(/^([^\n]+)\nexisting timings *: *([^\n]+)\nrevised timings *: *([^\n]+)$/gim)];
  if (blocks.length * 2 !== timingLines.length) {
    throw new Error("Include the station followed by both existing and revised timings.");
  }

  function pair(value: string) {
    const times = value.split("/").map(time => time.trim());
    if (times.length !== 2 || times.some(time => !/^\d{1,2}[:.]\d{2}(?: *(?:am|pm))?$/i.test(time))) {
      throw new Error("Provide both arrival and departure for each set of station timings.");
    }
    const [arrival, departure] = times.map(time => clock(time).time);
    return { arrival, departure };
  }

  return blocks.map(([, label, existing, revised]) => {
    const station = label.replace(/^station *: */i, "").trim();
    if (!station || station.length > 80 ||
        /^(?:journey|date of journey|operating days?)\b|https?:|@|\d{1,2}[:.]\d{2}/i.test(station)) {
      throw new Error("Include the station name directly above its existing timings.");
    }
    return { station, existing: pair(existing), revised: pair(revised) };
  });
}

const effectiveLine = /^((?:effective from|with effect from|w\.?e\.?f\.?)\b[.: ]*(?:\n)?\d[^\n]*|(?:effective from|with effect from|w\.?e\.?f\.?)\b[.: ]*(?:\n)?[A-Za-z]{3,9} +\d[^\n]*)$/gim;

const journeyLine = /^(?:dates? of journey|journey (?:start dates?|dates?|commencing(?: dates?)?|starting)|departure dates?|operating (?:dates?|days?)|effective dates?|jco|doj|dates?)\b *[:\-]? *(?:\n)?(.+)$/gim;

export function sharedJourneyLine(intro: string) {
  const effective = [...intro.matchAll(effectiveLine)].map(match => match[1]);
  const dated = [...intro.matchAll(journeyLine)].map(match => match[1]);
  const values = [...effective, ...dated];
  return values.length === 1 ? values[0] : undefined;
}

function journeyFor(text: string, shared?: string) {
  const matches = [...text.matchAll(journeyLine), ...text.matchAll(effectiveLine)];
  if (!matches.length) {
    matches.push(...text.matchAll(/^(?:from|on)\b *:? *((?:[a-z]+ +)?\d{1,4}(?:st|nd|rd|th)?\b.+)$/gim));
  }
  if (!matches.length) {
    matches.push(...text.matchAll(/\b(?:commenc(?:ing|es)|start(?:ing|s)) (?:its |the )?journey(?: from [^,\n]{1,100}?)? on ([^.\n]*?\b20\d{2})(?=,? (?:will|is |shall)|[.]?$)/gim));
  }
  if (!matches.length) {
    const departure = text.match(/\b(?:scheduled|due) to (?:depart|leave)\b([^\n]*?)(?=\b(?:rescheduled|revised|postponed)\b)/i)?.[1];
    if (departure) {
      matches.push(...departure.matchAll(/\(([^()\n]*\b20\d{2}[^()\n]*)\)/g));
      if (!matches.length) {
        matches.push(...departure.matchAll(/\bon ([^\n]*?\b20\d{2})(?=,? (?:at|from|has|will)|[,.\s]*$)/gi));
      }
    }
  }
  if (!matches.length && shared) return parseJourney(shared.replace(/\n/g, " "));
  if (!matches.length) throw new Error("Add a journey date, e.g. Journey date: 16 January 2027.");
  if (matches.length > 1) throw new Error("Combine the journey dates on one line or split the notices.");
  return parseJourney(matches[0][1].replace(/\n/g, " "));
}

const addedStopNotice = /\b(?:(?:additional|extra|new)(?: [\w-]+){0,3} (?:stoppages?|stops?|halts?)|(?:stoppage|stop|halt) (?:is|will be|has been) added)\b/i;

function parseAddedStops(text: string) {
  const stamp = String.raw`\d{1,2}[:.]\d{2}(?: *(?:am|pm))?`;
  const row = new RegExp("^([^:\\n]{2,80}) *[:–-] *(?:arr(?:ival)?[.: ]*)?(" + stamp +
    ") *(?:-|/|to|,|;) *(?:dep(?:arture)?[.: ]*)?(" + stamp + ")[. ]*$", "gimu");
  return [...text.matchAll(row)].map(([, station, arrival, departure]): TimetableStop => {
    const a = clock(arrival);
    const d = clock(departure);
    // Both times describe the same stop. Crossing midnight does not tell us its journey day.
    return { station: station.trim(), arrival: { time: a.time, day: 1 }, departure: { time: d.time, day: 1 } };
  });
}

function parseSection(number: string, route: string, text: string, intro: string, shared?: string,
  cancellation?: CancellationScope): Notice {
  route = route.replace(/\s+(?:to|→|->)\s+/i, " - ");
  const header = route.split(/\s+-\s+/);
  if (header.length !== 2) throw new Error("Separate the origin and destination with a dash.");
  const from = header[0].trim();
  const service = header[1].match(/\s+(?:(?:kerala sampark kranti|kerala|weekly|humsafar|west coast|ernad|parsuram|intercity|vande bharat|executive)\s+)?(?:sf\s+|superfast\s+)?(?:express(?: special)?|passenger|memu|special|mail)\s*$/i);
  let to = header[1].slice(0, service?.index).trim();
  const name = service && /sampark kranti/i.test(service[0])
    ? service[0].trim()
    : route.replace(/\s+-\s+/g, " – ");
  if (!from || !to || route.length > 150 || /https?:|@/.test(route)) throw new Error("Check the train name and stations.");
  const dates = journeyFor(text, shared);
  const reason = intro.match(/^due to ([^,\n]{1,200})/im)?.[1];
  const localReason = text.match(/^reason *[:\-] *(?:due to )?(.{1,400})$/im)?.[1]
    ?? text.match(/\bdue to ([^\n]{1,400})$/im)?.[1];
  const common = { number, from, to, name, ...dates, reason: localReason ?? reason };
  if (/\b(?:restored|withdrawn|stands cancelled|will now run|not (?:be |remain )?(?:delayed|cancelled|diverted|rescheduled))\b/i.test(text)) {
    throw new Error("Check this correction before publishing.");
  }
  if (cancellation === "partial" || /\b(?:partial(?:ly)? cancel\w+|short[- ]terminat\w+)\b/i.test(text)) {
    const segment = text.match(/\bservice between (.+?) and (.+?) (?:will (?:remain|be)|is) (?:partially )?cancelled\b/i);
    const terminatesAt = text.match(/\bshort[- ]terminated at ([^.\n]+)/i)?.[1]?.trim();
    if (!segment || !terminatesAt) throw new Error("Include the short-termination station and the cancelled stretch.");
    return { ...common, status: "Cancelled", change: "Partial cancellation",
      impact: segment[1] + " → " + segment[2] + " cancelled", terminatesAt };
  }

  if (addedStopNotice.test(text) || addedStopNotice.test(intro)) {
    const addedStops = parseAddedStops(text);
    if (addedStops.length) {
      return { ...common, status: "Stop added", change: "Additional stop", addedStops,
        impact: addedStops.map(stop => stop.station).join(", ") };
    }
  }

  const stationTimings = parseStationTimings(text);
  if (stationTimings.length) {
    const impact = stationTimings.length === 1 ? stationTimings[0].station : stationTimings.length + " stations";
    return { ...common, status: "Rescheduled", change: "Station timings revised", impact, stationTimings };
  }

  const inline = text.match(/\b(?:scheduled|due) to (?:depart|leave)\b([^\n]*?)\b(?:rescheduled|revised|postponed) (?:to (?:depart|leave)|departure)\b([^\n]*)/i);
  const scheduled = text.match(/^(?:scheduled|original|existing) (?:departure|dep\.?)(?: time)? *[:\-]? *(.+)$/im);
  const revised = text.match(/^(?:revised|new|rescheduled) (?:(?:departure|dep\.?)(?: time)? *[:\-]?|time *[:\-]) *(.+)$/im);
  if (scheduled || revised || inline) {
    const oldDeparture = scheduled?.[1] ?? inline?.[1];
    const newDeparture = revised?.[1] ?? inline?.[2];
    if (!newDeparture) throw new Error("Include the revised departure.");
    const newTime = clock(newDeparture);
    const stated = text.match(statedDelay);
    const nextDay = /\bnext (?:day|morning)\b/i.test(newDeparture);
    if (!oldDeparture) {
      const delay = text.match(/^delay *[:\-] *[^\n]+$/im)?.[0].match(statedDelay);
      if (!delay) throw new Error("Include the original departure or the length of the delay.");
      const minutes = delayMinutes(delay);
      if (minutes <= 0 || minutes > 1440) throw new Error("Check the revised time, delay and departure day.");
      return { ...common, status: "Rescheduled", change: "Revised departure " + newTime.time + (nextDay ? " next day" : ""),
        impact: "Leaves " + minutes + " min later" };
    }
    const oldTime = clock(oldDeparture);
    let minutes = newTime.minutes - oldTime.minutes;
    if (nextDay) minutes += 1440;
    if (minutes <= 0 || minutes > 1440 || (stated && minutes !== delayMinutes(stated))) {
      throw new Error("Check the revised time, delay and departure day.");
    }
    return { ...common, status: "Rescheduled", change: oldTime.time + " → " + newTime.time + (nextDay ? " next day" : ""),
      impact: "Leaves " + minutes + " min later" };
  }
  const via = text.match(/diverted (?:to run )?via\s+(.+)/i)?.[1]
    ?? text.match(/^diverted route *: *(?:\n)?(.+)$/im)?.[1];
  if (via) {
    if (/^(?:stoppages?|stops?) to be skipped/i.test(via)) throw new Error("Include the diverted route.");
    const list = text.match(/^(?:stoppages?|stops?) to be skipped *:?((?:\n• .+)+)/im)?.[1];
    const skipped = list
      ? list.trim().split(/(?:^|\n)• /).filter(Boolean).join(", ")
      : text.match(/skipping (?:stoppages|stops) at (.+\.)$/im)?.[1];
    if (!skipped) throw new Error("Include a bulleted list of skipped stops or the complete skipped-stops sentence.");
    return { ...common, status: "Diverted", change: "Route change",
      impact: "Via " + via.split(/\s+-\s+|,/)[0], via, skipped };
  }
  const delay = text.match(statedDelay);
  if (delay && /^[.)! ]*(?:$|\n|[,;]|due to\b|because\b|on the same day\b)/i.test(text.slice(delay.index! + delay[0].length))) {
    const minutes = delayMinutes(delay);
    if (!minutes || minutes > 1440) throw new Error("Check the planned delay.");
    return { ...common, status: "Delayed", change: "+" + minutes + " min", impact: "Planned delay en route" };
  }
  if (/^(?:(?:(?:the )?train(?: service)? |service )?(?:will (?:be|remain)|is) )?(?:fully )?cancelled(?: in full)?(?: on (?:the )?(?:above[- ]mentioned|specified) dates)?[.]? *$/im.test(text)) {
    return { ...common, status: "Cancelled", change: "Full route", impact: "Service cancelled" };
  }
  if (cancellation === "full" && !/\b(?:cancell?ed only|short[- ]originat\w*|cancelled between|cancelled on the section)\b/i.test(text)) {
    return { ...common, status: "Cancelled", change: "Full route", impact: "Service cancelled" };
  }
  const departure = text.match(/^(?:departure[ \t]*:[ \t]*|departs[ \t]+)(.+)$/im);
  if (/special/i.test(name) && departure) {
    const arrival = text.match(/^(?:arrival[ \t]*:[ \t]*|arrives[ \t]+)(.+?) at (\d.*)$/im);
    if (arrival) to = arrival[1];
    const arrivalTime = arrival?.[2].match(/^(\d{1,2}[:.]\d{2}(?:\s*(?:am|pm))?)(?:\s+(?:on\s+)?((?:the\s+)?next day|.+?))?\.?$/i);
    const arrivalLabel = arrivalTime
      ? clock(arrivalTime[1]).time + " IST" + (arrivalTime[2] ? " · " + arrivalTime[2] : "")
      : undefined;
    return { ...common, to, status: "Special", change: clock(departure[1]).time,
      impact: "Departs from " + from, arrival: arrivalLabel };
  }
  throw new Error("Check the service change and include the full announcement.");
}

export function normalizePost(input: string) {
  const lines = input.normalize("NFKC")
    .replace(/\\([*_])|\\(?=\r?$)/gm, "$1")
    .replace(/(\d)\ufe0f?\u20e3/g, "$1. ")
    .replace(/[\u200b-\u200f\ufe0f]/g, "")
    .replace(/[–—−]/g, "-")
    .split(/\r?\n/);
  // Keep bullets inside a skipped-stations list so the advisory and credits stay out.
  let skippedList = false;
  const clean: string[] = [];
  for (const raw of lines) {
    const line = raw.replace(/[*_]/g, "").replace(/^[^\p{L}\p{N}]+/u, "").replace(/[ \t]+/g, " ").trim();
    if (!line) continue;
    if (skippedList && /^\s*(?:[*-]\s+|[•▪●])/.test(raw)) {
      clean.push("• " + line);
      continue;
    }
    skippedList = /^(?:stoppages?|stops?) to be skipped *:?$/i.test(line);
    clean.push(line);
  }
  const text = clean.join("\n");
  // A forwarded bulletin can be pasted more than once, including its footer and timetable.
  for (let i = 1; i <= clean.length / 2; i++) {
    if (clean[i] !== clean[0] || clean.length % i !== 0) continue;
    const first = clean.slice(0, i).join("\n");
    if (text === Array(clean.length / i).fill(first).join("\n")) return first;
  }
  return text;
}

export function splitTimetable(text: string) {
  const heading = /^(?:(?:detailed )?stops (?:and|&) timings|station-wise timings|detailed timetable)\b[^\n]*/im.exec(text);
  return {
    summary: heading ? text.slice(0, heading.index) : text,
    timetable: heading ? text.slice(heading.index + heading[0].length) : "",
  };
}

export function attachTimetable(timetable: string, notices: Notice[], errors: string[]) {
  if (timetable) attachStops(timetable, notices, errors);
}

type CancellationScope = "full" | "partial";

function cancellationHeading(line: string): CancellationScope | undefined {
  const kind = /^(full|partial) cancellations?\b/i.exec(line)?.[1].toLowerCase();
  return kind === "full" || kind === "partial" ? kind : undefined;
}

export function noticeSections(summary: string) {
  // Bare numbers are headings only if a station pair follows, never a train pair like 22669/22670.
  const candidates = [...summary.matchAll(/^(?:(?:\d+[.)] *)?train *(?:(?:no|number)\b[.: ]*)?|\d+[.)] *|(?=\d{5} +(?:- *)?\p{L}.+ (?:-|to|→|->) ))(\d{5})\b *[:-]? *([^\n]*)$/gimu)];
  // A sentence can repeat the preceding train number before giving its journey date.
  const sections = candidates.filter((section, i) => {
    const previous = candidates[i - 1];
    return !previous || previous[1] !== section[1] ||
      !/\b(?:commenc(?:ing|es)|start(?:ing|s)) (?:its |the )?journey\b/i.test(section[2]);
  });
  const intro = summary.slice(0, sections[0]?.index);
  let shared = sharedJourneyLine(intro);
  // An explicit date above the list is evidence that headings immediately above
  // later train entries introduce new groups. Ordinary per-train dates keep their scope.
  const datesLeadGroups = shared !== undefined;
  let cancellation = intro.trim().split("\n").map(cancellationHeading).filter(Boolean).at(-1);
  if (!cancellation && /\bfollowing (?:[\w -]+ )?(?:trains?|train services|services)\b[^.\n]*\b(?:are|will (?:be|remain)) fully cancelled\b/i.test(intro)) {
    cancellation = "full";
  }
  const entries = sections.map((section, i) => {
    const inline = /,\s*(?=(?:scheduled|due) to (?:depart|leave)\b)/i.exec(section[2]);
    const route = section[2].slice(0, inline?.index);
    const inlineDetails = inline ? section[2].slice(inline.index + inline[0].length) : "";
    const lines = (inlineDetails + summary.slice(section.index + section[0].length, sections[i + 1]?.index)).trim().split("\n");
    const scope = { shared, cancellation };
    // Read trailing headings as context for the next train, including a category
    // heading next to its date. Leave date lines inside a train's own details.
    const next: string[] = [];
    if (sections[i + 1]) {
      while (lines.length && (cancellationHeading(lines.at(-1)!) ||
        (datesLeadGroups && sharedJourneyLine(lines.at(-1)!)))) {
        next.unshift(lines.pop()!);
      }
    }
    for (const heading of next) {
      cancellation = cancellationHeading(heading) ?? cancellation;
      shared = sharedJourneyLine(heading) ?? shared;
    }
    const body = lines.join("\n");
    return {
      number: section[1], route, body, source: section[0] + "\n" + body,
      ...scope,
    };
  });
  return { intro, entries };
}

export function parseNotices(input: string) {
  const notices: Notice[] = [];
  const errors: string[] = [];
  const { summary, timetable } = splitTimetable(normalizePost(input));
  const { intro, entries } = noticeSections(summary);
  const trainLimitError = "This bulletin contains more than " + maxNoticeCount + " train notices. Split it into smaller bulletins.";
  if (!entries.length) {
    return { notices, errors: ["Include a five-digit train number and route, e.g. Train No. 12345 – Origin – Destination."] };
  }
  if (new Set(entries.map(entry => entry.number)).size > maxNoticeCount) {
    return { notices, errors: [trainLimitError] };
  }
  if (/\b(?:restoration|withdrawal|restored|withdrawn|will now run|stands cancelled|not (?:be |remain )?(?:fully )?cancelled)\b/i.test(intro)) {
    return { notices, errors: ["This appears to correct an earlier announcement. Check the original notice before publishing."] };
  }

  const seen = new Set<string>();
  for (const { number, route, body, shared, cancellation } of entries) {
    try {
      if (/read more/i.test(body)) throw new Error("Expand Read more and paste the complete notice.");
      const notice = parseSection(number, route, body, intro, shared, cancellation);
      const key = JSON.stringify(notice);
      if (seen.has(key)) continue;
      seen.add(key);
      notices.push(notice);
    } catch (error) {
      errors.push(number + " · " + (error instanceof Error ? error.message : "Check this section."));
    }
  }
  if (notices.length > maxNoticeCount) return { notices: [], errors: [trainLimitError] };
  attachTimetable(timetable, notices, errors);
  return { notices, errors: [...new Set(errors)] };
}
