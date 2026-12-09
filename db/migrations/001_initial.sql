CREATE SCHEMA IF NOT EXISTS agentdo;
SET LOCAL search_path TO agentdo, public, extensions;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  google_sub text NOT NULL UNIQUE,
  email text NOT NULL,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mode text NOT NULL CHECK (mode IN ('live', 'demo')),
  user_id uuid UNIQUE REFERENCES users(id),
  time_zone text NOT NULL DEFAULT 'UTC',
  policy_version bigint NOT NULL DEFAULT 0,
  retired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((mode = 'live') = (user_id IS NOT NULL)),
  UNIQUE (id, mode)
);

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  csrf_token text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  UNIQUE (workspace_id, id)
);

CREATE TABLE oauth_attempts (
  state_hash text PRIMARY KEY,
  service text NOT NULL CHECK (service IN ('login', 'gmail', 'calendar')),
  session_id uuid REFERENCES sessions(id) ON DELETE CASCADE,
  browser_hash text NOT NULL,
  sealed_verifier text NOT NULL,
  nonce text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE google_connections (
  workspace_id uuid NOT NULL,
  mode text NOT NULL DEFAULT 'live' CHECK (mode = 'live'),
  service text NOT NULL CHECK (service IN ('gmail', 'calendar')),
  google_sub text NOT NULL,
  scopes text[] NOT NULL DEFAULT '{}',
  sealed_refresh_token text,
  sealed_access_token text,
  expires_at timestamptz,
  status text NOT NULL CHECK (status IN ('connected', 'disconnected', 'reconnect')),
  grant_version integer NOT NULL DEFAULT 1,
  PRIMARY KEY (workspace_id, service),
  FOREIGN KEY (workspace_id, mode) REFERENCES workspaces(id, mode) ON DELETE CASCADE
);

CREATE TABLE agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  instructions text NOT NULL DEFAULT '',
  gmail_read boolean NOT NULL DEFAULT false,
  gmail_send boolean NOT NULL DEFAULT false,
  calendar_read boolean NOT NULL DEFAULT false,
  calendar_create boolean NOT NULL DEFAULT false,
  document_search boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);

CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  filename text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('pdf', 'markdown')),
  size_bytes integer NOT NULL CHECK (size_bytes >= 0),
  storage_key text UNIQUE,
  seed_key text,
  status text NOT NULL CHECK (status IN ('uploading', 'pending', 'processing', 'completed', 'partial', 'failed', 'deleting')),
  total_pages integer NOT NULL DEFAULT 0,
  processed_pages integer NOT NULL DEFAULT 0,
  ocr_pages integer NOT NULL DEFAULT 0,
  skipped_pages integer[] NOT NULL DEFAULT '{}',
  processing_generation integer NOT NULL DEFAULT 1,
  lease_until timestamptz,
  embedding_model text,
  demo_fictional boolean NOT NULL DEFAULT false,
  issue text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, seed_key)
);
CREATE INDEX documents_work_queue ON documents (status, lease_until, created_at);

CREATE TABLE agent_documents (
  workspace_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  document_id uuid NOT NULL,
  PRIMARY KEY (workspace_id, agent_id, document_id),
  FOREIGN KEY (workspace_id, agent_id) REFERENCES agents(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, document_id) REFERENCES documents(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX agent_documents_document ON agent_documents (workspace_id, document_id);

CREATE TABLE document_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  document_id uuid NOT NULL,
  ordinal integer NOT NULL,
  page integer,
  heading text,
  extraction text NOT NULL CHECK (extraction IN ('text', 'ocr', 'markdown')),
  low_confidence boolean NOT NULL DEFAULT false,
  content text NOT NULL,
  embedding vector,
  embedding_model text,
  embedding_dimensions integer,
  search_vector tsvector GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED,
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, document_id, ordinal),
  FOREIGN KEY (workspace_id, document_id) REFERENCES documents(workspace_id, id) ON DELETE CASCADE,
  CHECK ((embedding IS NULL AND embedding_model IS NULL AND embedding_dimensions IS NULL)
    OR (embedding IS NOT NULL AND embedding_model IS NOT NULL AND vector_dims(embedding) = embedding_dimensions))
);
CREATE INDEX document_chunks_search ON document_chunks USING gin (search_vector);

CREATE TABLE chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  title text NOT NULL,
  next_sequence integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, agent_id) REFERENCES agents(workspace_id, id)
);

