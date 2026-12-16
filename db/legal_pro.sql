-- Lane A Legal Defense & Pro Monitoring Schema
-- 1) Historical snapshots of agency_portals disclosures (for arrest-date / subpoena lookups)
-- 2) Corridor / agency alert & Pro batch/API interest requests

CREATE TABLE IF NOT EXISTS agency_portals_history (
    id bigserial PRIMARY KEY,
    slug text NOT NULL,
    snapshot_date date NOT NULL DEFAULT CURRENT_DATE,
    total_cameras integer,
    data_retention integer,
    organization_count integer,
    receiving_organization_count integer,
    public_search_audit boolean,
    total_searches integer,
    vehicles_captured bigint,
    organizations_shared_with jsonb,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (slug, snapshot_date)
);

CREATE INDEX IF NOT EXISTS idx_agency_portals_history_slug_date
    ON agency_portals_history (slug, snapshot_date DESC);

CREATE TABLE IF NOT EXISTS legal_monitor_requests (
    id bigserial PRIMARY KEY,
    email text NOT NULL,
    organization text,
    role_type text,
    request_kind text NOT NULL,
    target_slug text,
    target_label text,
    lat double precision,
    lon double precision,
    radius_m integer,
    incident_date text,
    notes text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_legal_monitor_kind_slug
    ON legal_monitor_requests (request_kind, target_slug);
