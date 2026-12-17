import "@fontsource/archivo-black/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-600.css";
import "./style.css";
import { clearSchedule, showSchedule } from "./schedule.ts";
import {
  TrainFront, Search, MapPin, Info, CalendarDays, ChevronDown, ChevronRight,
  CalendarClock, Clock3, Route, CircleX, Ticket, X, ArrowUpRight, ArrowRight, Copy,
  createElement, type IconNode,
} from "lucide";
import { renderStationTimings, renderTimetable } from "../shared/timetable.ts";
import { dateLabel, journeys, noticePath } from "../shared/site.ts";
import { statuses, type Feed, type PublishedNotice, type Status } from "../shared/notice.ts";

const icons: Record<string, IconNode> = {
  pin: MapPin, info: Info, front: TrainFront,
  calendar: CalendarDays, down: ChevronDown, search: Search,
  x: X, right: ChevronRight, external: ArrowUpRight,
};
const statusIcons: Record<Status, IconNode> = {
  Rescheduled: CalendarClock, Delayed: Clock3, Diverted: Route, Cancelled: CircleX, Special: Ticket,
  "Stop added": MapPin, "Service change": Info,
};

function icon(node: IconNode) {
  const svg = createElement(node);
  svg.setAttribute("aria-hidden", "true");
  return svg;
}

function addIcons(parent: ParentNode) {
  parent.querySelectorAll<HTMLElement>("[data-icon]").forEach(el => {
    el.replaceWith(icon(icons[el.dataset.icon!]));
  });
}
addIcons(document);

const query = document.querySelector<HTMLInputElement>("#query")!;
const date = document.querySelector<HTMLInputElement>("#date")!;
const filters = document.querySelector<HTMLElement>("#filters")!;
const activeView = document.querySelector<HTMLAnchorElement>("#activeView")!;
const archiveView = document.querySelector<HTMLAnchorElement>("#archiveView")!;
const reset = document.querySelector<HTMLButtonElement>("#reset")!;
const more = document.querySelector<HTMLButtonElement>("#more")!;
const feed = document.querySelector<HTMLElement>("#feed")!;
const feedback = document.querySelector<HTMLElement>("#feedback")!;
const modal = document.querySelector<HTMLDialogElement>("#modal")!;
const body = document.querySelector<HTMLElement>("#modalBody")!;
const card = document.querySelector<HTMLTemplateElement>("#card")!;
const feedViews = [[activeView, false], [archiveView, true]] as const;
function cardDate(item: PublishedNotice, today: string) {
  if (!item.journeyDate || !today) return journeys(item);
  const past = item.archived || item.journeyDate < today;
  if (item.effectiveFrom) return journeys(item);
  if (item.rangeEnd) {
    const prefix = past ? "Past · " : item.dates[0] <= today ? "Active · " : "";
    return prefix + journeys(item);
  }
  const label = dateLabel(item.journeyDate, true);
  const prefix = past ? "Past · " : item.journeyDate === today ? "Today · " : "";
  const others = item.dates.length - 1;
  return prefix + label + (others ? " + " + others + (others === 1 ? " date" : " dates") : "");
}

function renderCard(item: PublishedNotice, today: string) {
  const article = card.content.firstElementChild!.cloneNode(true) as HTMLElement;
  article.dataset.status = item.status;
  article.querySelector(".number")!.textContent = item.number;
  article.querySelector(".status")!.append(icon(statusIcons[item.status]), item.status);
  article.querySelector("h3")!.textContent = item.name;
  article.querySelector(".route")!.append(item.from, icon(ArrowRight), item.to);
  article.querySelector(".effect strong")!.textContent = item.change;
  article.querySelector(".effect span")!.textContent = item.impact;
  article.querySelector(".dates")!.append(cardDate(item, today));
  const details = article.querySelector<HTMLAnchorElement>(".details")!;
  details.href = noticePath(item.id);
  details.setAttribute("aria-label", "Details for " + item.number + " · " + item.name);
  details.addEventListener("click", event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const url = new URL(location.href);
    url.searchParams.set("id", item.id);
    history.pushState({ details: true }, "", url);
    showNotice(item);
  });
  addIcons(article);
  return article;
}

