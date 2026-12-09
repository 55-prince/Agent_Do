SET LOCAL search_path TO agentdo, public, extensions;

ALTER TABLE google_connections ADD COLUMN processing_consent_at timestamptz;
ALTER TABLE actions ADD COLUMN data_class text NOT NULL DEFAULT 'private'
  CHECK (data_class IN ('fictional', 'private'));
