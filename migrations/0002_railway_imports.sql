CREATE TABLE railway_imports (
  id TEXT PRIMARY KEY,
  issued TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('imported', 'review', 'no-updates')),
  notice_count INTEGER NOT NULL,
  checked_at TEXT NOT NULL
);

-- Automatic imports also look up withdrawn notices, which the journeys index excludes.
CREATE INDEX railway_overlaps ON notices(train, first_date, last_date);
