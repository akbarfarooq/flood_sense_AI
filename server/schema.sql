CREATE SCHEMA IF NOT EXISTS floodsense;
REVOKE ALL ON SCHEMA floodsense FROM PUBLIC;
SET LOCAL search_path TO floodsense, pg_catalog;

CREATE TABLE IF NOT EXISTS teams (
  id uuid PRIMARY KEY,
  name text NOT NULL UNIQUE,
  service_area text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL,
  role text NOT NULL DEFAULT 'citizen' CHECK (role IN ('citizen', 'response_team', 'admin')),
  team_id uuid REFERENCES teams,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((role = 'response_team') = (team_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS incidents (
  id uuid PRIMARY KEY,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  road_name text,
  road_key text,
  area text,
  status text NOT NULL CHECK (status IN ('active','assigned','in_progress','awaiting_verification','needs_confirmation','stale','resolved','rejected')),
  workflow_status text NOT NULL CHECK (workflow_status IN ('active','assigned','in_progress','awaiting_verification','resolved','rejected')),
  episode integer NOT NULL DEFAULT 1,
  assigned_team_id uuid REFERENCES teams,
  accepted_at timestamptz,
  last_evidence_at timestamptz,
  visual_severity text NOT NULL DEFAULT 'unknown',
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  resolved_at timestamptz,
  resolution_approved_by uuid REFERENCES users,
  recurring_from uuid REFERENCES incidents,
  is_sample boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS reports (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL,
  incident_id uuid REFERENCES incidents,
  episode integer,
  user_id uuid NOT NULL REFERENCES users,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  gps_accuracy_m double precision NOT NULL CHECK (gps_accuracy_m >= 0),
  road_name text,
  road_key text,
  area text,
  client_capture_time timestamptz,
  submitted_at timestamptz NOT NULL,
  moderation_status text NOT NULL DEFAULT 'pending' CHECK (moderation_status IN ('pending', 'accepted', 'rejected')),
  moderation_reason text,
  grouping_reason text,
  storage_key text,
  mime_type text,
  ai_status text NOT NULL DEFAULT 'pending' CHECK (ai_status IN ('pending', 'completed', 'failed')),
  ai_result jsonb,
  ai_model text,
  ai_processed_at timestamptz,
  ai_duration_ms integer,
  ai_error text,
  ai_attempts integer NOT NULL DEFAULT 0,
  next_ai_at timestamptz,
  ai_lease uuid,
  UNIQUE (user_id, request_id),
  CHECK ((incident_id IS NULL) = (episode IS NULL))
);
CREATE INDEX IF NOT EXISTS report_incident_idx ON reports (incident_id, episode, submitted_at DESC);
CREATE INDEX IF NOT EXISTS report_user_idx ON reports (user_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS report_ai_idx ON reports (next_ai_at) WHERE next_ai_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS resolution_submissions (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL,
  incident_id uuid NOT NULL REFERENCES incidents,
  episode integer NOT NULL,
  submitted_by uuid NOT NULL REFERENCES users,
  submitted_team_id uuid NOT NULL REFERENCES teams,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  gps_accuracy_m double precision NOT NULL CHECK (gps_accuracy_m >= 0),
  location_distance_m double precision NOT NULL,
  location_ok boolean NOT NULL,
  client_capture_time timestamptz,
  submitted_at timestamptz NOT NULL,
  storage_key text NOT NULL,
  mime_type text NOT NULL,
  work_note text,
  review_status text NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','approved','rejected')),
  reviewed_by uuid REFERENCES users,
  reviewed_at timestamptz,
  review_note text,
  ai_status text NOT NULL DEFAULT 'pending' CHECK (ai_status IN ('pending','completed','failed')),
  ai_result jsonb,
  ai_model text,
  ai_processed_at timestamptz,
  ai_duration_ms integer,
  ai_error text,
  ai_attempts integer NOT NULL DEFAULT 0,
  next_ai_at timestamptz,
  ai_lease uuid,
  UNIQUE (submitted_by, request_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS proof_pending_idx ON resolution_submissions (incident_id) WHERE review_status = 'pending';
CREATE INDEX IF NOT EXISTS proof_ai_idx ON resolution_submissions (next_ai_at) WHERE next_ai_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS incident_status_history (
  id uuid PRIMARY KEY,
  incident_id uuid NOT NULL REFERENCES incidents,
  previous_status text,
  new_status text NOT NULL,
  changed_by uuid REFERENCES users,
  reason text NOT NULL,
  changed_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS status_history_incident_idx ON incident_status_history (incident_id, changed_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY,
  actor_user_id uuid REFERENCES users,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  incident_id uuid REFERENCES incidents,
  reason text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_incident_idx ON audit_logs (incident_id, created_at DESC);

CREATE TABLE IF NOT EXISTS demo_sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users,
  expires_at timestamptz NOT NULL
);
