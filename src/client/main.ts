import "./style.css";
import { journeyCalendar, validJourneyDate } from "./calendar.ts";
import { clearSchedule, showSchedule } from "./schedule.ts";
import { liveStatus, todayInIndia } from "./live-status.ts";
import {
  TrainFront, Search, MapPin, Info, CalendarDays, ChevronDown, ChevronRight,
  CalendarClock, Clock3, Route, CircleX, Ticket, X, ArrowUpRight, ArrowRight, Copy,
  Check, ChevronLeft, List, SlidersHorizontal, Activity, createElement, type IconNode,
} from "lucide";
import { renderStationTimings, renderTimetable } from "../shared/timetable.ts";
import { renderJourneyField } from "../shared/journey-field.ts";
import { dateLabel, journeys, noticePath } from "../shared/site.ts";
import { statuses, type Feed, type PublishedNotice, type Status } from "../shared/notice.ts";

const icons: Record<string, IconNode> = {
  pin: MapPin, info: Info, front: TrainFront,
  calendar: CalendarDays, down: ChevronDown, search: Search,
  x: X, left: ChevronLeft, right: ChevronRight, external: ArrowUpRight, sliders: SlidersHorizontal, activity: Activity,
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
liveStatus();

const query = document.querySelector<HTMLInputElement>("#query")!;
const dateButton = document.querySelector<HTMLButtonElement>("#dateButton")!;
const filterButton = document.querySelector<HTMLButtonElement>("#filterButton")!;
const filterDialog = document.querySelector<HTMLDialogElement>("#filterDialog")!;
const clearQuery = document.querySelector<HTMLButtonElement>("#clearQuery")!;
const filters = document.querySelector<HTMLElement>("#filters")!;
const activeView = document.querySelector<HTMLAnchorElement>("#activeView")!;
const archiveView = document.querySelector<HTMLAnchorElement>("#archiveView")!;
const reset = document.querySelector<HTMLButtonElement>("#reset")!;
const more = document.querySelector<HTMLButtonElement>("#more")!;
const feed = document.querySelector<HTMLElement>("#feed")!;
const feedback = document.querySelector<HTMLElement>("#feedback")!;
const modal = document.querySelector<HTMLDialogElement>("#modal")!;
const body = document.querySelector<HTMLElement>("#modalBody")!;
const modalTitle = document.querySelector<HTMLElement>("#modal-title")!;
const card = document.querySelector<HTMLTemplateElement>("#card")!;
const feedViews = [[activeView, false], [archiveView, true]] as const;
const dayFormat = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const liveLookup = document.querySelector<HTMLButtonElement>("#liveLookup");

function renderRoute(item: PublishedNotice, heading: HTMLElement) {
  const destination = document.createElement("span");
  destination.className = "destination";
  const name = document.createElement("span");
  name.textContent = item.to;
  destination.append(icon(ArrowRight), name);
  heading.append(item.from, destination);
}

function statusLabel(item: PublishedNotice) {
  return item.status === "Cancelled" && /partial/i.test(item.change) ? "Partly cancelled" : item.status;
}

function noticeSummary(item: PublishedNotice) {
  const { change, impact, status, arrival, terminatesAt } = item;
  if (status === "Delayed") {
    const delay = /^\+(\d+) min$/.exec(change);
    if (delay && impact === "Planned delay en route") {
      const minutes = Number(delay[1]);
      const hours = Math.floor(minutes / 60);
      const duration = [hours ? hours + " hr" : "", minutes % 60 ? (minutes % 60) + " min" : ""].filter(Boolean).join(" ");
      if (duration) return duration + " delay en route";
    }
  }
  if (status === "Diverted" && /^Via /i.test(impact)) return impact;
  if (status === "Cancelled" && terminatesAt) return "Service ends at " + terminatesAt;
  if (status === "Cancelled" && change === "Full route") return impact;
  if (status === "Stop added" && change === "Additional stop") return "New stop at " + impact;
  if (status === "Special" && /^\d{2}:\d{2}$/.test(change) && /^Departs from /i.test(impact)) {
    return "Departs " + change + (arrival ? " · Arrives " + arrival : "");
  }
  return change === impact ? change : change + " · " + impact;
}

function renderCard(item: PublishedNotice) {
  const article = card.content.firstElementChild!.cloneNode(true) as HTMLElement;
  article.dataset.status = item.status;
  article.querySelector(".number")!.append(item.number);
  article.querySelector(".status")!.append(icon(statusIcons[item.status]), statusLabel(item));
  renderRoute(item, article.querySelector(".route")!);
  article.querySelector(".effect")!.textContent = noticeSummary(item);
  const dates = article.querySelector<HTMLElement>(".dates")!;
  if (item.effectiveFrom || item.rangeEnd) {
    dates.textContent = journeys(item);
    dates.hidden = false;
  } else if (item.dates.length > 1) {
    const others = item.dates.length - 1;
    dates.textContent = "+" + others + (others === 1 ? " other date" : " other dates");
    dates.hidden = false;
  }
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
  modalTitle.textContent = "Train notice";
  const heading = document.createElement("div");
  heading.className = "notice-head";
  heading.dataset.status = item.status;
  const number = document.createElement("span");
  number.className = "number";
  number.append(icon(TrainFront), item.number);
  const status = document.createElement("span");
  status.className = "status";
  status.append(icon(statusIcons[item.status]), statusLabel(item));
  heading.append(number, status);
  const route = document.createElement("h3");
  route.className = "route";
  renderRoute(item, route);
  const name = document.createElement("p");
  name.className = "notice-name";
  name.textContent = item.name;
  const impact = document.createElement("div");
  impact.className = "notice-impact";
  const summary = document.createElement("strong");
  summary.textContent = noticeSummary(item);
  impact.append(summary);
  if (item.reason) {
    const reason = document.createElement("p");
    reason.textContent = item.reason;
    impact.append(reason);
  }
  body.replaceChildren(heading, route, name, impact);
  if (!item.sample) {
    const live = document.createElement("button");
    live.type = "button";
    live.className = "action";
    live.dataset.liveTrain = item.number;
    live.dataset.liveDay = journeyDate || item.journeyDate;
    live.setAttribute("aria-haspopup", "dialog");
    live.append(icon(Activity), "Live train status");
    body.append(live);
  }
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
  if (item.status === "Cancelled" && item.terminatesAt) field("Cancelled service", item.impact);
  info.insertAdjacentHTML("beforeend", renderJourneyField(item));
  if (item.arrival && !summary.textContent.includes(item.arrival)) field("Arrival", item.arrival);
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
  const actions = document.createElement("div");
  actions.className = "notice-actions";
  actions.append(source, copy);
  body.append(actions);
  modal.showModal();
  modal.scrollTop = 0;
}

document.querySelector("#about")!.addEventListener("click", () => {
  const about = document.querySelector<HTMLTemplateElement>("#aboutContent")!;
  modalTitle.textContent = "About RailRelay";
  body.replaceChildren(about.content.cloneNode(true));
  addIcons(body);
  modal.showModal();
});
for (const dialog of document.querySelectorAll<HTMLDialogElement>(".sheet")) {
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });
}
modal.addEventListener("close", () => {
  const url = new URL(location.href);
  if (!url.searchParams.has("id")) return;
  if (history.state?.details) history.back();
  else {
    url.searchParams.delete("id");
    history.replaceState(null, "", url);
  }
});

