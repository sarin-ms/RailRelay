export const statuses = ["Rescheduled", "Delayed", "Diverted", "Cancelled", "Special"] as const;
export type Status = typeof statuses[number];

export interface Notice {
  number: string;
  name: string;
  from: string;
  to: string;
  status: Status;
  dates: string[];
  rangeEnd?: string;
  change: string;
  impact: string;
  arrival?: string;
  reason?: string;
  via?: string;
  skipped?: string;
}

export interface PublishedNotice extends Notice {
  id: string;
  published: string;
  source: string;
  sample?: boolean;
}

export interface Feed {
  items: PublishedNotice[];
  more: boolean;
}