CREATE TABLE chat_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  chat_id uuid NOT NULL,
  client_request_id text NOT NULL,
  state text NOT NULL CHECK (state IN ('running', 'waiting', 'completed', 'failed')),
  iteration integer NOT NULL DEFAULT 0,
  tool_count integer NOT NULL DEFAULT 0,
  approved_context jsonb NOT NULL DEFAULT '{}',
  lease_until timestamptz,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, chat_id, client_request_id),
  FOREIGN KEY (workspace_id, chat_id) REFERENCES chats(workspace_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX chat_runs_one_running ON chat_runs (workspace_id, chat_id) WHERE state = 'running';

CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  chat_id uuid NOT NULL,
  run_id uuid,
  sequence integer NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  citations jsonb NOT NULL DEFAULT '[]',
  sources jsonb NOT NULL DEFAULT '[]',
  data_class text NOT NULL DEFAULT 'private' CHECK (data_class IN ('fictional', 'private')),
  purged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, chat_id, sequence),
  FOREIGN KEY (workspace_id, chat_id) REFERENCES chats(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, run_id) REFERENCES chat_runs(workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE chat_summaries (
  workspace_id uuid NOT NULL,
  chat_id uuid NOT NULL,
  content text NOT NULL,
  through_sequence integer NOT NULL,
  sources jsonb NOT NULL,
  data_class text NOT NULL CHECK (data_class IN ('fictional', 'private')),
  policy_version bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, chat_id),
  FOREIGN KEY (workspace_id, chat_id) REFERENCES chats(workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE tool_invocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  run_id uuid NOT NULL,
  iteration integer NOT NULL,
  call_index integer NOT NULL,
  name text NOT NULL,
  arguments jsonb NOT NULL,
  result jsonb,
  sources jsonb NOT NULL DEFAULT '[]',
  status text NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, run_id, iteration, call_index),
  FOREIGN KEY (workspace_id, run_id) REFERENCES chat_runs(workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE workflows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  chat_id uuid NOT NULL,
  run_id uuid NOT NULL,
  next_step integer NOT NULL DEFAULT 0,
  continuation_claimed_at timestamptz,
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, chat_id) REFERENCES chats(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, run_id) REFERENCES chat_runs(workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  chat_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  workflow_id uuid NOT NULL,
  approval_session_id uuid,
  step integer NOT NULL DEFAULT 0,
  revision integer NOT NULL DEFAULT 1,
  prerequisite_id uuid,
  type text NOT NULL CHECK (type IN ('gmail.send', 'calendar.create')),
  payload jsonb NOT NULL,
  payload_digest text NOT NULL,
  follow_up jsonb,
  sources jsonb NOT NULL DEFAULT '[]',
  grant_version integer,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'executing', 'successful', 'failed', 'rejected', 'unconfirmed')),
  lookup_id text,
  provider_id text,
  result jsonb,
  outcome text,
  lease_id uuid,
  lease_until timestamptz,
  dispatch_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  approved_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, workflow_id, step, revision),
  FOREIGN KEY (workspace_id, chat_id) REFERENCES chats(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, agent_id) REFERENCES agents(workspace_id, id),
  FOREIGN KEY (workspace_id, workflow_id) REFERENCES workflows(workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, approval_session_id) REFERENCES sessions(workspace_id, id),
  FOREIGN KEY (workspace_id, prerequisite_id) REFERENCES actions(workspace_id, id)
);
CREATE UNIQUE INDEX actions_one_open ON actions (workspace_id, workflow_id) WHERE status IN ('pending','executing');
CREATE INDEX actions_work_queue ON actions (status, lease_until, created_at);
CREATE INDEX actions_chat_history ON actions (workspace_id, chat_id, created_at);

CREATE TABLE demo_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  mode text NOT NULL DEFAULT 'demo' CHECK (mode = 'demo'),
  fixture_id text,
  action_id uuid,
  thread_id text NOT NULL,
  sender text NOT NULL,
  recipients text[] NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  sent_at timestamptz NOT NULL,
  labels text[] NOT NULL,
  fictional boolean NOT NULL DEFAULT true,
  UNIQUE (workspace_id, fixture_id),
  UNIQUE (workspace_id, action_id),
  FOREIGN KEY (workspace_id, mode) REFERENCES workspaces(id, mode) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, action_id) REFERENCES actions(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX demo_emails_thread ON demo_emails (workspace_id, thread_id, sent_at);

CREATE TABLE demo_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  mode text NOT NULL DEFAULT 'demo' CHECK (mode = 'demo'),
  fixture_id text,
  action_id uuid,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  time_zone text NOT NULL,
  attendees text[] NOT NULL DEFAULT '{}',
  fictional boolean NOT NULL DEFAULT true,
  UNIQUE (workspace_id, fixture_id),
  UNIQUE (workspace_id, action_id),
  FOREIGN KEY (workspace_id, mode) REFERENCES workspaces(id, mode) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, action_id) REFERENCES actions(workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX demo_events_window ON demo_events (workspace_id, starts_at, ends_at);

CREATE TABLE usage_buckets (
  subject text NOT NULL,
  metric text NOT NULL,
  window_start timestamptz NOT NULL,
  consumed bigint NOT NULL DEFAULT 0 CHECK (consumed >= 0),
  PRIMARY KEY (subject, metric, window_start)
);

CREATE TABLE usage_reservations (
  operation_key text PRIMARY KEY,
  entries jsonb NOT NULL,
  settled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
