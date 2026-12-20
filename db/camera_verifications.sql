-- Crowdsourced ground-truth liveness & direction verification for mapped cameras

ALTER TABLE cameras ADD COLUMN IF NOT EXISTS verification_count integer NOT NULL DEFAULT 0;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS removal_votes integer NOT NULL DEFAULT 0;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS last_verified_status text;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS verified_at timestamptz;

CREATE TABLE IF NOT EXISTS camera_verifications (
    id bigserial PRIMARY KEY,
    camera_id integer NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
    status text NOT NULL CHECK (status IN ('still_active', 'removed', 'blocked')),
    facing_direction text,
    mount_type text,
    voter_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_camera_verifications_cam_created
    ON camera_verifications (camera_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_camera_verifications_dedup
    ON camera_verifications (camera_id, voter_hash, created_at DESC);

REVOKE ALL ON public.camera_verifications FROM anon, authenticated, PUBLIC;