function showNotice(item: PublishedNotice) {
  const title = document.createElement("h2");
  title.id = "modal-title";
  title.textContent = item.number + " · " + item.name;
  body.replaceChildren(title);
  const info = document.createElement("dl");
  function field(label: string, value?: string) {
    if (!value) return;
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    description.textContent = value;
    info.append(term, description);
  }
  if (item.archived) field("Notice status", "Archived");
  field("Route", item.from + " → " + item.to);
  field(item.status, item.change + " · " + item.impact);
  field(item.effectiveFrom ? "Effective date" : item.rangeEnd ? "Journey window" : "Journey start dates", journeys(item, true));
  field("Arrival", item.arrival);
  field("Reason", item.reason);
  field("Via", item.via);
  field("Skipped stops", item.skipped);
  field(item.sample ? "Sample notice" : "Added to RailRelay", new Date(item.published).toLocaleString("en-IN", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
  }) + " IST");
  const source = document.createElement("a");
  source.href = item.source;
  source.target = "_blank";
  source.rel = "noopener";
  source.append(new URL(item.source).hostname.endsWith(".indianrailways.gov.in")
    ? "Railway bulletin" : "Community source", icon(ArrowUpRight));
  const copy = document.createElement("button");
  copy.className = "action";
  copy.append(icon(Copy), "Copy link");
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(new URL(noticePath(item.id), location.origin).href);
      copy.textContent = "Link copied";
    } catch {
      copy.textContent = "Copy the address from your browser";
    }
  };
  field("Terminates at", item.terminatesAt);
  body.append(info);
  if (item.stationTimings?.length) body.insertAdjacentHTML("beforeend", renderStationTimings(item.stationTimings));
  if (item.addedStops?.length) body.insertAdjacentHTML("beforeend", renderTimetable(item.addedStops, true));
  if (item.stops?.length) body.insertAdjacentHTML("beforeend", renderTimetable(item.stops));
  body.append(source, copy);
  modal.showModal();
}

document.querySelector("#about")!.addEventListener("click", () => {
  const about = document.querySelector<HTMLTemplateElement>("#aboutContent")!;
  body.replaceChildren(about.content.cloneNode(true));
  addIcons(body);
  modal.showModal();
});
modal.addEventListener("click", event => {
  if (event.target === modal) modal.close();
});
modal.addEventListener("close", () => {
  const url = new URL(location.href);
  if (!url.searchParams.has("id")) return;
  if (history.state?.details) history.back();
  else {
    url.searchParams.delete("id");
    history.replaceState(null, "", url);
  }
});

let selected = "";
let archivedView = false;
let request: AbortController | undefined;
let pendingSearch: number | undefined;
let refresh: number | undefined;
const displayed = new Map<string, string>();
let feedDay = "";

function setFeedback(message: string, action?: string) {
  feedback.className = message ? "message" : "sr-only";
  feedback.textContent = message || displayed.size + " notices displayed";
  if (action) {
    const button = document.createElement("button");
    button.className = "action";
    button.textContent = action;
    button.onclick = action === "Try again" ? () => load() : clearFilters;
    feedback.append(button);
  }
}

function currentFilters() {
  const params = new URLSearchParams();
  if (query.value.trim()) params.set("q", query.value.trim());
  if (date.value) params.set("date", date.value);
  if (selected) params.set("status", selected);
  return params;
}

function clearFeed() {
  clearSchedule();
  displayed.clear();
  feed.replaceChildren();
  document.querySelector<HTMLElement>("#sample")!.hidden = true;
}

function scheduleRefresh() {
  clearTimeout(refresh);
  refresh = window.setTimeout(() => {
    if (document.hidden || modal.open || feed.contains(document.activeElement) ||
        pendingSearch !== undefined || location.search.includes("id=")) {
      scheduleRefresh();
    } else {
      load("refresh");
    }
  }, 60000);
}

