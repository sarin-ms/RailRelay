CREATE TABLE notices (
  id TEXT PRIMARY KEY,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  source TEXT NOT NULL,
  published TEXT NOT NULL,
  withdrawn TEXT,
  train TEXT GENERATED ALWAYS AS (json_extract(payload, '$.number')) STORED,
  status TEXT GENERATED ALWAYS AS (json_extract(payload, '$.status')) STORED,
  first_date TEXT GENERATED ALWAYS AS (json_extract(payload, '$.dates[0]')) STORED,
  last_date TEXT GENERATED ALWAYS AS (
    coalesce(json_extract(payload, '$.rangeEnd'), json_extract(payload, '$.dates[#-1]'))
  ) STORED
);
CREATE INDEX latest ON notices(published DESC, id DESC) WHERE withdrawn IS NULL;
CREATE INDEX journeys ON notices(train, status, first_date, last_date) WHERE withdrawn IS NULL;