let selected: Status | "" = "";
let journeyDate = "";
let archivedView = false;
let request: AbortController | undefined;
let pendingSearch: number | undefined;
let refresh: number | undefined;
const displayed = new Map<string, string>();
let feedDay = "";
let dayOffset = 0;
let feedExpanded = false;

interface DayGroup {
  cards: HTMLElement;
  button: HTMLButtonElement;
  label: HTMLElement;
  dateLabel: string;
  last: PublishedNotice;
  loading: boolean;
}

const dayGroups = new Map<string, DayGroup>();

function placeCard(item: PublishedNotice, today: string) {
  if (displayed.has(item.id)) return;
  displayed.set(item.id, item.journeyDate);
  if (item.sample) document.querySelector<HTMLElement>("#sample")!.hidden = false;
  const journey = item.journeyDate || item.dates[0];
  const ongoing = item.effectiveFrom && item.dates[0] < (journeyDate || today);
  const key = ongoing ? "ongoing" : journey;
  let day = dayGroups.get(key);
  if (!day) {
    const section = document.createElement("section");
    const heading = document.createElement("h3");
    heading.className = "day-heading";
    heading.id = "notice-heading-" + key;
    section.setAttribute("aria-labelledby", heading.id);
    const journeyStart = new Date(journey + "T00:00:00Z");
    const tomorrow = new Date(today + "T00:00:00Z");
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const relative = journey === today ? "Today" : journey === tomorrow.toISOString().slice(0, 10) ? "Tomorrow" : "";
    if (ongoing) {
      heading.textContent = "Ongoing changes";
    } else if (relative) {
      const label = document.createElement("time");
      label.dateTime = journey;
      label.textContent = dayFormat.format(journeyStart);
      heading.append(relative, label);
    } else {
      heading.textContent = dateLabel(journey, true);
    }
    const cards = document.createElement("div");
    cards.className = "day-cards";
    cards.id = "notice-cards-" + key;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "day-more";
    button.hidden = true;
    button.setAttribute("aria-controls", cards.id);
    const label = document.createElement("span");
    label.textContent = "Show more";
    button.append(label, icon(ChevronDown));
    section.append(heading, cards, button);
    feed.append(section);
    const newDay = { cards, button, label, dateLabel: ongoing ? "ongoing changes" : dateLabel(journey, true), last: item, loading: false };
    button.setAttribute("aria-label", "Show more updates for " + newDay.dateLabel);
    button.onclick = () => loadMoreForDay(key, newDay);
    dayGroups.set(key, newDay);
    day = newDay;
  }
  const article = renderCard(item);
  day.cards.append(article);
  day.last = item;
  return article;
}

