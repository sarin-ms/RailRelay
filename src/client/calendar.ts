import { dateLabel } from "../shared/site.ts";

const monthFormat = new Intl.DateTimeFormat("en-GB", {
  month: "long", year: "numeric", timeZone: "UTC",
});

export function validJourneyDate(value: string) {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function journeyCalendar(onSelect: (value: string) => void) {
  const dialog = document.querySelector<HTMLDialogElement>("#dateDialog")!;
  const monthLabel = document.querySelector<HTMLElement>("#monthLabel")!;
  const days = document.querySelector<HTMLElement>("#calendarDays")!;
  const previous = document.querySelector<HTMLButtonElement>("#previousMonth")!;
  const next = document.querySelector<HTMLButtonElement>("#nextMonth")!;
  let month: Date;
  let selected = "";
  let today = "";

  function choose(value: string) {
    dialog.close();
    onSelect(value);
  }

  function render() {
    monthLabel.textContent = monthFormat.format(month);
    const monthKey = month.toISOString().slice(0, 7);
    previous.disabled = monthKey === "0001-01";
    next.disabled = monthKey === "9999-12";
    const cells = document.createDocumentFragment();
    const offset = (month.getUTCDay() + 6) % 7;
    for (let i = 0; i < offset; i++) cells.append(document.createElement("span"));

    const day = new Date(month);
    while (day.getUTCMonth() === month.getUTCMonth()) {
      const value = day.toISOString().slice(0, 10);
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = String(day.getUTCDate());
      button.setAttribute("aria-label", dateLabel(value, true));
      button.setAttribute("aria-pressed", String(value === selected));
      if (value === today) button.setAttribute("aria-current", "date");
      button.onclick = () => choose(value);
      cells.append(button);
      day.setUTCDate(day.getUTCDate() + 1);
    }
    days.replaceChildren(cells);
  }

  function move(amount: number) {
    month.setUTCMonth(month.getUTCMonth() + amount);
    render();
  }

  previous.onclick = () => move(-1);
  next.onclick = () => move(1);
  document.querySelector<HTMLButtonElement>("#clearDate")!.onclick = () => choose("");

  return (value: string, currentDay: string) => {
    selected = value;
    today = currentDay;
    month = new Date((selected || today).slice(0, 7) + "-01T00:00:00Z");
    render();
    dialog.showModal();
    const focusedDay = days.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ??
      days.querySelector<HTMLButtonElement>('[aria-current="date"]');
    focusedDay?.focus();
  };
}
