import type { ScheduleResult } from "../shared/notice.ts";
import { renderTimetable } from "../shared/timetable.ts";
import { dateLabel } from "../shared/site.ts";

const panel = document.querySelector<HTMLElement>("#schedule")!;

export function clearSchedule() {
  panel.hidden = true;
  panel.replaceChildren();
}

export async function showSchedule(query: string, date: string, signal: AbortSignal, select: (number: string) => void) {
  panel.hidden = false;
  const exact = /^\d{5}$/.test(query);
  const heading = document.createElement("h3");
  heading.textContent = exact ? "No new updates for " + query : "No matching updates";
  if (date) heading.textContent += " on " + dateLabel(date, true);
  const status = document.createElement("p");
  status.textContent = "Checking the regular timetable…";
  panel.replaceChildren(heading, status);

  let result: ScheduleResult;
  try {
    const response = await fetch("/api/schedule?q=" + encodeURIComponent(query), { signal });
    if (!response.ok) throw new Error();
    result = await response.json();
  } catch {
    result = { unavailable: true };
  }
  if (signal.aborted) return;

  if ("schedule" in result) {
    const { route, stops, days } = result.schedule;
    const title = document.createElement("h4");
    title.textContent = "Regular schedule · " + route;
    const pattern = days.length === 7 ? "Daily" : days.map(day => day.slice(0, 3)).join(", ");
    status.textContent = "Usual running days · " + pattern;
    status.before(title);
    if (date) {
      const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(new Date(date));
      if (!days.includes(weekday)) {
        const warning = document.createElement("strong");
        warning.textContent = "This service isn’t normally scheduled to start on " + weekday + "s.";
        panel.append(warning);
      }
    }
    const note = document.createElement("p");
    note.textContent = "This is a reference timetable. Check live running status before travelling.";
    panel.append(note);
    panel.insertAdjacentHTML("beforeend", renderTimetable(stops));
  } else if ("choices" in result && result.choices.length) {
    status.textContent = "Choose a train to check its notices and regular timetable.";
    for (const train of result.choices) {
      const button = document.createElement("button");
      button.textContent = train.number + " · " + train.route;
      button.onclick = () => select(train.number);
      panel.append(button);
    }
  } else {
    status.textContent = "unavailable" in result ? "The timetable is temporarily unavailable." :
      "We couldn’t find a regular timetable. Check the five-digit train number.";
    if ("unavailable" in result) {
      const retry = document.createElement("button");
      retry.textContent = "Retry timetable";
      retry.onclick = () => select(query);
      panel.append(retry);
    }
  }
  const links = document.createElement("p");
  const provider = document.createElement("a");
  provider.href = "https://railgridindia.vercel.app/";
  provider.textContent = "RailGrid India";
  const ntes = document.createElement("a");
  ntes.href = "https://enquiry.indianrail.gov.in/ntes/";
  ntes.textContent = "Confirm on NTES ↗";
  links.append("Timetable lookup by ", provider, " · ", ntes);
  panel.append(links);
}
