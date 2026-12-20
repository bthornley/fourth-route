-- Track delivered watchlist alert digests so subscribers never receive duplicate diff notifications

CREATE TABLE IF NOT EXISTS watchlist_alert_deliveries (
    id bigserial PRIMARY KEY,
    request_id bigint NOT NULL REFERENCES legal_monitor_requests(id) ON DELETE CASCADE,
    diff_id bigint NOT NULL REFERENCES agency_portal_diffs(id) ON DELETE CASCADE,
    delivery_channel text NOT NULL DEFAULT 'resend',
    delivery_status text NOT NULL DEFAULT 'queued',
    sent_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (request_id, diff_id)
);

CREATE INDEX IF NOT EXISTS idx_watchlist_deliveries_status
    ON watchlist_alert_deliveries (delivery_status, sent_at DESC);

REVOKE ALL ON public.watchlist_alert_deliveries FROM anon, authenticated, PUBLIC;
