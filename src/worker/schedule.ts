import type { ScheduleResult, StopTime, TrainChoice } from "../shared/notice.ts";

const base = "https://railgridindia.vercel.app/api/v1/trains/";
const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

interface Train {
  train_number: string;
  train_status: string;
  service_type: string;
  origin_code: string;
  destination_code: string;
  origin_name: string;
  destination_name: string;
  operating_days: string[];
}

interface Route {
  train_number: string;
  train_status: string;
  origin_code: string;
  destination_code: string;
  stop_count: number;
  stops: {
    station_name: string;
    station_code: string;
    arrival_time: string | null;
    departure_time: string | null;
    day_offset: number;
    departure_day_offset: number | null;
  }[];
}

async function lookup<T>(path: string): Promise<T | null> {
  const request = () => fetch(base + path, {
    signal: AbortSignal.timeout(6500),
    redirect: "manual",
    cf: { cacheTtlByStatus: { "200": 21600, "404": 300, "500-599": 0 } },
  });
  // Retry only the failed read. An upstream cold start can outlast the first request.
  let response = await request().catch(() => null);
  if (!response || response.status >= 500) {
    await new Promise(resolve => setTimeout(resolve, 300));
    response = await request();
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Schedule provider unavailable");
  return ((await response.json()) as { data: T }).data;
}

function regular(train: Train) {
  return train.train_status === "ACTIVE" && train.service_type === "REGULAR" &&
    /^\d{5}$/.test(train.train_number) && !!train.origin_name && !!train.destination_name;
}

function choice(train: Train): TrainChoice {
  return { number: train.train_number, route: train.origin_name + " → " + train.destination_name };
}

export async function scheduleFor(query: string): Promise<ScheduleResult> {
  try {
    if (!/^\d{5}$/.test(query)) {
      if (!/^[\p{L}][\p{L} .'-]{3,59}$/u.test(query)) return { choices: [] };
      const matches = await lookup<Train[]>("search?q=" + encodeURIComponent(query) + "&limit=6");
      return { choices: (matches ?? []).filter(regular).slice(0, 6).map(choice) };
    }

    const [train, route] = await Promise.all([lookup<Train>(query), lookup<Route>(query + "/route")]);
    if (!train || !route || !regular(train)) return { choices: [] };
    const rows = route.stops;
    if (train.train_number !== query || route.train_number !== query || route.train_status !== "ACTIVE" ||
        rows.length < 2 || rows.length !== route.stop_count || rows.length > 300 ||
        train.origin_code !== rows[0].station_code || train.destination_code !== rows.at(-1)?.station_code ||
        train.origin_code !== route.origin_code || train.destination_code !== route.destination_code) {
      return { unavailable: true };
    }

    let previous = -1;
    function event(time: string | null, offset: number): StopTime | undefined {
      if (!time) return undefined;
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) || !Number.isInteger(offset) || offset < 0) {
        throw new Error("Invalid time");
      }
      const minutes = offset * 1440 + Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
      if (minutes < previous) throw new Error("Inconsistent day offsets");
      previous = minutes;
      return { time, day: offset + 1 };
    }

    const stops = rows.map((stop, index) => {
      if (!stop.station_name || (index > 0 && !stop.arrival_time) ||
          (index < rows.length - 1 && !stop.departure_time)) throw new Error("Incomplete route");
      return {
        station: stop.station_name + " (" + stop.station_code + ")",
        arrival: event(stop.arrival_time, stop.day_offset),
        departure: event(stop.departure_time, stop.departure_day_offset ?? stop.day_offset),
      };
    });
    const days = weekdays.filter(day => train.operating_days.includes(day));
    if (!days.length) return { unavailable: true };
    return { schedule: { ...choice(train), days, stops } };
  } catch {
    return { unavailable: true };
  }
}
