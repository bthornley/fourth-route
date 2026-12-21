-- Municipal Council, Procurement & Contract Cancellation Radar (pre-install & renewal intelligence)

CREATE TABLE IF NOT EXISTS municipal_radar_events (
    id bigserial PRIMARY KEY,
    event_key text UNIQUE NOT NULL,
    agency_slug text,
    city text,
    county text,
    state char(2),
    jurisdiction_name text NOT NULL,
    vendor text NOT NULL DEFAULT 'Flock Safety',
    event_status text NOT NULL CHECK (
        event_status IN ('pending_vote', 'terminated', 'paused', 'approved')
    ),
    title text NOT NULL,
    summary text NOT NULL,
    published_at date,
    source_label text NOT NULL,
    source_url text NOT NULL,
    source_type text NOT NULL CHECK (
        source_type IN ('council_news', 'documentcloud', 'socrata')
    ),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_municipal_radar_state_status
    ON municipal_radar_events (state, event_status, published_at DESC);

CREATE INDEX IF NOT EXISTS idx_municipal_radar_slug
    ON municipal_radar_events (agency_slug, published_at DESC);

REVOKE ALL ON public.municipal_radar_events FROM anon, authenticated, PUBLIC;
