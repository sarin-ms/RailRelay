export const maxNoticeCount = 50;
export const maxBulletinLength = 32768;

export const statuses = ["Rescheduled", "Delayed", "Diverted", "Cancelled", "Special", "Stop added", "Service change"] as const;
export type Status = typeof statuses[number];

export interface StopTime {
  time: string;
  day: number;
}

export interface TimetableStop {
  station: string;
  arrival?: StopTime;
  departure?: StopTime;
}

export interface StationTimingChange {
  station: string;
  existing: { arrival: string; departure: string };
  revised: { arrival: string; departure: string };
}

export interface Notice {
  number: string;
  name: string;
  from: string;
  to: string;
  status: Status;
  dates: string[];
  rangeEnd?: string;
  effectiveFrom?: true;
  tripCount?: number;
  change: string;
  impact: string;
  arrival?: string;
  reason?: string;
  via?: string;
  skipped?: string;
  terminatesAt?: string;
  stops?: TimetableStop[];
  stationTimings?: StationTimingChange[];
  addedStops?: TimetableStop[];
}

export interface PublishedNotice extends Notice {
  id: string;
  journeyDate: string;
  archived?: boolean;
  published: string;
  source: string;
  sample?: boolean;
}

export interface Feed {
  today: string;
  items: PublishedNotice[];
  more: boolean;
  groups?: { key: string; more: boolean }[];
}

export interface TrainChoice {
  number: string;
  route: string;
}

export interface Schedule extends TrainChoice {
  days: string[];
  stops: TimetableStop[];
}

export type ScheduleResult = { schedule: Schedule } | { choices: TrainChoice[] } | { unavailable: true };
