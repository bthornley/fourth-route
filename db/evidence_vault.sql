-- Crowdsourced FOIA releases, sensor calibration logs, and citation dismissal outcomes

CREATE TABLE IF NOT EXISTS camera_evidence_submissions (
    id bigserial PRIMARY KEY,
    camera_id integer REFERENCES cameras(id) ON DELETE SET NULL,
    agency_slug text,
    state text,
    city text,
    lat double precision,
    lon double precision,
    record_type text NOT NULL CHECK (
        record_type IN ('foia_response', 'calibration_log', 'ticket_dismissed', 'signage_audit')
    ),
    title text NOT NULL,
    outcome_summary text NOT NULL,
    source_url text,
    status text NOT NULL DEFAULT 'approved' CHECK (status IN ('approved', 'pending', 'rejected')),
    submitter_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_evidence_submissions_slug
    ON camera_evidence_submissions (agency_slug, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_evidence_submissions_state
    ON camera_evidence_submissions (state, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_evidence_submissions_cam
    ON camera_evidence_submissions (camera_id, created_at DESC);

REVOKE ALL ON public.camera_evidence_submissions FROM anon, authenticated, PUBLIC;
