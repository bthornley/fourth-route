-- Track per-subscriber unsubscribe tokens (one-click deletion) and delivered alert digests

ALTER TABLE legal_monitor_requests
    ADD COLUMN IF NOT EXISTS unsubscribe_token text DEFAULT replace(gen_random_uuid()::text, '-', '');

UPDATE legal_monitor_requests
SET unsubscribe_token = replace(gen_random_uuid()::text, '-', '')
WHERE unsubscribe_token IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_legal_monitor_unsub_token
    ON legal_monitor_requests (unsubscribe_token)
    WHERE unsubscribe_token IS NOT NULL;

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