function updatePagination(result: Feed) {
  more.hidden = !result.more;
  more.querySelector("span")!.textContent = result.groups ? "Show more days" : "Show more updates";
  for (const group of result.groups ?? []) {
    const day = dayGroups.get(group.key);
    if (day) day.button.hidden = !group.more;
  }
}

async function loadMoreForDay(key: string, day: DayGroup) {
  if (!request || day.loading || pendingSearch !== undefined) return;
  const { signal } = request;
  const params = currentFilters();
  if (!journeyDate) params.set("scope", "active");
  params.set("group", key);
  params.set("before", day.last.published);
  params.set("beforeId", day.last.id);
  day.loading = true;
  day.button.setAttribute("aria-disabled", "true");
  day.label.textContent = "Loading…";
  day.button.setAttribute("aria-label", "Loading updates for " + day.dateLabel);
  feedExpanded = true;
  let retry = false;
  try {
    const response = await fetch("/api/notices?" + params, { signal });
    if (!response.ok) throw new Error();
    const result: Feed = await response.json();
    if (signal.aborted) return;
    if (result.today !== feedDay) {
      load();
      return;
    }
    let first: HTMLElement | undefined;
    for (const item of result.items) {
      const article = placeCard(item, result.today);
      first ??= article;
    }
    if (document.activeElement === day.button) {
      const target = first ?? (!result.more ? day.cards.lastElementChild : undefined);
      target?.querySelector("a")?.focus();
    }
    day.button.hidden = !result.more;
    setFeedback("");
  } catch {
    retry = !signal.aborted;
  } finally {
    day.loading = false;
    day.button.removeAttribute("aria-disabled");
    day.label.textContent = retry ? "Try again" : "Show more";
    day.button.setAttribute("aria-label", (retry ? "Retry loading updates for " : "Show more updates for ") + day.dateLabel);
  }
}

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
  if (journeyDate) params.set("date", journeyDate);
  if (selected) params.set("status", selected);
  return params;
}

function clearFeed() {
  clearSchedule();
  displayed.clear();
  dayGroups.clear();
  dayOffset = 0;
  feedExpanded = false;
  feed.replaceChildren();
  document.querySelector<HTMLElement>("#sample")!.hidden = true;
}