async function load(mode: "first" | "append" | "refresh" = "first") {
  clearTimeout(refresh);
  clearTimeout(pendingSearch);
  pendingSearch = undefined;
  request?.abort();
  request = new AbortController();
  const { signal } = request;
  const params = currentFilters();
  const active = params.size > 0;
  reset.hidden = !active;
  document.querySelector("#feedTitle")!.textContent = archivedView ? "Archived updates"
    : active ? "Matching updates" : "Updates by journey date";
  for (const [link, archived] of feedViews) {
    link.href = feedUrl(archived).href;
    if (archivedView === archived) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  // A date search from the main feed can also find archived notices for that day.
  if (archivedView) params.set("scope", "archive");
  else if (!date.value) params.set("scope", "active");
  document.querySelector("#dateLabel")!.textContent = date.value ? dateLabel(date.value, true) : "Any date";
  for (const filter of filters.querySelectorAll("button")) {
    filter.setAttribute("aria-pressed", String(filter.dataset.status === selected));
  }
  if (mode === "append") {
    params.set("offset", String(displayed.size));
  } else if (mode === "first") {
    clearFeed();
    setFeedback("Loading notices…");
  }
  if (mode !== "refresh") more.hidden = true;
  try {
    const response = await fetch("/api/notices?" + params, { signal });
    if (!response.ok) throw new Error();
    const result: Feed = await response.json();
    if (signal.aborted) return;
    if (mode === "refresh") {
      const ids = [...displayed.keys()];
      if (feedDay === result.today && result.items.length === ids.length &&
          result.items.every((item, i) => item.id === ids[i] && displayed.get(item.id) === item.journeyDate)) return;
      clearFeed();
    }
    feedDay = result.today;
    for (const item of result.items) {
      if (displayed.has(item.id)) continue;
      displayed.set(item.id, item.journeyDate);
      if (item.sample) document.querySelector<HTMLElement>("#sample")!.hidden = false;
      feed.append(renderCard(item, result.today));
    }
    more.hidden = !result.more;
    const term = params.get("q") ?? "";
    const pastOnly = !date.value && result.items.every(item => item.journeyDate < result.today);
    const exact = /^\d{5}$/.test(term);
    const name = /^[\p{L}][\p{L} .'-]{3,59}$/u.test(term);
    if (!archivedView && mode !== "append" && !selected && ((exact && pastOnly) || (!displayed.size && (exact || name)))) {
      setFeedback("");
      await showSchedule(term, date.value, signal, number => {
        query.value = number;
        applyFilters();
      });
    } else if (displayed.size) setFeedback("");
    else if (active) setFeedback("No notices found for these filters.", "Clear filters");
    else setFeedback(archivedView ? "No archived updates yet." : "No active notices.");
  } catch {
    if (!signal.aborted && mode !== "refresh") setFeedback("Couldn’t load updates.", "Try again");
  } finally {
    if (!signal.aborted && mode !== "append") scheduleRefresh();
  }
}

function feedUrl(archived: boolean) {
  const url = new URL("/", location.origin);
  const params = currentFilters();
  if (archived) params.set("view", "archive");
  url.search = params.toString();
  return url;
}

function applyFilters() {
  history.replaceState(null, "", feedUrl(archivedView));
  load();
}

function clearFilters() {
  query.value = "";
  date.value = "";
  selected = "";
  applyFilters();
}

if (feed) {
  for (const [link, archived] of feedViews) {
    link.addEventListener("click", event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (archivedView === archived) return;
      archivedView = archived;
      history.pushState(null, "", feedUrl(archived));
      load();
    });
  }
  for (const value of ["", ...statuses]) {
    const button = document.createElement("button");
    button.dataset.status = value;
    button.textContent = value || "All";
    button.onclick = () => {
      selected = value;
      applyFilters();
    };
    filters.append(button);
  }
  query.oninput = () => {
    clearTimeout(pendingSearch);
    pendingSearch = window.setTimeout(applyFilters, 180);
  };
  date.onchange = applyFilters;
  date.onclick = event => {
    if (typeof date.showPicker === "function" && navigator.userActivation.isActive) {
      event.preventDefault();
      date.showPicker();
    }
  };
  reset.onclick = clearFilters;
  more.onclick = () => load("append");
}

async function restore() {
  const params = new URLSearchParams(location.search);
  archivedView = params.get("view") === "archive";
  query.value = params.get("q") || "";
  date.value = params.get("date") || "";
  selected = statuses.find(status => status === params.get("status")) || "";
  const id = params.get("id");
  if (!id) modal.close();
  await load();
  if (!id || id !== new URLSearchParams(location.search).get("id")) return;
  try {
    const response = await fetch("/api/notices?id=" + encodeURIComponent(id));
    if (!response.ok) throw new Error();
    const { items }: Feed = await response.json();
    if (id !== new URLSearchParams(location.search).get("id")) return;
    if (items[0]) showNotice(items[0]);
    else setFeedback("This notice is unavailable.", "Show all");
  } catch {
    setFeedback("Couldn’t open this notice. Reload to retry.");
  }
}
if (feed) {
  window.addEventListener("popstate", () => {
    if (modal.open && !new URLSearchParams(location.search).has("id")) modal.close();
    else restore();
  });
  restore();
}
