-- Longitudinal transparency portal status & week-over-week change diffs

ALTER TABLE agency_portals ADD COLUMN IF NOT EXISTS portal_status text NOT NULL DEFAULT 'active';
ALTER TABLE agency_portals ADD COLUMN IF NOT EXISTS missed_syncs integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS agency_portal_diffs (
    id bigserial PRIMARY KEY,
    slug text NOT NULL,
    agency_name text NOT NULL,
    state text,
    snapshot_date date NOT NULL,
    previous_snapshot_date date,
    change_type text NOT NULL,
    severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('high', 'medium', 'info')),
    summary text NOT NULL,
    field_name text,
    old_value text,
    new_value text,
    delta_numeric double precision,
    detected_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (slug, snapshot_date, change_type)
);

CREATE INDEX IF NOT EXISTS idx_agency_portal_diffs_date_sev
    ON agency_portal_diffs (snapshot_date DESC, severity, state);

CREATE INDEX IF NOT EXISTS idx_agency_portal_diffs_slug
    ON agency_portal_diffs (slug, snapshot_date DESC);

REVOKE ALL ON public.agency_portal_diffs FROM anon, authenticated, PUBLIC;