function scheduleRefresh() {
  clearTimeout(refresh);
  refresh = window.setTimeout(() => {
    if (feedExpanded || document.hidden || document.querySelector("dialog[open]") || feed.contains(document.activeElement) ||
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
  if (liveLookup) {
    const train = params.get("q") || "";
    liveLookup.hidden = !/^\d{5}$/.test(train);
    liveLookup.dataset.liveTrain = train;
    liveLookup.dataset.liveDay = journeyDate;
    liveLookup.querySelector("span")!.textContent = "Live status for " + train;
  }
  const active = params.size > 0;
  reset.hidden = !active;
  reset.querySelector("span")!.textContent = selected && !params.has("q") && !journeyDate ? selected : "Clear filters";
  reset.setAttribute("aria-label", selected && !params.has("q") && !journeyDate ? "Remove " + selected + " filter" : "Clear filters");
  clearQuery.hidden = !query.value;
  filterButton.classList.toggle("is-filtered", Boolean(selected));
  filterButton.setAttribute("aria-label", selected ? "Filter by update type, " + selected + " selected" : "Filter by update type");
  document.querySelector("#feedTitle")!.textContent = archivedView ? "Archived updates"
    : active ? "Matching updates" : "Updates by journey date";
  for (const [link, archived] of feedViews) {
    link.href = feedUrl(archived).href;
    if (archivedView === archived) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  // A date search from the main feed can also find archived notices for that day.
  if (archivedView) params.set("scope", "archive");
  else {
    params.set("grouped", "1");
    if (!journeyDate) params.set("scope", "active");
  }
  document.querySelector("#dateLabel")!.textContent = journeyDate ? dateLabel(journeyDate) : "Any date";
  dateButton.classList.toggle("is-filtered", Boolean(journeyDate));
  dateButton.setAttribute("aria-label", journeyDate ? "Journey start date, " + dateLabel(journeyDate, true) : "Journey start date, any date");
  for (const filter of filters.querySelectorAll("button")) {
    const pressed = filter.dataset.status === selected;
    filter.setAttribute("aria-pressed", String(pressed));
    filter.querySelector(".selected-icon")?.toggleAttribute("hidden", !pressed);
  }
  if (mode === "append") {
    params.set("offset", String(dayOffset || displayed.size));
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
    if (mode === "append" && feedDay !== result.today) {
      load();
      return;
    }
    if (mode === "refresh") {
      const ids = [...displayed.keys()];
      if (feedDay === result.today && result.items.length === ids.length &&
          result.items.every((item, i) => item.id === ids[i] && displayed.get(item.id) === item.journeyDate)) {
        updatePagination(result);
        return;
      }
      clearFeed();
    }
    feedDay = result.today;
    for (const item of result.items) placeCard(item, result.today);
    dayOffset += result.groups?.length ?? 0;
    if (mode === "append" && result.groups) feedExpanded = true;
    updatePagination(result);
    const term = params.get("q") ?? "";
    const pastOnly = !journeyDate && result.items.every(item => item.journeyDate < result.today);
    const exact = /^\d{5}$/.test(term);
    const name = /^[\p{L}][\p{L} .'-]{3,59}$/u.test(term);
    if (!archivedView && mode !== "append" && !selected && ((exact && pastOnly) || (!displayed.size && (exact || name)))) {
      setFeedback("");
      await showSchedule(term, journeyDate, signal, number => {
        query.value = number;
        applyFilters();
      });
    } else if (displayed.size) setFeedback("");
    else if (active) setFeedback("No notices found for these filters.");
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
  journeyDate = "";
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
  for (const value of ["", ...statuses] as const) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.status = value;
    const check = icon(Check);
    check.classList.add("selected-icon");
    button.append(icon(value ? statusIcons[value] : List), value || "All updates", check);
    button.onclick = () => {
      selected = value;
      filterDialog.close();
      applyFilters();
    };
    filters.append(button);
  }
  filterButton.onclick = () => filterDialog.showModal();
  query.oninput = () => {
    clearQuery.hidden = !query.value;
    clearTimeout(pendingSearch);
    pendingSearch = window.setTimeout(applyFilters, 180);
  };
  clearQuery.onclick = () => {
    query.value = "";
    query.focus();
    applyFilters();
  };
  const openCalendar = journeyCalendar(value => {
    journeyDate = value;
    applyFilters();
  });
  dateButton.onclick = () => openCalendar(journeyDate, feedDay || todayInIndia());
  reset.onclick = clearFilters;
  more.onclick = () => load("append");
}

async function restore() {
  const params = new URLSearchParams(location.search);
  archivedView = params.get("view") === "archive";
  query.value = params.get("q") || "";
  const value = params.get("date") || "";
  journeyDate = validJourneyDate(value) ? value : "";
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
