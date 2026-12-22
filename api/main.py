"""
ALPR Navigation API — Phase 1
Endpoints: camera listing, bounding box query, user reports, sync status
"""

import os
import re
import math
import time
import hashlib
import logging
from contextlib import asynccontextmanager
from typing import Generator

import hmac
import requests
import psycopg2
import psycopg2.extras
from fastapi import FastAPI, HTTPException, Depends, Query, Header, BackgroundTasks, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field, field_validator

from routing import find_privacy_route, get_standard_route, valhalla_status
from geocode import router as geocode_router

logging.basicConfig(level=logging.INFO)
log = logging.getLogger(__name__)

DATABASE_URL = os.getenv(
    "DATABASE_URL", "postgresql://alpr:alprpass@localhost:5432/alpr_nav"
)
# Railway provides postgres:// but psycopg2 needs postgresql://
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql://", 1)


# ---------------------------------------------------------------------------
# DB connection
# ---------------------------------------------------------------------------

def get_db() -> Generator:
    conn = psycopg2.connect(DATABASE_URL, cursor_factory=psycopg2.extras.RealDictCursor)
    try:
        yield conn
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# App setup
# ---------------------------------------------------------------------------

def _ensure_lane_a_tables(conn) -> None:
    """Create historical snapshot & legal monitoring tables idempotently and backfill baseline."""
    with conn.cursor() as cur:
        cur.execute(
            """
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
                unsubscribe_token text DEFAULT replace(gen_random_uuid()::text, '-', ''),
                created_at timestamptz NOT NULL DEFAULT now()
            );
            ALTER TABLE legal_monitor_requests
                ADD COLUMN IF NOT EXISTS unsubscribe_token text DEFAULT replace(gen_random_uuid()::text, '-', '');
            UPDATE legal_monitor_requests
            SET unsubscribe_token = replace(gen_random_uuid()::text, '-', '')
            WHERE unsubscribe_token IS NULL;
            CREATE INDEX IF NOT EXISTS idx_legal_monitor_kind_slug
                ON legal_monitor_requests (request_kind, target_slug);
            CREATE UNIQUE INDEX IF NOT EXISTS idx_legal_monitor_unsub_token
                ON legal_monitor_requests (unsubscribe_token)
                WHERE unsubscribe_token IS NOT NULL;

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
            """
        )
        cur.execute("SELECT 1 FROM agency_portals_history LIMIT 1")
        if cur.fetchone() is None:
            cur.execute(
                """
                INSERT INTO agency_portals_history (
                    slug, snapshot_date, total_cameras, data_retention,
                    organization_count, receiving_organization_count,
                    public_search_audit, total_searches, vehicles_captured,
                    organizations_shared_with
                )
                SELECT
                    slug,
                    COALESCE(snapshot_date::date, CURRENT_DATE),
                    total_cameras, data_retention,
                    organization_count, receiving_organization_count,
                    public_search_audit, total_searches, vehicles_captured,
                    organizations_shared_with
                FROM agency_portals
                ON CONFLICT (slug, snapshot_date) DO NOTHING
                """
            )
    conn.commit()


@asynccontextmanager
async def lifespan(app: FastAPI):
    log.info("API starting — checking DB connection...")
    try:
        conn = psycopg2.connect(DATABASE_URL)
        _ensure_lane_a_tables(conn)
        conn.close()
        log.info("DB connection OK ✓")
    except Exception as e:
        log.error(f"DB connection failed: {e}")
    yield

app = FastAPI(
    title="Fourth Route API",
    description="ALPR camera-aware privacy routing for fourthroute.app",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(geocode_router)


@app.get("/health", tags=["System"])
def health():
    """Railway healthcheck endpoint."""
    try:
        conn = psycopg2.connect(DATABASE_URL)
        conn.close()
        db_ok = True
    except Exception:
        db_ok = False
    return {"status": "ok", "db": db_ok}


# ---------------------------------------------------------------------------
# Pydantic models
# ---------------------------------------------------------------------------

VALID_CAMERA_CATEGORIES = {"alpr", "speed", "red_light"}

_CAMERA_SELECT_COLS = """
    id,
    ST_Y(geom::geometry) AS lat,
    ST_X(geom::geometry) AS lon,
    source,
    COALESCE(camera_category, 'alpr') AS camera_category,
    operator,
    direction,
    confidence,
    notes,
    enforcement_rule,
    fine_range,
    retention_summary,
    program_url,
    status_label,
    city,
    state
"""


class Camera(BaseModel):
    id: int
    lat: float
    lon: float
    source: str
    camera_category: str = "alpr"
    operator: str | None
    direction: int | None
    confidence: float
    notes: str | None = None
    enforcement_rule: str | None = None
    fine_range: str | None = None
    retention_summary: str | None = None
    program_url: str | None = None
    status_label: str | None = None
    city: str | None = None
    state: str | None = None

class CameraOverviewCluster(BaseModel):
    lat: float
    lon: float
    count: int
    alpr_count: int = 0
    speed_count: int = 0
    red_light_count: int = 0

class CameraReport(BaseModel):
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)
    camera_category: str = Field(default="alpr", max_length=20)
    operator: str | None = None
    notes: str | None = None
    placement_type: str | None = Field(default=None, max_length=40)
    facing_direction: str | None = Field(default=None, max_length=16)

    @field_validator("camera_category")
    @classmethod
    def check_category(cls, v: str) -> str:
        val = (v or "alpr").strip().lower()
        return val if val in VALID_CAMERA_CATEGORIES else "alpr"

class BBoxQuery(BaseModel):
    min_lat: float = Field(..., ge=-90, le=90)
    min_lon: float = Field(..., ge=-180, le=180)
    max_lat: float = Field(..., ge=-90, le=90)
    max_lon: float = Field(..., ge=-180, le=180)
    categories: list[str] | None = None

    @field_validator("max_lat")
    @classmethod
    def max_lat_gt_min(cls, v, info):
        if "min_lat" in info.data and v <= info.data["min_lat"]:
            raise ValueError("max_lat must be greater than min_lat")
        return v

class NearbyQuery(BaseModel):
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)
    radius_m: float = Field(default=500, ge=10, le=50_000)
    categories: list[str] | None = None


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@app.get("/", tags=["Meta"])
def root():
    return {"service": "alpr-nav-api", "version": "0.1.0", "status": "ok"}


def _sanitize_categories(cats: list[str] | None) -> list[str] | None:
    if not cats:
        return None
    cleaned = [c.strip().lower() for c in cats if c and c.strip().lower() in VALID_CAMERA_CATEGORIES]
    return cleaned or None


@app.get("/cameras", response_model=list[Camera], tags=["Cameras"])
def list_cameras(
    limit: int = Query(default=500, le=5000),
    source: str | None = Query(default=None, description="Filter by source: osm, user, foia, osm_enforcement, city_open_data"),
    category: str | None = Query(default=None, description="Filter by camera_category: alpr, speed, red_light"),
    db=Depends(get_db),
):
    """List cameras with optional source and category filters. Paginated by limit."""
    where_parts = []
    params: list = []
    if source:
        where_parts.append("source = %s")
        params.append(source)
    if category and category in VALID_CAMERA_CATEGORIES:
        where_parts.append("COALESCE(camera_category, 'alpr') = %s")
        params.append(category)
    where_sql = f"WHERE {' AND '.join(where_parts)}" if where_parts else ""
    with db.cursor() as cur:
        cur.execute(
            f"""
            SELECT {_CAMERA_SELECT_COLS}
            FROM cameras
            {where_sql}
            ORDER BY id
            LIMIT %s
            """,
            (*params, limit),
        )
        return cur.fetchall()


_OVERVIEW_CACHE: dict = {"ts": 0.0, "data": None}
_OVERVIEW_TTL_S = 3600
_MOMENTUM_CACHE: dict = {"ts": 0.0, "data": None}
_MOMENTUM_TTL_S = 900
_ABBR_TO_STATEFP = {
    "AL": "01", "AK": "02", "AZ": "04", "AR": "05", "CA": "06", "CO": "08", "CT": "09", "DE": "10",
    "DC": "11", "FL": "12", "GA": "13", "HI": "15", "ID": "16", "IL": "17", "IN": "18", "IA": "19",
    "KS": "20", "KY": "21", "LA": "22", "ME": "23", "MD": "24", "MA": "25", "MI": "26", "MN": "27",
    "MS": "28", "MO": "29", "MT": "30", "NE": "31", "NV": "32", "NH": "33", "NJ": "34", "NM": "35",
    "NY": "36", "NC": "37", "ND": "38", "OH": "39", "OK": "40", "OR": "41", "PA": "42", "RI": "44",
    "SC": "45", "SD": "46", "TN": "47", "TX": "48", "UT": "49", "VT": "50", "VA": "51", "WA": "53",
    "WV": "54", "WI": "55", "WY": "56",
}


def _norm_jurisdiction_name(s: str | None) -> str:
    if not s:
        return ""
    return re.sub(r"\s+(city|town|village|borough|county|parish)$", "", s.strip().lower()).strip()


@app.get("/map/momentum", tags=["Agencies"])
def map_momentum_heatmap(db=Depends(get_db)):
    """Aggregate public expansion vs. council/legal pushback signals per jurisdiction for heat-map rendering."""
    now = time.monotonic()
    if _MOMENTUM_CACHE["data"] is not None and (now - _MOMENTUM_CACHE["ts"]) < _MOMENTUM_TTL_S:
        return _MOMENTUM_CACHE["data"]

    with db.cursor() as cur:
        cur.execute(
            """
            SELECT d.slug, d.agency_name, COALESCE(d.state, p.state) AS state,
                   p.city, p.county, d.change_type, d.delta_numeric, d.new_value, d.summary
            FROM agency_portal_diffs d
            LEFT JOIN agency_portals p ON p.slug = d.slug
            """
        )
        diffs = cur.fetchall()
        cur.execute(
            """
            SELECT agency_slug, city, county, state, jurisdiction_name, event_status, title
            FROM municipal_radar_events
            """
        )
        radars = cur.fetchall()
        cur.execute(
            """
            SELECT agency_slug, city, state, COUNT(*)::int AS cnt
            FROM agency_court_cases
            WHERE state IS NOT NULL AND (city IS NOT NULL OR agency_slug IS NOT NULL)
            GROUP BY agency_slug, city, state
            """
        )
        cases = cur.fetchall()
        cur.execute(
            """
            SELECT agency_slug, city, state, COUNT(*)::int AS cnt
            FROM agency_foia_requests
            WHERE state IS NOT NULL AND (city IS NOT NULL OR agency_slug IS NOT NULL)
            GROUP BY agency_slug, city, state
            """
        )
        foias = cur.fetchall()
        cur.execute(
            "SELECT slug, agency_name, city, county, state FROM agency_portals WHERE city IS NOT NULL OR county IS NOT NULL"
        )
        portal_meta = {r["slug"]: r for r in cur.fetchall()}

        names = set()
        for rows in (diffs, radars, cases, foias):
            for r in rows:
                pm = portal_meta.get(r.get("agency_slug") or r.get("slug") or "")
                c = r.get("city") or (pm["city"] if pm else None)
                cty = r.get("county") or (pm["county"] if pm else None)
                if c:
                    names.add(_norm_jurisdiction_name(c))
                if cty:
                    names.add(_norm_jurisdiction_name(cty))
        name_list = [n for n in names if n]

        places: dict[tuple[str, str], tuple[float, float]] = {}
        counties: dict[tuple[str, str], tuple[float, float]] = {}
        if name_list:
            cur.execute(
                """
                SELECT statefp, lower(name) AS lname,
                       ROUND(ST_Y(ST_Centroid(geom))::numeric, 4)::float AS lat,
                       ROUND(ST_X(ST_Centroid(geom))::numeric, 4)::float AS lon
                FROM jurisdiction_place
                WHERE lower(name) = ANY(%s)
                """,
                (name_list,),
            )
            places = {(r["statefp"], _norm_jurisdiction_name(r["lname"])): (r["lat"], r["lon"]) for r in cur.fetchall()}
            cur.execute(
                """
                SELECT statefp, lower(name) AS lname,
                       ROUND(ST_Y(ST_Centroid(geom))::numeric, 4)::float AS lat,
                       ROUND(ST_X(ST_Centroid(geom))::numeric, 4)::float AS lon
                FROM jurisdiction_county
                WHERE lower(name) = ANY(%s)
                """,
                (name_list,),
            )
            counties = {(r["statefp"], _norm_jurisdiction_name(r["lname"])): (r["lat"], r["lon"]) for r in cur.fetchall()}

    buckets: dict[tuple[str, str], dict] = {}

    def get_bucket(slug, city, county, state, label):
        pm = portal_meta.get(slug or "")
        st = (state or (pm["state"] if pm else "") or "").upper()
        cty = city or (pm["city"] if pm else None)
        cnty = county or (pm["county"] if pm else None)
        fp = _ABBR_TO_STATEFP.get(st)
        coords = places.get((fp, _norm_jurisdiction_name(cty))) if (fp and cty) else None
        if not coords and fp and cnty:
            coords = counties.get((fp, _norm_jurisdiction_name(cnty)))
        if not coords or not st:
            return None
        key = (st, _norm_jurisdiction_name(cty or cnty))
        if key not in buckets:
            buckets[key] = {
                "city": cty or cnty,
                "state": st,
                "agency_slug": slug,
                "agency_name": label or (pm["agency_name"] if pm else None) or f"{cty or cnty}, {st}",
                "lat": coords[0],
                "lon": coords[1],
                "expansion_score": 0,
                "pushback_score": 0,
                "diffs_count": 0,
                "radar_count": 0,
                "latest_radar_status": None,
                "foias_count": 0,
                "lawsuits_count": 0,
                "reasons": [],
            }
        elif slug and not buckets[key].get("agency_slug"):
            buckets[key]["agency_slug"] = slug
        return buckets[key]

    for d in diffs:
        b = get_bucket(d["slug"], d["city"], d["county"], d["state"], d["agency_name"])
        if not b:
            continue
        b["diffs_count"] += 1
        ct = d["change_type"]
        delta = d.get("delta_numeric") or 0
        if ct in ("sharing_spike", "new_portal"):
            b["expansion_score"] += 2 if ct == "sharing_spike" else 1
        elif ct == "cameras_changed":
            if delta >= 0:
                b["expansion_score"] += 2
            else:
                b["pushback_score"] += 2
        elif ct == "retention_changed":
            if delta >= 0:
                b["expansion_score"] += 2
            else:
                b["pushback_score"] += 1
        elif ct == "audit_changed":
            if str(d.get("new_value") or "").lower() in ("false", "hidden", "0"):
                b["expansion_score"] += 2
            else:
                b["pushback_score"] += 1
        if len(b["reasons"]) < 3 and d.get("summary"):
            b["reasons"].append(d["summary"][:100])

    for r in radars:
        b = get_bucket(r["agency_slug"], r["city"], r["county"], r["state"], r["jurisdiction_name"])
        if not b:
            continue
        b["radar_count"] += 1
        st_r = r["event_status"]
        b["latest_radar_status"] = st_r
        if st_r == "terminated":
            b["pushback_score"] += 5
        elif st_r == "paused":
            b["pushback_score"] += 4
        elif st_r == "pending_vote":
            b["pushback_score"] += 3
        elif st_r == "approved":
            b["expansion_score"] += 3
        if r.get("title"):
            tag = f"[{st_r.upper()}] {r['title'][:90]}"
            b["reasons"] = [tag, *b["reasons"]][:3]

    for c in cases:
        b = get_bucket(c["agency_slug"], c["city"], None, c["state"], None)
        if not b:
            continue
        b["lawsuits_count"] += c["cnt"]
        b["pushback_score"] += min(c["cnt"] * 3, 9)
        if len(b["reasons"]) < 3:
            b["reasons"].append(f"{c['cnt']} tracked federal court docket(s)")

    for f in foias:
        b = get_bucket(f["agency_slug"], f["city"], None, f["state"], None)
        if not b:
            continue
        b["foias_count"] += f["cnt"]
        b["pushback_score"] += min(f["cnt"], 4)
        if len(b["reasons"]) < 3:
            b["reasons"].append(f"{f['cnt']} MuckRock FOIA filing(s)")

    hotspots = []
    counts = {"expansion": 0, "pushback": 0, "contested": 0}
    for it in buckets.values():
        exp, pb = it["expansion_score"], it["pushback_score"]
        it["intensity"] = exp + pb
        if it["intensity"] <= 0:
            continue
        if exp >= 2 and pb >= 2:
            it["category"] = "contested"
        elif pb > exp:
            it["category"] = "pushback"
        else:
            it["category"] = "expansion"
        counts[it["category"]] += 1
        hotspots.append(it)

    hotspots.sort(key=lambda x: x["intensity"], reverse=True)
    payload = {
        "summary": {"total": len(hotspots), **counts},
        "hotspots": hotspots,
    }
    _MOMENTUM_CACHE["data"] = payload
    _MOMENTUM_CACHE["ts"] = now
    return payload


@app.get("/cameras/overview", response_model=list[CameraOverviewCluster], tags=["Cameras"])
def cameras_overview(db=Depends(get_db)):
    """Return 0.25-degree spatial density clusters covering all 50 states for fast continental rendering."""
    now = time.monotonic()
    if _OVERVIEW_CACHE["data"] is not None and (now - _OVERVIEW_CACHE["ts"]) < _OVERVIEW_TTL_S:
        return _OVERVIEW_CACHE["data"]

    with db.cursor() as cur:
        cur.execute(
            """
            SELECT
                ROUND(AVG(ST_Y(geom::geometry))::numeric, 4)::float AS lat,
                ROUND(AVG(ST_X(geom::geometry))::numeric, 4)::float AS lon,
                COUNT(*)::int AS count,
                COUNT(*) FILTER (WHERE COALESCE(camera_category, 'alpr') = 'alpr')::int AS alpr_count,
                COUNT(*) FILTER (WHERE camera_category = 'speed')::int AS speed_count,
                COUNT(*) FILTER (WHERE camera_category = 'red_light')::int AS red_light_count
            FROM cameras
            GROUP BY ST_SnapToGrid(geom::geometry, 0.25, 0.25)
            """
        )
        rows = cur.fetchall()
    _OVERVIEW_CACHE["data"] = rows
    _OVERVIEW_CACHE["ts"] = now
    return rows


@app.post("/cameras/bbox", response_model=list[Camera], tags=["Cameras"])
def cameras_in_bbox(query: BBoxQuery, db=Depends(get_db)):
    """Return all cameras within a lat/lon bounding box.
    Caps at 8,000 for continental/macro views to maintain 60fps rendering.
    Prioritizes speed & red-light/RTOR cameras first so citation pins remain visible alongside ALPR clusters.
    """
    span_lon = query.max_lon - query.min_lon
    cats = _sanitize_categories(query.categories)
    cat_sql = "AND COALESCE(camera_category, 'alpr') = ANY(%s)" if cats else ""
    cat_param = [cats] if cats else []
    limit_sql = "LIMIT 8000" if span_lon > 8.0 else ""
    with db.cursor() as cur:
        cur.execute(
            f"""
            SELECT {_CAMERA_SELECT_COLS}
            FROM cameras
            WHERE geom && ST_MakeEnvelope(%s, %s, %s, %s, 4326)
              {cat_sql}
            ORDER BY (COALESCE(camera_category, 'alpr') != 'alpr') DESC, confidence DESC
            {limit_sql}
            """,
            (query.min_lon, query.min_lat, query.max_lon, query.max_lat, *cat_param),
        )
        return cur.fetchall()


@app.post("/cameras/nearby", response_model=list[Camera], tags=["Cameras"])
def cameras_nearby(query: NearbyQuery, db=Depends(get_db)):
    """Return cameras within radius_m meters of a point, ordered by distance."""
    cats = _sanitize_categories(query.categories)
    cat_sql = "AND COALESCE(camera_category, 'alpr') = ANY(%s)" if cats else ""
    cat_param = [cats] if cats else []
    with db.cursor() as cur:
        cur.execute(
            f"""
            SELECT {_CAMERA_SELECT_COLS},
                   ST_Distance(geom, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography) AS distance_m
            FROM cameras
            WHERE ST_DWithin(
                geom,
                ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography,
                %s
            )
              {cat_sql}
            ORDER BY distance_m ASC
            """,
            (query.lon, query.lat, query.lon, query.lat, query.radius_m, *cat_param),
        )
        return cur.fetchall()


@app.post("/cameras/corridor", response_model=list[Camera], tags=["Cameras"])
def cameras_in_corridor(
    origin_lat: float = Query(..., ge=-90, le=90),
    origin_lon: float = Query(..., ge=-180, le=180),
    dest_lat: float = Query(..., ge=-90, le=90),
    dest_lon: float = Query(..., ge=-180, le=180),
    buffer_deg: float = Query(default=0.05, ge=0.01, le=1.0,
                               description="Buffer in degrees around the straight-line corridor"),
    db=Depends(get_db),
):
    """
    Return cameras within a buffered corridor between origin and destination.
    Used by the routing service to determine which cameras to exclude.
    """
    min_lat = min(origin_lat, dest_lat) - buffer_deg
    max_lat = max(origin_lat, dest_lat) + buffer_deg
    min_lon = min(origin_lon, dest_lon) - buffer_deg
    max_lon = max(origin_lon, dest_lon) + buffer_deg

    with db.cursor() as cur:
        cur.execute(
            f"""
            SELECT {_CAMERA_SELECT_COLS}
            FROM cameras
            WHERE geom && ST_MakeEnvelope(%s, %s, %s, %s, 4326)
            ORDER BY confidence DESC
            """,
            (min_lon, min_lat, max_lon, max_lat),
        )
        return cur.fetchall()


@app.get("/cameras/{camera_id}", response_model=Camera, tags=["Cameras"])
def get_camera(camera_id: int, db=Depends(get_db)):
    with db.cursor() as cur:
        cur.execute(
            f"""
            SELECT {_CAMERA_SELECT_COLS}
            FROM cameras
            WHERE id = %s
            """,
            (camera_id,),
        )
        row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Camera not found")
    return row


STATE_FIPS_TO_ABBR = {
    "01": "AL", "02": "AK", "04": "AZ", "05": "AR", "06": "CA", "08": "CO", "09": "CT", "10": "DE",
    "11": "DC", "12": "FL", "13": "GA", "15": "HI", "16": "ID", "17": "IL", "18": "IN", "19": "IA",
    "20": "KS", "21": "KY", "22": "LA", "23": "ME", "24": "MD", "25": "MA", "26": "MI", "27": "MN",
    "28": "MS", "29": "MO", "30": "MT", "31": "NE", "32": "NV", "33": "NH", "34": "NJ", "35": "NM",
    "36": "NY", "37": "NC", "38": "ND", "39": "OH", "40": "OK", "41": "OR", "42": "PA", "44": "RI",
    "45": "SC", "46": "SD", "47": "TN", "48": "TX", "49": "UT", "50": "VT", "51": "VA", "53": "WA",
    "54": "WV", "55": "WI", "56": "WY",
}

DIRECTION_DEGREES = {
    "NB": 0, "N": 0,
    "NE": 45,
    "EB": 90, "E": 90,
    "SE": 135,
    "SB": 180, "S": 180,
    "SW": 225,
    "WB": 270, "W": 270,
    "NW": 315,
}


def _clean_place(name: str | None) -> str | None:
    if not name:
        return None
    cleaned = re.sub(r"\s+(city|town|village|borough|cdp|county|parish)$", "", name.strip(), flags=re.IGNORECASE).strip()
    return cleaned or name.strip()


def _fetch_civic_context(
    cur,
    agency_slug: str | None,
    state_abbr: str | None,
    place_name: str | None = None,
    county_name: str | None = None,
):
    """Fetch enforcement actions, statewide statutory caps, contracts, misuse incidents & federal awards."""
    actions = []
    contract = None
    incidents = []
    federal_awards = []
    city_clean = _clean_place(place_name)
    county_clean = _clean_place(county_name)
    try:
        if agency_slug or state_abbr:
            cur.execute(
                """
                SELECT action_key, agency_slug, jurisdiction_name, state, action_type,
                       action_date, headline, summary, statute_or_vote, retention_cap_days,
                       source_label, source_url
                FROM agency_actions
                WHERE (%s IS NOT NULL AND agency_slug = %s)
                   OR (%s IS NOT NULL AND agency_slug IS NULL AND state = %s)
                ORDER BY (agency_slug IS NOT NULL) DESC, action_date DESC
                LIMIT 6
                """,
                (agency_slug, agency_slug, state_abbr, state_abbr),
            )
            actions = cur.fetchall()

        if agency_slug:
            cur.execute(
                """
                SELECT contract_key, agency_slug, city, state, vendor, status,
                       contract_value_usd, annual_cost_usd, camera_count, end_or_vote_date,
                       notes, source_label, source_url
                FROM agency_contracts
                WHERE agency_slug = %s
                LIMIT 1
                """,
                (agency_slug,),
            )
            contract = cur.fetchone()

        if agency_slug or (state_abbr and (city_clean or county_clean)):
            cur.execute(
                """
                SELECT incident_key, agency_slug, city, county, state, jurisdiction_name,
                       category, incident_date, headline, summary, source_label, source_url
                FROM agency_incidents
                WHERE (%s IS NOT NULL AND agency_slug = %s)
                   OR (
                        %s IS NOT NULL AND state = %s
                        AND (
                            (%s IS NOT NULL AND city IS NOT NULL AND lower(city) = lower(%s))
                            OR (%s IS NOT NULL AND county IS NOT NULL AND lower(county) = lower(%s))
                        )
                   )
                ORDER BY incident_date DESC
                LIMIT 4
                """,
                (
                    agency_slug, agency_slug,
                    state_abbr, state_abbr,
                    city_clean, city_clean,
                    county_clean, county_clean,
                ),
            )
            incidents = cur.fetchall()

        if agency_slug or (state_abbr and city_clean):
            cur.execute(
                """
                SELECT award_id, award_type, agency_slug, city, state, awarding_agency,
                       recipient_name, amount_usd::float AS amount_usd, start_date,
                       description, source_url
                FROM federal_alpr_awards
                WHERE (%s IS NOT NULL AND agency_slug = %s)
                   OR (%s IS NOT NULL AND state = %s AND %s IS NOT NULL AND city IS NOT NULL AND lower(city) = lower(%s))
                ORDER BY amount_usd DESC
                LIMIT 4
                """,
                (agency_slug, agency_slug, state_abbr, state_abbr, city_clean, city_clean),
            )
            federal_awards = cur.fetchall()

        foia_requests = []
        if agency_slug or (state_abbr and city_clean):
            cur.execute(
                """
                SELECT request_id, agency_slug, agency_name, city, state, title,
                       status, submitted_at, completed_at, foia_url
                FROM agency_foia_requests
                WHERE (%s IS NOT NULL AND agency_slug = %s)
                   OR (%s IS NOT NULL AND state = %s AND %s IS NOT NULL AND city IS NOT NULL AND lower(city) = lower(%s))
                ORDER BY (status = 'done') DESC, completed_at DESC NULLS LAST, submitted_at DESC NULLS LAST
                LIMIT 6
                """,
                (agency_slug, agency_slug, state_abbr, state_abbr, city_clean, city_clean),
            )
            foia_requests = cur.fetchall()

        court_cases = []
        if agency_slug or (state_abbr and city_clean):
            cur.execute(
                """
                SELECT case_key, docket_id, agency_slug, city, state, case_name,
                       court, date_filed, docket_number, case_url, summary
                FROM agency_court_cases
                WHERE (%s IS NOT NULL AND agency_slug = %s)
                   OR (%s IS NOT NULL AND state = %s AND %s IS NOT NULL AND city IS NOT NULL AND lower(city) = lower(%s))
                ORDER BY date_filed DESC NULLS LAST
                LIMIT 4
                """,
                (agency_slug, agency_slug, state_abbr, state_abbr, city_clean, city_clean),
            )
            court_cases = cur.fetchall()
    except Exception as e:
        log.warning(f"Civic context lookup skipped: {e}")
        return actions, contract, incidents, federal_awards, [], []
    return actions, contract, incidents, federal_awards, foia_requests, court_cases


@app.get("/cameras/{camera_id}/agency", tags=["Cameras"])
def get_camera_agency(camera_id: int, db=Depends(get_db)):
    """
    Return operating agency and verified transparency portal metadata
    (retention, 30-day search volume, data sharing reach, prohibited uses),
    OR automated speed/red-light enforcement metadata & municipal program dossier.
    """
    with db.cursor() as cur:
        cur.execute(
            """
            SELECT COALESCE(camera_category, 'alpr') AS camera_category,
                   notes, enforcement_rule, fine_range, retention_summary,
                   program_url, status_label, city AS cam_city, state AS cam_state,
                   direction, facing_direction, confidence, verified_at,
                   COALESCE(verification_count, 0) AS verification_count,
                   COALESCE(removal_votes, 0) AS removal_votes,
                   last_verified_status
            FROM cameras
            WHERE id = %s
            """,
            (camera_id,),
        )
        cam_meta = cur.fetchone()
        if not cam_meta:
            raise HTTPException(status_code=404, detail="Camera not found")

        cur.execute(
            """
            SELECT
                camera_id,
                statefp,
                place_name,
                county_name,
                jurisdiction_level,
                jurisdiction_name,
                operator,
                owner_name,
                owner_type,
                agency_slug,
                display_agency_name,
                agency_type,
                portal_url,
                portal_cameras,
                portal_searches_30d,
                portal_retention_days,
                portal_vehicles_captured_30d,
                portal_hotlist_hits_30d,
                portal_hotlist_hit_rate,
                portal_sharing_partners_count,
                portal_receiving_partners_count,
                portal_sharing_partners,
                portal_prohibited_uses,
                portal_public_search_audit,
                portal_last_updated,
                has_verified_portal,
                data_attribution
            FROM camera_agency
            WHERE camera_id = %s
            """,
            (camera_id,),
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Camera not found")

        cat = cam_meta.get("camera_category") or "alpr"
        state_abbr = cam_meta.get("cam_state") or (
            STATE_FIPS_TO_ABBR.get(str(row.get("statefp") or "").zfill(2)) if row.get("statefp") else None
        )
        city_name = cam_meta.get("cam_city") or row.get("place_name")

        if cat != "alpr":
            enf_program = None
            try:
                cur.execute(
                    """
                    SELECT program_key, city, state, agency_name, camera_type, vendor, status,
                           live_date, camera_count, statute, trigger_threshold, fine_structure,
                           contract_value_usd, annual_cost_usd, projected_gross_revenue_usd,
                           fee_model, retention_rule, rtor_enforcement, rtor_notes,
                           program_url, calibration_url, impact_report_url, summary
                    FROM enforcement_programs
                    WHERE (%s IS NOT NULL AND state = %s AND %s IS NOT NULL AND lower(city) = lower(%s))
                    ORDER BY (camera_type = %s) DESC, id ASC
                    LIMIT 1
                    """,
                    (state_abbr, state_abbr, city_name, city_name, cat),
                )
                enf_program = cur.fetchone()
            except Exception as e:
                log.warning(f"Enforcement program lookup skipped: {e}")

            result = dict(row)
            result["has_verified_portal"] = False
            result["agency_slug"] = None
            result["state"] = state_abbr
            result["camera_category"] = cat
            result["notes"] = cam_meta.get("notes")
            result["enforcement_rule"] = cam_meta.get("enforcement_rule")
            result["fine_range"] = cam_meta.get("fine_range")
            result["retention_summary"] = cam_meta.get("retention_summary")
            result["program_url"] = cam_meta.get("program_url")
            result["status_label"] = cam_meta.get("status_label")
            result["direction"] = cam_meta.get("direction")
            result["facing_direction"] = cam_meta.get("facing_direction")
            result["confidence"] = cam_meta.get("confidence")
            result["verified_at"] = cam_meta.get("verified_at")
            result["verification_count"] = cam_meta.get("verification_count", 0)
            result["removal_votes"] = cam_meta.get("removal_votes", 0)
            result["last_verified_status"] = cam_meta.get("last_verified_status")
            result["enforcement_program"] = enf_program
            result["data_attribution"] = "Municipal Open Data & OSM Enforcement Tags"
            return result

        actions, contract, incidents, federal_awards, foia_requests, court_cases = _fetch_civic_context(
            cur,
            row.get("agency_slug"),
            state_abbr,
            row.get("place_name"),
            row.get("county_name"),
        )
        evidence_submissions = _fetch_evidence_submissions(
            cur,
            agency_slug=row.get("agency_slug"),
            state_abbr=state_abbr,
            city_name=row.get("place_name"),
            camera_id=camera_id,
        )
    result = dict(row)
    result["camera_category"] = "alpr"
    result["state"] = state_abbr
    result["direction"] = cam_meta.get("direction")
    result["facing_direction"] = cam_meta.get("facing_direction")
    result["confidence"] = cam_meta.get("confidence")
    result["verified_at"] = cam_meta.get("verified_at")
    result["verification_count"] = cam_meta.get("verification_count", 0)
    result["removal_votes"] = cam_meta.get("removal_votes", 0)
    result["last_verified_status"] = cam_meta.get("last_verified_status")
    result["actions"] = actions
    result["contract"] = contract
    result["incidents"] = incidents
    result["federal_awards"] = federal_awards
    result["foia_requests"] = foia_requests
    result["court_cases"] = court_cases
    result["evidence_submissions"] = evidence_submissions
    return result


AGENCY_SORT_CLAUSES = {
    "cameras": "total_cameras DESC NULLS LAST, organization_count DESC NULLS LAST, agency_name ASC",
    "retention": "data_retention DESC NULLS LAST, organization_count DESC NULLS LAST, agency_name ASC",
    "sharing": "organization_count DESC NULLS LAST, total_cameras DESC NULLS LAST, agency_name ASC",
    "receiving": "receiving_organization_count DESC NULLS LAST, organization_count DESC NULLS LAST, agency_name ASC",
    "vehicles": "vehicles_captured DESC NULLS LAST, total_cameras DESC NULLS LAST, agency_name ASC",
    "searches": "total_searches DESC NULLS LAST, total_cameras DESC NULLS LAST, agency_name ASC",
    "unaudited": "(public_search_audit IS FALSE) DESC, organization_count DESC NULLS LAST, data_retention DESC NULLS LAST, agency_name ASC",
}


@app.get("/agencies", tags=["Agencies"])
def list_agencies(
    state: str | None = Query(default=None, max_length=2, description="Filter by state (e.g. CA, TX, WA)"),
    q: str | None = Query(default=None, max_length=100, description="Search by agency name, city, or county"),
    sort: str = Query(default="cameras", description="Sort metric: cameras, retention, sharing, receiving, vehicles, searches, unaudited"),
    audit: str = Query(default="all", description="Filter by search audit publication: all, unaudited, audited"),
    limit: int = Query(default=100, ge=1, le=2000),
    offset: int = Query(default=0, ge=0),
    include_states: bool = Query(default=False),
    db=Depends(get_db),
):
    """
    Searchable, sortable leaderboard of law enforcement agencies with verified Flock Safety transparency portals.
    Attribution: Eyes on Flock (CC BY-SA 4.0).
    """
    where_sql = "WHERE 1=1"
    params = []
    if state:
        where_sql += " AND state = %s"
        params.append(state.upper())
    if q:
        where_sql += " AND (agency_name ILIKE %s OR city ILIKE %s OR county ILIKE %s OR slug ILIKE %s)"
        like_q = f"%{q}%"
        params.extend([like_q, like_q, like_q, like_q])
    if audit == "unaudited":
        where_sql += " AND public_search_audit IS FALSE"
    elif audit == "audited":
        where_sql += " AND public_search_audit IS TRUE"

    order_sql = AGENCY_SORT_CLAUSES.get(sort, AGENCY_SORT_CLAUSES["cameras"])
    query = f"""
        SELECT
            slug, portal_url, agency_name, city, county, state, agency_type,
            population, total_cameras, total_searches, data_retention,
            vehicles_captured, hotlist_hits, hotlist_hit_rate,
            organization_count, receiving_organization_count,
            prohibited_uses, public_search_audit, data_last_updated,
            attribution
        FROM agency_portals
        {where_sql}
        ORDER BY {order_sql}
        LIMIT %s OFFSET %s
    """
    summary_sql = f"""
        SELECT
            COUNT(*)::int AS total_matching,
            COUNT(DISTINCT state)::int AS states_count,
            COALESCE(SUM(total_cameras), 0)::bigint AS total_cameras,
            COUNT(*) FILTER (WHERE public_search_audit IS FALSE)::int AS unaudited_count,
            COUNT(*) FILTER (WHERE public_search_audit IS TRUE)::int AS audited_count,
            COALESCE(MAX(data_retention), 0)::int AS max_retention_days,
            COALESCE(MAX(organization_count), 0)::int AS max_sharing_partners,
            COALESCE(MAX(vehicles_captured), 0)::bigint AS max_vehicles_captured
        FROM agency_portals
        {where_sql}
    """

    with db.cursor() as cur:
        cur.execute(summary_sql, params)
        summary = cur.fetchone()
        cur.execute(query, [*params, limit, offset])
        rows = cur.fetchall()
        states_list = None
        if include_states:
            cur.execute(
                "SELECT state, COUNT(*)::int AS count FROM agency_portals GROUP BY state ORDER BY state ASC"
            )
            states_list = cur.fetchall()

    resp = {
        "total": summary["total_matching"] if summary else len(rows),
        "showing": len(rows),
        "summary": summary,
        "agencies": rows,
    }
    if states_list is not None:
        resp["states"] = states_list
    return resp


@app.get("/agencies/{slug}", tags=["Agencies"])
def get_agency(slug: str, db=Depends(get_db)):
    """Get full transparency profile, sharing network, enforcement actions, misuse incidents & federal awards."""
    with db.cursor() as cur:
        cur.execute("SELECT * FROM agency_portals WHERE slug = %s", (slug,))
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Agency portal not found")
        actions, contract, incidents, federal_awards, foia_requests, court_cases = _fetch_civic_context(
            cur, row.get("slug"), row.get("state"), row.get("city"), row.get("county")
        )
        history_rows = []
        diff_rows = []
        try:
            cur.execute(
                """
                SELECT snapshot_date, total_cameras, data_retention,
                       organization_count, receiving_organization_count,
                       public_search_audit, total_searches, vehicles_captured, recorded_at
                FROM agency_portals_history
                WHERE slug = %s
                ORDER BY snapshot_date DESC
                LIMIT 24
                """,
                (slug,),
            )
            history_rows = cur.fetchall()
            cur.execute(
                """
                SELECT id, snapshot_date, previous_snapshot_date, change_type,
                       severity, summary, field_name, old_value, new_value,
                       delta_numeric, detected_at
                FROM agency_portal_diffs
                WHERE slug = %s
                ORDER BY snapshot_date DESC, id DESC
                LIMIT 20
                """,
                (slug,),
            )
            diff_rows = cur.fetchall()
        except Exception:
            db.rollback()
        evidence_submissions = _fetch_evidence_submissions(
            cur,
            agency_slug=row.get("slug"),
            state_abbr=row.get("state"),
            city_name=row.get("city"),
        )
        radar_rows = []
        try:
            cur.execute(
                """
                SELECT id, event_key, agency_slug, city, county, state, jurisdiction_name,
                       vendor, event_status, title, summary, published_at, source_label,
                       source_url, source_type
                FROM municipal_radar_events
                WHERE agency_slug = %s
                   OR (state = %s AND city IS NOT NULL AND %s IS NOT NULL AND lower(city) = lower(%s))
                ORDER BY published_at DESC NULLS LAST, id DESC
                LIMIT 10
                """,
                (row.get("slug"), row.get("state"), row.get("city"), row.get("city")),
            )
            radar_rows = cur.fetchall()
        except Exception:
            db.rollback()
    result = dict(row)
    result["actions"] = actions
    result["contract"] = contract
    result["incidents"] = incidents
    result["federal_awards"] = federal_awards
    result["foia_requests"] = foia_requests
    result["court_cases"] = court_cases
    result["history"] = history_rows
    result["diffs"] = diff_rows
    result["evidence_submissions"] = evidence_submissions
    result["radar_events"] = radar_rows
    return result


@app.get("/agencies/{slug}/history", tags=["Agencies"])
def get_agency_history(slug: str, db=Depends(get_db)):
    """Return historical transparency portal disclosure snapshots & change diffs for an agency."""
    with db.cursor() as cur:
        cur.execute(
            """
            SELECT snapshot_date, total_cameras, data_retention,
                   organization_count, receiving_organization_count,
                   public_search_audit, total_searches, vehicles_captured, recorded_at
            FROM agency_portals_history
            WHERE slug = %s
            ORDER BY snapshot_date DESC
            LIMIT 60
            """,
            (slug,),
        )
        snapshots = cur.fetchall()
        diffs = []
        try:
            cur.execute(
                """
                SELECT id, snapshot_date, previous_snapshot_date, change_type,
                       severity, summary, field_name, old_value, new_value,
                       delta_numeric, detected_at
                FROM agency_portal_diffs
                WHERE slug = %s
                ORDER BY snapshot_date DESC, id DESC
                LIMIT 60
                """,
                (slug,),
            )
            diffs = cur.fetchall()
        except Exception:
            db.rollback()
    return {"slug": slug, "snapshots": snapshots, "diffs": diffs}


@app.get("/portals/changes", tags=["Agencies"])
def list_portal_changes(
    state: str | None = Query(default=None, max_length=2),
    change_type: str | None = Query(default=None, max_length=32),
    severity: str | None = Query(default=None, max_length=16),
    limit: int = Query(default=60, ge=1, le=200),
    db=Depends(get_db),
):
    """Return chronological transparency portal policy/sharing/takedown diffs."""
    where_parts = ["1=1"]
    params: list = []
    if state:
        where_parts.append("d.state = %s")
        params.append(state.upper())
    if change_type:
        where_parts.append("d.change_type = %s")
        params.append(change_type)
    if severity:
        where_parts.append("d.severity = %s")
        params.append(severity.lower())
    where_sql = " AND ".join(where_parts)

    with db.cursor() as cur:
        cur.execute(
            f"""
            SELECT d.id, d.slug, d.agency_name, d.state, d.snapshot_date,
                   d.previous_snapshot_date, d.change_type, d.severity,
                   d.summary, d.field_name, d.old_value, d.new_value,
                   d.delta_numeric, d.detected_at,
                   ap.portal_url, ap.portal_status
            FROM agency_portal_diffs d
            LEFT JOIN agency_portals ap ON ap.slug = d.slug
            WHERE {where_sql}
            ORDER BY d.snapshot_date DESC,
                     CASE d.severity WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
                     ABS(COALESCE(d.delta_numeric, 0)) DESC,
                     d.id DESC
            LIMIT %s
            """,
            (*params, limit),
        )
        changes = cur.fetchall()

        cur.execute(
            f"""
            SELECT
                COUNT(*)::int AS total_changes,
                COUNT(*) FILTER (WHERE d.severity = 'high')::int AS high_severity,
                COUNT(*) FILTER (WHERE d.change_type = 'portal_offline')::int AS offline_portals,
                COUNT(*) FILTER (WHERE d.change_type IN ('sharing_spike', 'out_of_state_added'))::int AS sharing_spikes,
                COUNT(*) FILTER (WHERE d.change_type = 'new_portal')::int AS new_portals,
                MAX(d.snapshot_date) AS latest_snapshot
            FROM agency_portal_diffs d
            WHERE {where_sql}
            """,
            tuple(params),
        )
        summary = cur.fetchone()
    return {"summary": summary, "changes": changes}


@app.get("/civic/feed", tags=["Agencies"])
def get_civic_feed(
    state: str | None = Query(default=None, max_length=2),
    action_type: str | None = Query(default=None, max_length=32),
    status: str | None = Query(default=None, max_length=32),
    db=Depends(get_db),
):
    """Returns verified legal actions, state laws, municipal contracts, documented misuse incidents & USASpending awards."""
    st_upper = state.upper() if state else None
    act_where = "WHERE 1=1"
    act_params = []
    if st_upper:
        act_where += " AND state = %s"
        act_params.append(st_upper)
    if action_type:
        act_where += " AND action_type = %s"
        act_params.append(action_type)

    con_where = "WHERE 1=1"
    con_params = []
    if st_upper:
        con_where += " AND state = %s"
        con_params.append(st_upper)
    if status:
        con_where += " AND status = %s"
        con_params.append(status)

    geo_where = "WHERE 1=1"
    geo_params = []
    if st_upper:
        geo_where += " AND state = %s"
        geo_params.append(st_upper)

    with db.cursor() as cur:
        cur.execute(
            f"""
            SELECT action_key, agency_slug, jurisdiction_name, state, action_type,
                   action_date, headline, summary, statute_or_vote, retention_cap_days,
                   source_label, source_url
            FROM agency_actions
            {act_where}
            ORDER BY action_date DESC, id DESC
            """,
            act_params,
        )
        actions = cur.fetchall()

        cur.execute(
            f"""
            SELECT contract_key, agency_slug, city, state, vendor, status,
                   contract_value_usd, annual_cost_usd, camera_count, end_or_vote_date,
                   notes, source_label, source_url
            FROM agency_contracts
            {con_where}
            ORDER BY
              CASE status WHEN 'terminated' THEN 1 WHEN 'switched' THEN 2 WHEN 'expired' THEN 3 ELSE 4 END,
              contract_value_usd DESC NULLS LAST
            """,
            con_params,
        )
        contracts = cur.fetchall()

        cur.execute(
            f"""
            SELECT incident_key, agency_slug, city, county, state, jurisdiction_name,
                   category, incident_date, headline, summary, source_label, source_url
            FROM agency_incidents
            {geo_where}
            ORDER BY incident_date DESC, id DESC
            """,
            geo_params,
        )
        incidents = cur.fetchall()

        cur.execute(
            f"""
            SELECT award_id, award_type, agency_slug, city, state, awarding_agency,
                   recipient_name, amount_usd::float AS amount_usd, start_date,
                   description, source_url
            FROM federal_alpr_awards
            {geo_where}
            ORDER BY amount_usd DESC, start_date DESC NULLS LAST
            """,
            geo_params,
        )
        federal_awards = cur.fetchall()

        cur.execute(
            f"""
            SELECT request_id, agency_slug, agency_name, city, state, title,
                   status, submitted_at, completed_at, foia_url
            FROM agency_foia_requests
            {geo_where}
            ORDER BY (status = 'done') DESC, completed_at DESC NULLS LAST, submitted_at DESC NULLS LAST
            LIMIT 60
            """,
            geo_params,
        )
        foia_requests = cur.fetchall()

        cur.execute(
            f"""
            SELECT COUNT(*)::int AS cnt FROM agency_foia_requests {geo_where}
            """,
            geo_params,
        )
        foia_total = (cur.fetchone() or {}).get("cnt", len(foia_requests))

        cur.execute(
            f"""
            SELECT case_key, docket_id, agency_slug, city, state, case_name,
                   court, date_filed, docket_number, case_url, summary
            FROM agency_court_cases
            {geo_where}
            ORDER BY date_filed DESC NULLS LAST
            LIMIT 40
            """,
            geo_params,
        )
        court_cases = cur.fetchall()

        radar_events = []
        try:
            radar_where = "WHERE 1=1"
            radar_params: list = []
            if st_upper:
                radar_where += " AND state = %s"
                radar_params.append(st_upper)
            if status and status in ("pending_vote", "terminated", "paused", "approved"):
                radar_where += " AND event_status = %s"
                radar_params.append(status)
            cur.execute(
                f"""
                SELECT id, event_key, agency_slug, city, county, state, jurisdiction_name,
                       vendor, event_status, title, summary, published_at, source_label,
                       source_url, source_type
                FROM municipal_radar_events
                {radar_where}
                ORDER BY CASE event_status WHEN 'pending_vote' THEN 1 WHEN 'terminated' THEN 2 WHEN 'paused' THEN 3 ELSE 4 END,
                         published_at DESC NULLS LAST, id DESC
                LIMIT 60
                """,
                radar_params,
            )
            radar_events = cur.fetchall()
        except Exception as e:
            log.warning(f"Municipal radar query skipped: {e}")

    return {
        "summary": {
            "total_actions": len(actions),
            "contracts_tracked": len(contracts),
            "terminated_or_switched": sum(1 for c in contracts if c.get("status") in ("terminated", "switched", "expired")),
            "state_laws_count": sum(1 for a in actions if a.get("action_type") == "statute_cap"),
            "incidents_count": len(incidents),
            "federal_awards_count": len(federal_awards),
            "foia_requests_count": foia_total,
            "court_cases_count": len(court_cases),
            "radar_events_count": len(radar_events),
            "radar_pending_count": sum(1 for r in radar_events if r.get("event_status") == "pending_vote"),
            "radar_terminated_count": sum(1 for r in radar_events if r.get("event_status") == "terminated"),
        },
        "actions": actions,
        "contracts": contracts,
        "incidents": incidents,
        "federal_awards": federal_awards,
        "foia_requests": foia_requests,
        "court_cases": court_cases,
        "radar_events": radar_events,
    }


@app.get("/enforcement/feed", tags=["Agencies"])
def get_enforcement_feed(
    state: str | None = Query(default=None, max_length=2),
    camera_type: str | None = Query(default=None, max_length=32),
    db=Depends(get_db),
):
    """Returns automated speed & red-light/RTOR municipal programs, vendor economics & ticket hotspots."""
    st_upper = state.upper() if state else None
    prog_where = "WHERE 1=1"
    prog_params: list = []
    if st_upper:
        prog_where += " AND state = %s"
        prog_params.append(st_upper)
    if camera_type and camera_type in ("speed", "red_light", "speed_and_red_light"):
        prog_where += " AND camera_type = %s"
        prog_params.append(camera_type)

    hs_where = "WHERE 1=1"
    hs_params: list = []
    if st_upper:
        hs_where += " AND state = %s"
        hs_params.append(st_upper)
    if camera_type and camera_type in ("speed", "red_light"):
        hs_where += " AND camera_type = %s"
        hs_params.append(camera_type)

    with db.cursor() as cur:
        cur.execute(
            f"""
            SELECT program_key, city, state, agency_name, camera_type, vendor, status,
                   live_date, camera_count, statute, trigger_threshold, fine_structure,
                   contract_value_usd, annual_cost_usd, projected_gross_revenue_usd,
                   fee_model, retention_rule, rtor_enforcement, rtor_notes,
                   program_url, calibration_url, impact_report_url, summary
            FROM enforcement_programs
            {prog_where}
            ORDER BY
              CASE WHEN live_date = '2026-12-07' THEN 0
                   WHEN status = 'live' THEN 1
                   WHEN status = 'rebooting' THEN 2
                   ELSE 3 END,
              camera_count DESC NULLS LAST
            """,
            prog_params,
        )
        programs = cur.fetchall()

        cur.execute(
            f"""
            SELECT hotspot_key, city, state, camera_type, intersection, lat, lon,
                   citations_count, period_label, rtor_share_note, source_label, source_url
            FROM enforcement_hotspots
            {hs_where}
            ORDER BY citations_count DESC NULLS LAST, id ASC
            LIMIT 25
            """,
            hs_params,
        )
        hotspots = cur.fetchall()

        cur.execute(
            """
            SELECT
                COUNT(*) FILTER (WHERE camera_category = 'speed')::int AS speed_count,
                COUNT(*) FILTER (WHERE camera_category = 'red_light')::int AS red_light_count,
                COUNT(*) FILTER (WHERE COALESCE(camera_category, 'alpr') = 'alpr')::int AS alpr_count
            FROM cameras
            """
        )
        cat_counts = cur.fetchone() or {}

    return {
        "summary": {
            "programs_count": len(programs),
            "live_programs_count": sum(1 for p in programs if p.get("status") == "live"),
            "speed_cameras_mapped": cat_counts.get("speed_count", 0),
            "red_light_cameras_mapped": cat_counts.get("red_light_count", 0),
            "alpr_cameras_mapped": cat_counts.get("alpr_count", 0),
            "hotspots_count": len(hotspots),
        },
        "programs": programs,
        "hotspots": hotspots,
    }


_NON_CA_STATES = (
    "AL|AK|AZ|AR|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|"
    "NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC"
)
_STRICT_OUT_STATE_RE = re.compile(
    rf"(?:,\s*|\s)({_NON_CA_STATES})\s+(?:PD|SO|DPS|HP|SP|DA|Police|Sheriff|"
    r"Highway Patrol|State Police|Marshals|Constable|Task Force|Univ|College)\b"
)
_FEDERAL_PARTNER_RE = re.compile(
    r"\b(FBI|DHS|CBP|ICE|HSI|DEA|ATF|USMS|USSS|USCG|DOJ|U\.S\.|Federal|"
    r"Border Patrol|Postal Inspection|NCIS|HIDTA|Regional Intel|Fusion)\b",
    re.I,
)
_CA_COUNTY_FALSE_POS = ("RIV ", "COUNTY", "CONTRA ", "SAN ", "LOS ", "VENTURA", "FRESNO")


def _detect_ca_sb34_shares(partners) -> tuple[list[str], list[str]]:
    """Detect non-CA state & federal/fusion shares in a California agency portal."""
    if not isinstance(partners, list):
        return [], []
    out_state: list[str] = []
    federal: list[str] = []
    for raw in partners:
        s = str(raw).strip()
        if not s:
            continue
        if _FEDERAL_PARTNER_RE.search(s):
            federal.append(s)
        elif " CA " not in f" {s} " and not s.endswith(" CA"):
            m = _STRICT_OUT_STATE_RE.search(s)
            if not m:
                continue
            if m.group(1) == "CO" and any(w in s.upper() for w in _CA_COUNTY_FALSE_POS):
                continue
            out_state.append(s)
    return out_state, federal


def _normalize_retail_brand(op: str | None) -> tuple[str, str, str]:
    """Return (brand_key, brand_name, vendor_hint) for private/commercial ALPR operators."""
    raw = (op or "").strip()
    low = raw.lower()
    vendor = "Other Private / Commercial"
    if "flock" in low:
        vendor = "Flock Safety"
    elif "genetec" in low:
        vendor = "Genetec"
    elif "motorola" in low or "vigilant" in low:
        vendor = "Motorola / Vigilant"
    elif "axis" in low:
        vendor = "Axis Communications"
    elif "platesmart" in low:
        vendor = "PlateSmart"
    elif "drn" in low:
        vendor = "DRN (Motorola)"

    rules = [
        ("lowes", "Lowe's Home Improvement", ("lowe's", "lowes")),
        ("home_depot", "The Home Depot", ("home depot",)),
        ("simon", "Simon Property Group", ("simon property",)),
        ("walmart", "Walmart", ("walmart",)),
        ("meijer", "Meijer", ("meijer",)),
        ("kaiser", "Kaiser Permanente", ("kaiser permanente",)),
        ("dierbergs", "Dierbergs Markets", ("dierbergs",)),
        ("target", "Target", ("target",)),
        ("costco", "Costco", ("costco",)),
        ("brookfield", "Malls & Retail REITs (Brookfield / Galleria)", ("brookfield", "mall", "galleria", "shopping center", "plaza", "town center")),
        ("hoa", "HOAs & Private Neighborhoods", ("hoa", "homeowners", "poa", "property owners", "subdivision")),
        ("unbranded_vendor", "Unbranded Private / Commercial ALPR", ("platesmart", "cyclops", "ndi recognition", "alpr camera", "flock safety", "drn", "motorola", "vigilant", "genetec")),
    ]
    for bkey, bname, needles in rules:
        if any(n in low for n in needles):
            return bkey, bname, vendor
    return "commercial_other", (raw.split("(")[0].strip() or "Other Private Commercial"), vendor


_FEED_CACHE: dict[str, tuple[float, dict]] = {}
_FEED_CACHE_TTL_S = 600.0


def _cache_get_feed(key: str) -> dict | None:
    hit = _FEED_CACHE.get(key)
    if hit and (time.monotonic() - hit[0]) < _FEED_CACHE_TTL_S:
        return hit[1]
    return None


def _cache_set_feed(key: str, val: dict) -> dict:
    _FEED_CACHE[key] = (time.monotonic(), val)
    return val


@app.get("/compliance/feed", tags=["Agencies"])
def get_compliance_feed(
    state: str | None = Query(default=None, max_length=2),
    db=Depends(get_db),
):
    """
    Scan agency portals & enforcement programs for statutory compliance gaps:
    1. CA SB 34 out-of-state / federal sharing alerts
    2. Statewide retention-day cap overruns (e.g. WA SB 6002 21-day cap)
    3. Unaudited high-sharing portals (search logs hidden with 100+ outside shares or 180+d retention)
    4. CA AB 645 speed enforcement calibration & disclosure gaps
    """
    st_upper = state.upper() if state else None
    cache_key = f"compliance:{st_upper or 'ALL'}"
    if cached := _cache_get_feed(cache_key):
        return cached
    with db.cursor() as cur:
        # 1. CA SB 34 cross-border sharing scan
        sb34_alerts: list[dict] = []
        if not st_upper or st_upper == "CA":
            cur.execute(
                """
                SELECT slug, agency_name, city, county, state, portal_url, total_cameras,
                       data_retention, organization_count, public_search_audit, organizations_shared_with
                FROM agency_portals
                WHERE state = 'CA'
                  AND (jsonb_typeof(organizations_shared_with) = 'array' OR COALESCE(organization_count, 0) > 0)
                """
            )
            for p in cur.fetchall():
                out_state, fed = _detect_ca_sb34_shares(p.get("organizations_shared_with"))
                if out_state or fed:
                    sb34_alerts.append({
                        "slug": p["slug"],
                        "agency_name": p["agency_name"],
                        "city": p.get("city"),
                        "county": p.get("county"),
                        "state": "CA",
                        "portal_url": p.get("portal_url"),
                        "total_cameras": p.get("total_cameras"),
                        "data_retention": p.get("data_retention"),
                        "organization_count": p.get("organization_count") or 0,
                        "public_search_audit": p.get("public_search_audit"),
                        "out_of_state_count": len(out_state),
                        "federal_count": len(fed),
                        "sample_out_of_state": out_state[:12],
                        "sample_federal": fed[:8],
                        "statute": "CA SB 34 (Cal. Civ. Code § 1798.90.55)",
                    })
            sb34_alerts.sort(
                key=lambda x: (x["out_of_state_count"] + x["federal_count"], x["organization_count"]),
                reverse=True,
            )

        # 2. Retention cap overruns vs state statute caps
        st_filter = "AND p.state = %s" if st_upper else ""
        st_params = [st_upper] if st_upper else []
        cur.execute(
            f"""
            SELECT DISTINCT ON (p.slug)
                   p.slug, p.agency_name, p.city, p.county, p.state, p.portal_url,
                   p.total_cameras, p.data_retention, p.organization_count, p.public_search_audit,
                   a.retention_cap_days, a.statute_or_vote, a.headline AS statute_headline
            FROM agency_portals p
            JOIN agency_actions a
              ON a.state = p.state
             AND a.action_type = 'statute_cap'
             AND a.retention_cap_days IS NOT NULL
            WHERE p.data_retention > a.retention_cap_days
              {st_filter}
            ORDER BY p.slug, (p.data_retention - a.retention_cap_days) DESC
            """,
            st_params,
        )
        retention_overruns = sorted(
            cur.fetchall(),
            key=lambda r: ((r.get("data_retention") or 0) - (r.get("retention_cap_days") or 0)),
            reverse=True,
        )

        # 3. Unaudited high-reach / long-retention portals
        cur.execute(
            f"""
            SELECT slug, agency_name, city, county, state, portal_url, total_cameras,
                   data_retention, organization_count, vehicles_captured, public_search_audit
            FROM agency_portals p
            WHERE public_search_audit IS FALSE
              AND (COALESCE(organization_count, 0) >= 100 OR COALESCE(data_retention, 0) >= 180)
              {st_filter}
            ORDER BY COALESCE(organization_count, 0) DESC, COALESCE(data_retention, 0) DESC
            LIMIT 40
            """,
            st_params,
        )
        unaudited_high_reach = cur.fetchall()

        # 4. Enforcement calibration & purge transparency gaps
        enf_filter = "AND state = %s" if st_upper else ""
        cur.execute(
            f"""
            SELECT program_key, city, state, agency_name, camera_type, vendor, status,
                   camera_count, statute, contract_value_usd, annual_cost_usd,
                   projected_gross_revenue_usd, retention_rule, program_url, calibration_url
            FROM enforcement_programs
            WHERE calibration_url IS NULL
              AND status IN ('live', 'under_construction', 'rebooting')
              {enf_filter}
            ORDER BY (status = 'live') DESC, camera_count DESC NULLS LAST
            """,
            st_params,
        )
        calibration_gaps = cur.fetchall()

    return _cache_set_feed(cache_key, {
        "summary": {
            "sb34_cross_border_count": len(sb34_alerts),
            "retention_overruns_count": len(retention_overruns),
            "unaudited_high_reach_count": len(unaudited_high_reach),
            "calibration_gaps_count": len(calibration_gaps),
        },
        "sb34_alerts": sb34_alerts,
        "retention_overruns": retention_overruns,
        "unaudited_high_reach": unaudited_high_reach,
        "calibration_gaps": calibration_gaps,
    })


@app.get("/retail/feed", tags=["Agencies"])
def get_retail_feed(
    state: str | None = Query(default=None, max_length=2),
    limit: int = Query(default=30, ge=1, le=100),
    db=Depends(get_db),
):
    """
    Private & commercial 'Shadow Grid' leaderboard: FOIA-exempt corporate retail,
    mall REIT, and HOA ALPR cameras mapped nationwide.
    """
    st_upper = state.upper() if state else None
    cache_key = f"retail:{st_upper or 'ALL'}:{limit}"
    if cached := _cache_get_feed(cache_key):
        return cached
    st_fips = next((k for k, v in STATE_FIPS_TO_ABBR.items() if v == st_upper), None) if st_upper else None
    params = [st_fips] if st_fips else []

    with db.cursor() as cur:
        cur.execute(
            f"""
            WITH candidate_priv AS MATERIALIZED (
                SELECT id, ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lon, operator, geom::geometry AS g
                FROM cameras
                WHERE COALESCE(camera_category, 'alpr') = 'alpr'
                  AND operator IS NOT NULL
                  AND operator ~* '(lowe.?s|home depot|walmart|simon property|meijer|kaiser permanente|dierbergs|brookfield|galleria|hoa|homeowners|shopping center|mall|plaza|target|costco|platesmart|ndi recognition)'
                  AND operator !~* '(police|sheriff|dept|department|patrol|highway|turnpike|dot|ministry|transports|township|university|college|transit|city of|county of|parkway|authority|state trooper)'
                ORDER BY id DESC
                LIMIT 7500
            )
            SELECT cp.id, cp.lat, cp.lon, cp.operator,
                   COALESCE(jp.statefp, jc.statefp) AS statefp,
                   COALESCE(jp.place_name, jc.county_name) AS place_name
            FROM candidate_priv cp
            LEFT JOIN LATERAL (
                SELECT statefp, name AS place_name FROM jurisdiction_place
                WHERE ST_Intersects(geom, cp.g)
                LIMIT 1
            ) jp ON TRUE
            LEFT JOIN LATERAL (
                SELECT statefp, name AS county_name FROM jurisdiction_county
                WHERE ST_Intersects(geom, cp.g)
                LIMIT 1
            ) jc ON TRUE
            {"WHERE COALESCE(jp.statefp, jc.statefp) = %s" if st_fips else ""}
            """,
            params,
        )
        rows = cur.fetchall()

    grouped: dict[str, dict] = {}
    state_totals: dict[str, int] = {}
    hoa_count = 0

    for row in rows:
        bkey, bname, vendor = _normalize_retail_brand(row.get("operator"))
        st = STATE_FIPS_TO_ABBR.get(str(row.get("statefp") or "").zfill(2), "")
        if st:
            state_totals[st] = state_totals.get(st, 0) + 1
        if bkey == "hoa":
            hoa_count += 1

        bucket = grouped.setdefault(
            bname if bkey == "commercial_other" else bkey,
            {
                "brand_key": bkey,
                "brand_name": bname,
                "camera_count": 0,
                "vendors": set(),
                "states": set(),
                "cities": {},
                "samples": [],
            },
        )
        bucket["camera_count"] += 1
        bucket["vendors"].add(vendor)
        if st:
            bucket["states"].add(st)
        city_lbl = ", ".join(p for p in (row.get("place_name"), st) if p)
        if city_lbl:
            bucket["cities"][city_lbl] = bucket["cities"].get(city_lbl, 0) + 1
        if len(bucket["samples"]) < 4:
            bucket["samples"].append({
                "id": row["id"],
                "lat": row["lat"],
                "lon": row["lon"],
                "city": row.get("place_name"),
                "state": st,
                "operator": row.get("operator"),
            })

    brands_out = []
    for item in sorted(grouped.values(), key=lambda x: x["camera_count"], reverse=True)[:limit]:
        top_cities = [
            {"city": c, "count": cnt}
            for c, cnt in sorted(item["cities"].items(), key=lambda kv: kv[1], reverse=True)[:4]
        ]
        brands_out.append({
            "brand_key": item["brand_key"],
            "brand_name": item["brand_name"],
            "camera_count": item["camera_count"],
            "vendors": sorted(item["vendors"]),
            "states_count": len(item["states"]),
            "states": sorted(item["states"])[:12],
            "top_cities": top_cities,
            "samples": item["samples"],
        })

    top_states = [
        {"state": st, "count": cnt}
        for st, cnt in sorted(state_totals.items(), key=lambda kv: kv[1], reverse=True)[:15]
    ]
    return _cache_set_feed(cache_key, {
        "summary": {
            "total_private_cameras": len(rows),
            "brands_count": len(grouped),
            "states_count": len(state_totals),
            "hoa_cameras_count": hoa_count,
        },
        "brands": brands_out,
        "by_state": top_states,
    })


class EvidenceLookupRequest(BaseModel):
    lat: float = Field(..., ge=-90, le=90)
    lon: float = Field(..., ge=-180, le=180)
    radius_m: int = Field(default=800, ge=100, le=5000)


@app.post("/evidence/lookup", tags=["Agencies"])
def lookup_evidence(req: EvidenceLookupRequest, db=Depends(get_db)):
    """
    Public Defender & Journalist Discovery Lookup:
    Return all ALPR, speed & red-light cameras within radius_m meters of a point,
    linked with local portals, search-audit status, private/FOIA-exempt counts,
    statutory caps, MuckRock FOIAs, CourtListener dockets & misuse records.
    """
    with db.cursor() as cur:
        # 1. Resolve city / county / state once for the center coordinate (instant GIST point lookup)
        cur.execute(
            """
            SELECT
                (SELECT name FROM jurisdiction_place WHERE ST_Intersects(geom, ST_SetSRID(ST_MakePoint(%s, %s), 4326)) LIMIT 1) AS place_name,
                (SELECT name FROM jurisdiction_county WHERE ST_Intersects(geom, ST_SetSRID(ST_MakePoint(%s, %s), 4326)) LIMIT 1) AS county_name,
                COALESCE(
                    (SELECT statefp FROM jurisdiction_place WHERE ST_Intersects(geom, ST_SetSRID(ST_MakePoint(%s, %s), 4326)) LIMIT 1),
                    (SELECT statefp FROM jurisdiction_county WHERE ST_Intersects(geom, ST_SetSRID(ST_MakePoint(%s, %s), 4326)) LIMIT 1)
                ) AS statefp
            """,
            (req.lon, req.lat, req.lon, req.lat, req.lon, req.lat, req.lon, req.lat),
        )
        geo_ctx = cur.fetchone() or {}
        place_name = geo_ctx.get("place_name")
        county_name = geo_ctx.get("county_name")
        center_state = (
            STATE_FIPS_TO_ABBR.get(str(geo_ctx.get("statefp") or "").zfill(2))
            if geo_ctx.get("statefp")
            else None
        )

        # 2. Fetch nearby cameras directly via spatial GIST index (no heavy view join)
        cur.execute(
            """
            SELECT
                id,
                ST_Y(geom::geometry) AS lat,
                ST_X(geom::geometry) AS lon,
                source,
                COALESCE(camera_category, 'alpr') AS camera_category,
                operator, direction, confidence, notes,
                enforcement_rule, fine_range, retention_summary, program_url, status_label,
                city, state,
                ST_Distance(geom, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography) AS distance_m
            FROM cameras
            WHERE ST_DWithin(
                geom,
                ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography,
                %s
            )
            ORDER BY distance_m ASC
            LIMIT 120
            """,
            (req.lon, req.lat, req.lon, req.lat, req.radius_m),
        )
        cam_rows = cur.fetchall()

        # 3. Match verified agency portals in this jurisdiction
        agencies_by_slug: dict[str, dict] = {}
        if center_state and (place_name or county_name):
            cur.execute(
                """
                SELECT slug, agency_name, city, county, state, portal_url,
                       data_retention, public_search_audit, organization_count, organizations_shared_with
                FROM agency_portals
                WHERE state = %s
                  AND (
                    (%s IS NOT NULL AND city IS NOT NULL AND lower(city) = lower(%s))
                    OR (%s IS NOT NULL AND county IS NOT NULL AND lower(county) = lower(%s))
                  )
                ORDER BY (city IS NOT NULL AND %s IS NOT NULL AND lower(city) = lower(%s)) DESC,
                         COALESCE(total_cameras, 0) DESC
                LIMIT 6
                """,
                (center_state, place_name, place_name, county_name, county_name, place_name, place_name),
            )
            for p in cur.fetchall():
                out_st, fed = _detect_ca_sb34_shares(p.get("organizations_shared_with")) if center_state == "CA" else ([], [])
                agencies_by_slug[p["slug"]] = {
                    "slug": p["slug"],
                    "agency_name": p["agency_name"],
                    "state": p["state"],
                    "city": p.get("city"),
                    "county": p.get("county"),
                    "portal_url": p.get("portal_url"),
                    "data_retention": p.get("data_retention"),
                    "public_search_audit": p.get("public_search_audit"),
                    "organization_count": p.get("organization_count"),
                    "sb34_out_of_state_count": len(out_st),
                    "sb34_federal_count": len(fed),
                }

        primary_agency = next(iter(agencies_by_slug.values()), None)
        states_seen: set[str] = {center_state} if center_state else set()
        cities_seen: set[tuple[str, str]] = {(center_state, place_name)} if (center_state and place_name) else set()
        alpr_cnt = speed_cnt = rlc_cnt = private_cnt = 0

        cameras_out = []
        for r in cam_rows:
            cat = r.get("camera_category") or "alpr"
            if cat == "speed":
                speed_cnt += 1
            elif cat == "red_light":
                rlc_cnt += 1
            else:
                alpr_cnt += 1

            st = r.get("state") or center_state
            cty = r.get("city") or place_name
            if st:
                states_seen.add(st)
            if st and cty:
                cities_seen.add((st, cty))

            bkey, _, _ = _normalize_retail_brand(r.get("operator"))
            op_low = (r.get("operator") or "").lower()
            is_gov_op = any(k in op_low for k in ("police", "sheriff", "dept", "department", "patrol", "highway", "dot", "university", "college", "transit", "city of", "county of"))
            is_private_foia_exempt = (
                cat == "alpr"
                and not is_gov_op
                and bkey != "commercial_other"
            )
            if is_private_foia_exempt:
                private_cnt += 1

            cameras_out.append({
                "id": r["id"],
                "lat": r["lat"],
                "lon": r["lon"],
                "camera_category": cat,
                "operator": r.get("operator"),
                "distance_m": round(float(r.get("distance_m") or 0), 1),
                "direction": r.get("direction"),
                "enforcement_rule": r.get("enforcement_rule"),
                "fine_range": r.get("fine_range"),
                "retention_summary": r.get("retention_summary"),
                "status_label": r.get("status_label"),
                "jurisdiction_name": cty or county_name,
                "state": st,
                "city": cty,
                "agency_slug": None if is_private_foia_exempt else (primary_agency["slug"] if primary_agency else None),
                "display_agency_name": None if is_private_foia_exempt else (primary_agency["agency_name"] if primary_agency else None),
                "portal_public_search_audit": None if is_private_foia_exempt else (primary_agency.get("public_search_audit") if primary_agency else None),
                "portal_retention_days": None if is_private_foia_exempt else (primary_agency.get("data_retention") if primary_agency else None),
                "is_private_foia_exempt": is_private_foia_exempt,
            })

        # Aggregate civic/legal records across matched agencies & cities
        seen_keys: dict[str, set] = {k: set() for k in ("act", "con", "inc", "aw", "foia", "case")}
        agg = {
            "actions": [],
            "contracts": [],
            "incidents": [],
            "federal_awards": [],
            "foia_requests": [],
            "court_cases": [],
        }

        targets = [
            (slug, ag.get("state"), ag.get("city"), ag.get("county"))
            for slug, ag in agencies_by_slug.items()
        ]
        if not targets:
            for st, cty in cities_seen:
                targets.append((None, st, cty, None))
            for st in states_seen:
                if not any(t[1] == st for t in targets):
                    targets.append((None, st, None, None))

        for slug, st, cty, cnty in targets[:8]:
            actions, contract, incidents, awards, foias, cases = _fetch_civic_context(
                cur, slug, st, cty, cnty
            )
            for a in actions:
                if a["action_key"] not in seen_keys["act"]:
                    seen_keys["act"].add(a["action_key"])
                    agg["actions"].append(a)
            if contract and contract["contract_key"] not in seen_keys["con"]:
                seen_keys["con"].add(contract["contract_key"])
                agg["contracts"].append(contract)
            for i in incidents:
                if i["incident_key"] not in seen_keys["inc"]:
                    seen_keys["inc"].add(i["incident_key"])
                    agg["incidents"].append(i)
            for w in awards:
                if w["award_id"] not in seen_keys["aw"]:
                    seen_keys["aw"].add(w["award_id"])
                    agg["federal_awards"].append(w)
            for f in foias:
                if f["request_id"] not in seen_keys["foia"]:
                    seen_keys["foia"].add(f["request_id"])
                    agg["foia_requests"].append(f)
            for cc in cases:
                if cc["case_key"] not in seen_keys["case"]:
                    seen_keys["case"].add(cc["case_key"])
                    agg["court_cases"].append(cc)

        enforcement_programs = []
        if cities_seen or states_seen:
            for st, cty in list(cities_seen)[:4]:
                cur.execute(
                    """
                    SELECT program_key, city, state, agency_name, camera_type, vendor, status,
                           statute, trigger_threshold, fine_structure, retention_rule,
                           calibration_url, program_url
                    FROM enforcement_programs
                    WHERE state = %s AND lower(city) = lower(%s)
                    """,
                    (st, cty),
                )
                enforcement_programs.extend(cur.fetchall())

        evidence_submissions = _fetch_evidence_submissions(
            cur,
            agency_slug=primary_agency["slug"] if primary_agency else None,
            state_abbr=center_state,
            city_name=place_name,
            lat=req.lat,
            lon=req.lon,
            radius_m=req.radius_m,
        )

    agencies_list = list(agencies_by_slug.values())
    unaudited_cnt = sum(1 for a in agencies_list if a.get("public_search_audit") is False)
    return {
        "lat": req.lat,
        "lon": req.lon,
        "radius_m": req.radius_m,
        "summary": {
            "total_cameras": len(cameras_out),
            "alpr_count": alpr_cnt,
            "speed_count": speed_cnt,
            "red_light_count": rlc_cnt,
            "private_foia_exempt_count": private_cnt,
            "agencies_count": len(agencies_list),
            "unaudited_portals_count": unaudited_cnt,
            "lawsuits_count": len(agg["court_cases"]),
            "incidents_count": len(agg["incidents"]),
            "foia_releases_count": len(agg["foia_requests"]),
            "contracts_count": len(agg["contracts"]),
            "evidence_submissions_count": len(evidence_submissions),
        },
        "cameras": cameras_out,
        "agencies": agencies_list,
        "enforcement_programs": enforcement_programs,
        "evidence_submissions": evidence_submissions,
        **agg,
    }


def _send_resend_email(
    to_addrs: list[str],
    subject: str,
    email_text: str,
    unsubscribe_url: str | None = None,
) -> None:
    """Best-effort transactional email via Resend with optional RFC 8058 unsubscribe headers."""
    resend_key = os.getenv("RESEND_API_KEY")
    if not resend_key or not to_addrs:
        return
    payload: dict = {
        "from": "Fourth Route Alerts <alerts@fourthroute.org>",
        "to": to_addrs,
        "subject": subject,
        "text": email_text,
    }
    if unsubscribe_url:
        payload["headers"] = {
            "List-Unsubscribe": f"<{unsubscribe_url}>",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        }
    try:
        requests.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {resend_key}", "Content-Type": "application/json"},
            json=payload,
            timeout=5,
        )
    except Exception as e:
        log.warning(f"Failed to send email via Resend: {e}")


def _send_admin_alert(subject: str, webhook_text: str, email_text: str) -> None:
    """Dispatch best-effort notification via Webhook and/or Resend if configured."""
    webhook_url = os.getenv("ALERT_WEBHOOK_URL")
    if webhook_url:
        try:
            requests.post(webhook_url, json={"text": webhook_text}, timeout=5)
        except Exception as e:
            log.warning(f"Failed to post alert webhook: {e}")

    alert_email = os.getenv("ALERT_EMAIL", "bthornley@gmail.com")
    _send_resend_email([alert_email], subject, email_text)


def _notify_new_camera_report(
    report_id: int,
    lat: float,
    lon: float,
    operator: str,
    notes: str,
    placement_type: str | None = None,
    facing_direction: str | None = None,
):
    """Best-effort notification via Webhook or Resend if configured."""
    log.info(
        f"🚨 NEW CAMERA REPORTED [ID #{report_id}]: ({lat}, {lon}) operator={operator} placement={placement_type} dir={facing_direction}"
    )

    extra = []
    if placement_type:
        extra.append(f"Placement: {placement_type}")
    if facing_direction:
        extra.append(f"Facing: {facing_direction}")
    extra_line = " · ".join(extra)

    _send_admin_alert(
        subject=f"🚨 New Camera Reported: ({lat:.4f}, {lon:.4f})",
        webhook_text=(
            f"🚨 *New ALPR Camera Reported* (ID #{report_id})\n"
            f"• Location: {lat:.5f}, {lon:.5f}\n"
            f"• Operator: {operator or 'Unknown'}\n"
            + (f"• {extra_line}\n" if extra_line else "")
            + f"• Notes: {notes or 'None'}\n• Inspect: https://fourthroute.org?lat={lat}&lon={lon}"
        ),
        email_text=(
            f"A user reported a new surveillance camera:\n\n"
            f"ID: #{report_id}\n"
            f"Coordinates: {lat}, {lon}\n"
            f"Operator: {operator or 'Not specified'}\n"
            + (f"{extra_line}\n" if extra_line else "")
            + f"Notes: {notes or 'None'}\n\n"
            f"Map link: https://fourthroute.org?lat={lat}&lon={lon}"
        ),
    )


class ProInterestRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=200)
    organization: str | None = Field(default=None, max_length=200)
    role_type: str | None = Field(default="defense_counsel", max_length=64)
    request_kind: str = Field(..., pattern="^(agency_alert|corridor_alert|state_alert|pro_batch_api)$")
    target_slug: str | None = Field(default=None, max_length=160)
    target_label: str | None = Field(default=None, max_length=240)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)
    radius_m: int | None = Field(default=None, ge=50, le=50000)
    incident_date: str | None = Field(default=None, max_length=64)
    notes: str | None = Field(default=None, max_length=1000)

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        s = v.strip()
        if "@" not in s or "." not in s.split("@")[-1]:
            raise ValueError("Valid email address required")
        return s


@app.post("/pro/interest", tags=["Agencies"], status_code=201)
def submit_pro_interest(req: ProInterestRequest, background_tasks: BackgroundTasks, db=Depends(get_db)):
    """Capture agency/corridor change alert & Pro legal/API waitlist signups."""
    with db.cursor() as cur:
        cur.execute(
            """
            INSERT INTO legal_monitor_requests (
                email, organization, role_type, request_kind,
                target_slug, target_label, lat, lon, radius_m, incident_date, notes
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING id, unsubscribe_token
            """,
            (
                req.email,
                req.organization,
                req.role_type,
                req.request_kind,
                req.target_slug,
                req.target_label,
                req.lat,
                req.lon,
                req.radius_m,
                req.incident_date,
                req.notes,
            ),
        )
        row = cur.fetchone()
        new_id = row["id"]
        unsub_token = row["unsubscribe_token"]
    db.commit()

    api_base = os.getenv("PUBLIC_API_URL", "https://fourth-route-production.up.railway.app").rstrip("/")
    unsub_url = f"{api_base}/pro/unsubscribe?token={unsub_token}"
    target_desc = req.target_label or req.target_slug or "your selected corridor"

    background_tasks.add_task(
        _send_resend_email,
        [req.email],
        f"Fourth Route Alert Subscription Confirmed: {target_desc}",
        (
            f"You're subscribed to Fourth Route alerts for {target_desc}.\n\n"
            f"We'll email this address only when tracked police/retail transparency portals, "
            f"retention policies, or corridor flags change — or for Pro Beta access if requested.\n\n"
            f"—\n"
            f"Fourth Route · https://www.fourthroute.org\n"
            f"Unsubscribe & permanently delete your email: {unsub_url}"
        ),
        unsub_url,
    )

    background_tasks.add_task(
        _send_admin_alert,
        subject=f"⚖️ New Pro/Alert Request ({req.request_kind}): {req.target_label or req.target_slug or req.email}",
        webhook_text=(
            f"⚖️ *New Pro / Legal Monitor Signup* (#{new_id})\n"
            f"• Kind: `{req.request_kind}` · Role: `{req.role_type}`\n"
            f"• Email: {req.email} ({req.organization or 'No org'})\n"
            f"• Target: {req.target_label or req.target_slug or 'Corridor'}"
        ),
        email_text=(
            f"New Lane A Legal/Pro alert signup (#{new_id}):\n\n"
            f"Kind: {req.request_kind}\nRole: {req.role_type}\nEmail: {req.email}\n"
            f"Org: {req.organization or 'N/A'}\nTarget: {req.target_label or req.target_slug or 'N/A'}\n"
            f"Coords: {req.lat}, {req.lon} (r={req.radius_m})\nIncident Date: {req.incident_date or 'N/A'}\n"
            f"Notes: {req.notes or 'None'}\n"
        ),
    )
    return {
        "id": new_id,
        "status": "registered",
        "unsubscribe_url": unsub_url,
        "message": "Registered! We will notify you on policy/camera changes and Pro batch access.",
    }


def _unsubscribe_html(title: str, body: str) -> str:
    return (
        "<!doctype html><html lang='en'><head><meta charset='utf-8'>"
        "<meta name='viewport' content='width=device-width,initial-scale=1'>"
        f"<title>{title} — Fourth Route</title></head>"
        "<body style='margin:0;background:#0d0d1e;color:#e2e8f0;"
        "font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;"
        "display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px'>"
        "<div style='max-width:460px;background:#13132b;border:1px solid #2d2d55;"
        "border-radius:14px;padding:28px;text-align:center'>"
        f"<h1 style='margin:0 0 10px;font-size:20px;color:#4ade80'>{title}</h1>"
        f"<p style='margin:0 0 20px;font-size:14px;line-height:1.5;color:#cbd5e1'>{body}</p>"
        "<a href='https://www.fourthroute.org/portals' "
        "style='display:inline-block;padding:10px 18px;border-radius:8px;"
        "background:#4ade80;color:#052e16;font-weight:700;font-size:13px;text-decoration:none'>"
        "Return to Fourth Route →</a></div></body></html>"
    )


@app.api_route("/pro/unsubscribe", methods=["GET", "POST"], response_class=HTMLResponse, tags=["Agencies"])
async def unsubscribe_pro_alerts(request: Request, token: str = Query("", max_length=128), db=Depends(get_db)):
    """One-click RFC 8058 unsubscribe that permanently deletes subscriber rows for that email."""
    tok = (token or "").strip()
    if not tok and request.method == "POST":
        try:
            body_bytes = await request.body()
            body_text = body_bytes.decode("utf-8", errors="ignore")
            m = re.search(r"(?:^|&)token=([A-Za-z0-9-]+)", body_text)
            if m:
                tok = m.group(1)
        except Exception:
            tok = ""

    if not re.fullmatch(r"[A-Za-z0-9-]{16,64}", tok):
        return HTMLResponse(
            _unsubscribe_html("Invalid Unsubscribe Link", "Please use the full unsubscribe link from your email."),
            status_code=400,
        )

    with db.cursor() as cur:
        cur.execute(
            "SELECT email FROM legal_monitor_requests WHERE unsubscribe_token = %s LIMIT 1",
            (tok,),
        )
        row = cur.fetchone()
        if row and row.get("email"):
            cur.execute(
                "DELETE FROM legal_monitor_requests WHERE LOWER(TRIM(email)) = LOWER(TRIM(%s))",
                (row["email"],),
            )
    db.commit()

    return HTMLResponse(
        _unsubscribe_html(
            "✓ Unsubscribed",
            "Your email address and watchlist subscriptions have been permanently deleted from Fourth Route.",
        ),
        status_code=200,
    )


VALID_EVIDENCE_RECORD_TYPES = {
    "foia_response",
    "calibration_log",
    "ticket_dismissed",
    "signage_audit",
}


def _scrub_pii_text(value: str | None) -> str:
    """Redact emails, phone numbers, and SSN-like sequences before storing community records."""
    if not value:
        return ""
    cleaned = re.sub(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", "[REDACTED EMAIL]", value)
    cleaned = re.sub(r"\b\d{3}-\d{2}-\d{4}\b", "[REDACTED ID]", cleaned)
    cleaned = re.sub(r"(?<!\d)(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}(?!\d)", "[REDACTED PHONE]", cleaned)
    return cleaned.strip()


def _fetch_evidence_submissions(
    cur,
    agency_slug: str | None = None,
    state_abbr: str | None = None,
    city_name: str | None = None,
    camera_id: int | None = None,
    lat: float | None = None,
    lon: float | None = None,
    radius_m: float = 1600,
    limit: int = 12,
) -> list[dict]:
    """Fetch approved community-contributed FOIA logs & ticket outcome records matching context."""
    conds: list[str] = []
    params: list = []
    if camera_id is not None:
        conds.append("camera_id = %s")
        params.append(camera_id)
    if agency_slug:
        conds.append("agency_slug = %s")
        params.append(agency_slug)
    if state_abbr and city_name:
        conds.append("(state = %s AND city IS NOT NULL AND lower(city) = lower(%s))")
        params.extend([state_abbr.upper(), city_name.strip()])
    if lat is not None and lon is not None:
        deg_buf = max(0.005, radius_m / 111_000.0)
        conds.append(
            "(lat IS NOT NULL AND lon IS NOT NULL AND lat BETWEEN %s AND %s AND lon BETWEEN %s AND %s)"
        )
        params.extend([lat - deg_buf, lat + deg_buf, lon - deg_buf, lon + deg_buf])

    if not conds:
        return []
    try:
        cur.execute(
            f"""
            SELECT id, camera_id, agency_slug, state, city, lat, lon,
                   record_type, title, outcome_summary, source_url, created_at
            FROM camera_evidence_submissions
            WHERE status = 'approved' AND ({' OR '.join(conds)})
            ORDER BY created_at DESC
            LIMIT %s
            """,
            (*params, limit),
        )
        return cur.fetchall()
    except Exception as e:
        log.warning(f"Evidence submissions lookup skipped: {e}")
        return []


class EvidenceSubmissionRequest(BaseModel):
    camera_id: int | None = None
    agency_slug: str | None = Field(default=None, max_length=120)
    state: str | None = Field(default=None, max_length=2)
    city: str | None = Field(default=None, max_length=120)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)
    record_type: str = Field(..., max_length=32)
    title: str = Field(..., min_length=4, max_length=160)
    outcome_summary: str = Field(..., min_length=8, max_length=1200)
    source_url: str | None = Field(default=None, max_length=400)

    @field_validator("record_type")
    @classmethod
    def check_record_type(cls, v: str) -> str:
        val = (v or "").strip().lower()
        if val not in VALID_EVIDENCE_RECORD_TYPES:
            raise ValueError("Invalid record_type")
        return val

    @field_validator("source_url")
    @classmethod
    def check_source_url(cls, v: str | None) -> str | None:
        if not v or not v.strip():
            return None
        cleaned = v.strip()
        if not (cleaned.startswith("https://") or cleaned.startswith("http://")):
            raise ValueError("source_url must start with https:// or http://")
        return cleaned


@app.get("/evidence/submissions", tags=["Agencies"])
def list_evidence_submissions(
    agency_slug: str | None = Query(default=None, max_length=120),
    state: str | None = Query(default=None, max_length=2),
    camera_id: int | None = Query(default=None),
    limit: int = Query(default=30, ge=1, le=100),
    db=Depends(get_db),
):
    """List verified community-contributed FOIA responses, calibration logs, and dismissal outcomes."""
    where_parts = ["status = 'approved'"]
    params: list = []
    if agency_slug:
        where_parts.append("agency_slug = %s")
        params.append(agency_slug)
    if state:
        where_parts.append("state = %s")
        params.append(state.upper())
    if camera_id is not None:
        where_parts.append("camera_id = %s")
        params.append(camera_id)

    with db.cursor() as cur:
        cur.execute(
            f"""
            SELECT id, camera_id, agency_slug, state, city, lat, lon,
                   record_type, title, outcome_summary, source_url, created_at
            FROM camera_evidence_submissions
            WHERE {' AND '.join(where_parts)}
            ORDER BY created_at DESC
            LIMIT %s
            """,
            (*params, limit),
        )
        items = cur.fetchall()
    return {"total": len(items), "submissions": items}


@app.post("/evidence/submissions", tags=["Agencies"], status_code=201)
def submit_evidence_record(
    req: EvidenceSubmissionRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    db=Depends(get_db),
):
    """Contribute a redacted FOIA response, calibration log, signage audit, or citation outcome."""
    submitter_hash = _compute_voter_hash(request)
    clean_title = _scrub_pii_text(req.title)
    clean_summary = _scrub_pii_text(req.outcome_summary)
    st = req.state.strip().upper() if req.state else None
    cty = req.city.strip() if req.city else None

    with db.cursor() as cur:
        cur.execute(
            """
            INSERT INTO camera_evidence_submissions (
                camera_id, agency_slug, state, city, lat, lon,
                record_type, title, outcome_summary, source_url,
                status, submitter_hash
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'approved', %s)
            RETURNING id, camera_id, agency_slug, state, city, lat, lon,
                      record_type, title, outcome_summary, source_url, created_at
            """,
            (
                req.camera_id,
                req.agency_slug,
                st,
                cty,
                req.lat,
                req.lon,
                req.record_type,
                clean_title,
                clean_summary,
                req.source_url,
                submitter_hash,
            ),
        )
        row = cur.fetchone()
    db.commit()

    background_tasks.add_task(
        _send_admin_alert,
        subject=f"📂 New Evidence Vault Record ({req.record_type}): {clean_title}",
        webhook_text=(
            f"📂 *New Community Evidence Record* (#{row['id']})\n"
            f"• Type: `{req.record_type}` · Target: `{req.agency_slug or cty or st or 'Corridor'}`\n"
            f"• Title: {clean_title}"
        ),
        email_text=(
            f"New Evidence Vault submission (#{row['id']}):\n"
            f"Type: {req.record_type}\nAgency: {req.agency_slug or 'N/A'}\n"
            f"Location: {cty or ''} {st or ''}\nTitle: {clean_title}\n"
            f"Summary: {clean_summary}\nURL: {req.source_url or 'None'}\n"
        ),
    )
    return {
        "status": "saved",
        "submission": row,
        "message": "Record scrubbed and added to the Evidence Vault — thank you!",
    }


def verify_admin_token(
    x_admin_token: str | None = Header(default=None, alias="X-Admin-Token"),
    authorization: str | None = Header(default=None),
) -> bool:
    """
    Validate admin credentials via Header (X-Admin-Token or Authorization: Bearer <token>).

    Fails closed: if ADMIN_TOKEN is not configured, admin endpoints are disabled.
    (There is deliberately no default. A default token in a public repo is a public token.)
    Query-parameter tokens are not accepted because URLs end up in access logs.
    """
    expected_token = os.getenv("ADMIN_TOKEN")
    if not expected_token:
        raise HTTPException(status_code=503, detail="Admin endpoints are disabled")

    token = x_admin_token
    if not token and authorization:
        if authorization.startswith("Bearer "):
            token = authorization[7:].strip()
        else:
            token = authorization.strip()

    if not token or not hmac.compare_digest(token, expected_token):
        raise HTTPException(status_code=401, detail="Unauthorized admin token")
    return True


@app.post("/cameras/report", tags=["Crowdsourcing"], status_code=201)
def report_camera(report: CameraReport, background_tasks: BackgroundTasks, db=Depends(get_db)):
    """Submit a new user-reported camera sighting (goes into moderation queue)."""
    with db.cursor() as cur:
        cur.execute(
            """
            INSERT INTO camera_reports (lat, lon, camera_category, operator, notes, placement_type, facing_direction)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            RETURNING id
            """,
            (
                report.lat,
                report.lon,
                report.camera_category,
                report.operator,
                report.notes,
                report.placement_type,
                report.facing_direction,
            ),
        )
        new_id = cur.fetchone()["id"]
    db.commit()

    # Dispatch email / webhook notifications asynchronously without blocking client response
    background_tasks.add_task(
        _notify_new_camera_report,
        new_id,
        report.lat,
        report.lon,
        f"[{report.camera_category.upper()}] {report.operator or 'Unknown'}",
        report.notes,
        report.placement_type,
        report.facing_direction,
    )

    return {"id": new_id, "status": "pending", "message": "Report received, thank you!"}


VALID_VERIFICATION_STATUSES = {"still_active", "removed", "blocked"}
VALID_MOUNT_TYPES = {"solar", "wired", "pole", "unknown"}


class CameraVerificationRequest(BaseModel):
    status: str = Field(..., max_length=24)
    facing_direction: str | None = Field(default=None, max_length=16)
    mount_type: str | None = Field(default=None, max_length=24)

    @field_validator("status")
    @classmethod
    def check_status(cls, v: str) -> str:
        val = (v or "").strip().lower()
        if val not in VALID_VERIFICATION_STATUSES:
            raise ValueError("status must be still_active, removed, or blocked")
        return val

    @field_validator("facing_direction")
    @classmethod
    def check_dir(cls, v: str | None) -> str | None:
        if not v:
            return None
        val = v.strip().upper()
        return val if val in DIRECTION_DEGREES else None

    @field_validator("mount_type")
    @classmethod
    def check_mount(cls, v: str | None) -> str | None:
        if not v:
            return None
        val = v.strip().lower()
        return val if val in VALID_MOUNT_TYPES else None


def _compute_voter_hash(request: Request) -> str:
    xff = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    ip = xff or (request.client.host if request.client else "unknown")
    ua = (request.headers.get("user-agent") or "")[:120]
    salt = os.getenv("VOTE_HASH_SALT", "fourthroute-ground-check-v1")
    return hashlib.sha256(f"{salt}:{ip}:{ua}".encode("utf-8")).hexdigest()[:32]


@app.post("/cameras/{camera_id}/verify", tags=["Crowdsourcing"])
def verify_camera(
    camera_id: int,
    payload: CameraVerificationRequest,
    request: Request,
    db=Depends(get_db),
):
    """Record a 1-tap ground-truth liveness/direction verification on an existing camera."""
    voter_hash = _compute_voter_hash(request)
    with db.cursor() as cur:
        cur.execute(
            """
            SELECT id, direction, facing_direction, confidence, verified_at,
                   COALESCE(verification_count, 0) AS verification_count,
                   COALESCE(removal_votes, 0) AS removal_votes,
                   last_verified_status
            FROM cameras
            WHERE id = %s
            """,
            (camera_id,),
        )
        cam = cur.fetchone()
        if not cam:
            raise HTTPException(status_code=404, detail="Camera not found")

        cur.execute(
            """
            SELECT id, status, created_at
            FROM camera_verifications
            WHERE camera_id = %s
              AND voter_hash = %s
              AND created_at > now() - interval '7 days'
            ORDER BY created_at DESC
            LIMIT 1
            """,
            (camera_id, voter_hash),
        )
        recent = cur.fetchone()
        if recent:
            new_dir = cam["direction"]
            new_facing = cam["facing_direction"]
            updated_dir = False
            if payload.facing_direction and new_dir is None:
                new_dir = DIRECTION_DEGREES.get(payload.facing_direction)
                new_facing = payload.facing_direction
                if new_dir is not None:
                    cur.execute(
                        "UPDATE cameras SET direction = %s, facing_direction = %s, updated_at = now() WHERE id = %s",
                        (new_dir, new_facing, camera_id),
                    )
                    cur.execute(
                        "UPDATE camera_verifications SET facing_direction = %s WHERE id = %s",
                        (new_facing, recent["id"]),
                    )
                    db.commit()
                    updated_dir = True
            return {
                "status": "already_verified",
                "camera_id": camera_id,
                "verification_count": cam["verification_count"],
                "removal_votes": cam["removal_votes"],
                "last_verified_status": cam["last_verified_status"],
                "confidence": cam["confidence"],
                "direction": new_dir,
                "facing_direction": new_facing,
                "verified_at": cam["verified_at"],
                "message": (
                    f"Saved lens direction ({new_facing}) — thank you!"
                    if updated_dir
                    else "Already recorded from this device in the last 7 days — thank you!"
                ),
            }

        cur.execute(
            """
            INSERT INTO camera_verifications (camera_id, status, facing_direction, mount_type, voter_hash)
            VALUES (%s, %s, %s, %s, %s)
            """,
            (camera_id, payload.status, payload.facing_direction, payload.mount_type, voter_hash),
        )

        new_dir = cam["direction"]
        new_facing = cam["facing_direction"]
        if payload.facing_direction and new_dir is None:
            new_dir = DIRECTION_DEGREES.get(payload.facing_direction)
            new_facing = payload.facing_direction

        cur_conf = float(cam["confidence"] if cam["confidence"] is not None else 1.0)
        v_count = int(cam["verification_count"] or 0) + 1
        r_votes = int(cam["removal_votes"] or 0)

        if payload.status == "still_active":
            new_conf = min(1.0, max(cur_conf, 0.85) + 0.05)
            new_last_status = "still_active"
        elif payload.status == "removed":
            r_votes += 1
            new_conf = min(cur_conf, 0.25) if r_votes >= 3 else max(0.35, round(cur_conf - 0.15, 2))
            new_last_status = "removed" if r_votes >= 3 else (cam["last_verified_status"] or "removal_reported")
        else:
            new_conf = cur_conf
            new_last_status = "blocked"

        cur.execute(
            """
            UPDATE cameras
            SET verification_count = %s,
                removal_votes = %s,
                last_verified_status = %s,
                confidence = %s,
                direction = %s,
                facing_direction = %s,
                verified_at = now(),
                updated_at = now()
            WHERE id = %s
            RETURNING verified_at
            """,
            (
                v_count,
                r_votes,
                new_last_status,
                new_conf,
                new_dir,
                new_facing,
                camera_id,
            ),
        )
        verified_at = cur.fetchone()["verified_at"]
    db.commit()

    return {
        "status": "recorded",
        "camera_id": camera_id,
        "verification_count": v_count,
        "removal_votes": r_votes,
        "last_verified_status": new_last_status,
        "confidence": new_conf,
        "direction": new_dir,
        "facing_direction": new_facing,
        "verified_at": verified_at,
        "message": (
            "Flagged as removed — confidence lowered pending review."
            if payload.status == "removed"
            else "Ground check saved — thank you!"
        ),
    }


@app.get("/admin/reports", tags=["Admin"])
def get_reports(
    status: str = Query(default="all", description="all, pending, approved, or rejected"),
    _auth: bool = Depends(verify_admin_token),
    db=Depends(get_db)
):
    """View crowdsourced camera reports for moderation."""
    query = """
        SELECT id, lat, lon, operator, notes, placement_type, facing_direction, status, created_at
        FROM camera_reports
    """
    params = []
    if status != "all":
        query += " WHERE status = %s"
        params.append(status)
    query += " ORDER BY created_at DESC LIMIT 100"

    with db.cursor() as cur:
        cur.execute(query, params)
        reports = cur.fetchall()

        cur.execute("SELECT COUNT(*) AS pending_count FROM camera_reports WHERE status = 'pending'")
        pending_cnt = cur.fetchone()["pending_count"]

    return {
        "pending_count": pending_cnt,
        "total_returned": len(reports),
        "reports": reports
    }


@app.post("/admin/reports/{report_id}/approve", tags=["Admin"])
def approve_report(report_id: int, _auth: bool = Depends(verify_admin_token), db=Depends(get_db)):
    """Approve a report: add to cameras table and mark approved."""
    with db.cursor() as cur:
        cur.execute("SELECT * FROM camera_reports WHERE id = %s", (report_id,))
        rep = cur.fetchone()
        if not rep:
            raise HTTPException(status_code=404, detail="Report not found")

        dir_deg = DIRECTION_DEGREES.get((rep.get("facing_direction") or "").upper())
        # Insert into cameras table
        cur.execute(
            """
            INSERT INTO cameras (geom, source, camera_category, operator, direction, notes, placement_type, facing_direction, confidence, verified_at)
            VALUES (ST_SetSRID(ST_Point(%s, %s), 4326)::geography, 'user', %s, %s, %s, %s, %s, %s, 1.0, now())
            RETURNING id
            """,
            (
                rep["lon"],
                rep["lat"],
                rep.get("camera_category") or "alpr",
                rep.get("operator") or "User Reported",
                dir_deg,
                rep.get("notes"),
                rep.get("placement_type"),
                rep.get("facing_direction"),
            ),
        )
        cam_id = cur.fetchone()["id"]

        cur.execute("UPDATE camera_reports SET status = 'approved' WHERE id = %s", (report_id,))
    db.commit()
    return {"message": "Report approved and added to active camera network", "camera_id": cam_id}


@app.post("/admin/reports/{report_id}/reject", tags=["Admin"])
def reject_report(report_id: int, _auth: bool = Depends(verify_admin_token), db=Depends(get_db)):
    """Reject a report."""
    with db.cursor() as cur:
        cur.execute("UPDATE camera_reports SET status = 'rejected' WHERE id = %s RETURNING id", (report_id,))
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Report not found")
    db.commit()
    return {"message": "Report rejected"}


@app.get("/sync/status", tags=["Admin"])
def sync_status(db=Depends(get_db)):
    """Return the last few sync log entries."""
    with db.cursor() as cur:
        cur.execute(
            """
            SELECT source, started_at, finished_at, inserted, updated, deleted, error
            FROM sync_log
            ORDER BY started_at DESC
            LIMIT 10
            """
        )
        logs = cur.fetchall()

        cur.execute("SELECT COUNT(*) AS total FROM cameras")
        total = cur.fetchone()["total"]

        cur.execute(
            "SELECT source, COUNT(*) AS count FROM cameras GROUP BY source ORDER BY source"
        )
        by_source = cur.fetchall()

        cur.execute(
            "SELECT COALESCE(camera_category, 'alpr') AS category, COUNT(*) AS count FROM cameras GROUP BY 1 ORDER BY 1"
        )
        by_category = cur.fetchall()

    return {
        "total_cameras": total,
        "by_source": by_source,
        "by_category": by_category,
        "recent_syncs": logs,
    }


# ---------------------------------------------------------------------------
# Routing endpoints (Phase 2)
# ---------------------------------------------------------------------------

class RouteRequest(BaseModel):
    origin_lat: float = Field(..., ge=-90, le=90)
    origin_lon: float = Field(..., ge=-180, le=180)
    dest_lat: float = Field(..., ge=-90, le=90)
    dest_lon: float = Field(..., ge=-180, le=180)
    exclusion_radius_m: float = Field(
        default=40, ge=10, le=200,
        description="Exclusion zone radius around each camera in metres"
    )
    corridor_buffer_deg: float = Field(
        default=0.05, ge=0.01, le=1.0,
        description="Bounding box buffer around straight-line corridor when fetching cameras"
    )
    costing: str = Field(
        default="auto",
        description="Valhalla costing model: auto, bicycle, pedestrian"
    )
    fallback: bool = Field(
        default=True,
        description="If no camera-free path exists, fall back to standard route"
    )
    use_highways: float = Field(
        default=0.0, ge=0.0, le=1.0,
        description="0=avoid freeways (recommended for camera avoidance — cameras are on surface streets), 0.5=neutral, 1=prefer freeways"
    )
    avoid_categories: list[str] = Field(
        default_factory=lambda: ["alpr"],
        description="Camera categories to actively avoid: alpr, speed, red_light"
    )


@app.post("/route", tags=["Routing"])
def route(req: RouteRequest, db=Depends(get_db)):
    """
    Get a camera-avoiding route between two points.

    Iteratively excludes cameras matching req.avoid_categories each candidate route passes
    and re-routes, returning the route with the fewest avoided cameras.
    All categories along the corridor are still returned for Dash Copilot alerts.
    """
    origin = (req.origin_lat, req.origin_lon)
    dest = (req.dest_lat, req.dest_lon)
    radius = _effective_radius(req.exclusion_radius_m)
    avoid_cats = _sanitize_categories(req.avoid_categories) or ["alpr"]

    # Cameras in the rough corridor (for map display & Dash Copilot alerts)
    cameras = _fetch_corridor_cameras(db, origin, dest, req.corridor_buffer_deg)

    try:
        result = find_privacy_route(
            origin=origin,
            destination=dest,
            cameras_near_route=lambda r: _cameras_near_route(db, r, radius, origin, dest, avoid_cats),
            exclusion_radius_m=radius,
            costing=req.costing,
            use_highways=req.use_highways,
        )
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Routing error: {e}")

    on_route = result["cameras_on_route"]
    on_ids = {c["id"] for c in on_route}
    avoided = sum(1 for cid in result["excluded_ids"] if cid not in on_ids)
    camera_free = len(on_route) == 0

    if not camera_free and not req.fallback:
        raise HTTPException(
            status_code=502,
            detail=f"Routing error: no camera-free path found ({len(on_route)} cameras on best route)",
        )

    summary = result["route"].get("trip", {}).get("summary", {})
    all_on_best = _cameras_near_route(db, result["route"], radius, origin, dest, None)

    return {
        "status": "avoided" if camera_free else "fallback",
        "cameras_in_corridor": len(cameras),
        "cameras_avoided": avoided,
        "cameras_on_route": len(on_route),
        "fallback": not camera_free,
        "fallback_reason": None if camera_free else (
            f"No camera-free path found; returning the route with the fewest cameras found "
            f"({len(on_route)})."
        ),
        "detection_radius_m": radius,
        "avoid_categories": avoid_cats,
        "enforcement_alerts": {
            "speed_on_route": sum(1 for c in all_on_best if c.get("camera_category") == "speed"),
            "red_light_on_route": sum(1 for c in all_on_best if c.get("camera_category") == "red_light"),
        },
        "search": {"iterations": result["iterations"], "stop_reason": result["stop_reason"]},
        "distance_miles": summary.get("length"),
        "duration_seconds": summary.get("time"),
        "route": result["route"],
        "camera_locations": [
            {
                "id": c.get("id"),
                "lat": c["lat"],
                "lon": c["lon"],
                "operator": c.get("operator"),
                "camera_category": c.get("camera_category") or "alpr",
                "enforcement_rule": c.get("enforcement_rule"),
                "fine_range": c.get("fine_range"),
                "status_label": c.get("status_label"),
            }
            for c in cameras
        ],
    }


@app.post("/route/compare", tags=["Routing"])
def route_compare(req: RouteRequest, db=Depends(get_db)):
    """
    Compare a camera-avoiding route vs. a standard fastest route side by side.
    Avoids cameras matching req.avoid_categories (default: ['alpr']), while surfacing
    all speed & red-light/RTOR cameras along the corridor for Dash Copilot warnings.
    """
    origin = (req.origin_lat, req.origin_lon)
    dest = (req.dest_lat, req.dest_lon)
    radius = _effective_radius(req.exclusion_radius_m)
    avoid_cats = _sanitize_categories(req.avoid_categories) or ["alpr"]

    cameras = _fetch_corridor_cameras(db, origin, dest, req.corridor_buffer_deg)
    near_avoid = lambda r: _cameras_near_route(db, r, radius, origin, dest, avoid_cats)

    try:
        standard_route = get_standard_route(origin, dest, req.costing)
        std_cams = near_avoid(standard_route)
        std_all_cams = _cameras_near_route(db, standard_route, radius, origin, dest, None)
        std_summary = standard_route.get("trip", {}).get("summary", {})
        standard_result = {
            "distance_miles": std_summary.get("length"),
            "duration_seconds": std_summary.get("time"),
            "cameras_on_route": len(std_cams),
            "speed_on_route": sum(1 for c in std_all_cams if c.get("camera_category") == "speed"),
            "red_light_on_route": sum(1 for c in std_all_cams if c.get("camera_category") == "red_light"),
            "route": standard_route,
        }
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Standard routing error: {e}")

    try:
        privacy = find_privacy_route(
            origin=origin,
            destination=dest,
            cameras_near_route=near_avoid,
            exclusion_radius_m=radius,
            costing=req.costing,
            use_highways=req.use_highways,
            seed_routes=[(standard_route, std_cams)],
        )
        prv_cams = privacy["cameras_on_route"]
        prv_all_cams = _cameras_near_route(db, privacy["route"], radius, origin, dest, None)
        prv_summary = privacy["route"].get("trip", {}).get("summary", {})
        avoiding_result = {
            "distance_miles": prv_summary.get("length"),
            "duration_seconds": prv_summary.get("time"),
            "cameras_avoided": max(0, len(std_cams) - len(prv_cams)),
            "cameras_unavoidable": len(prv_cams),
            "cameras_on_route": len(prv_cams),
            "speed_on_route": sum(1 for c in prv_all_cams if c.get("camera_category") == "speed"),
            "red_light_on_route": sum(1 for c in prv_all_cams if c.get("camera_category") == "red_light"),
            "search": {"iterations": privacy["iterations"], "stop_reason": privacy["stop_reason"]},
            "route": privacy["route"],
        }
    except Exception as e:
        log.warning(f"Privacy routing failed: {type(e).__name__}")
        avoiding_result = None

    # Compute overhead
    overhead = None
    if avoiding_result and standard_result:
        std_time = standard_result["duration_seconds"] or 0
        avoid_time = avoiding_result["duration_seconds"] or 0
        if std_time > 0:
            overhead = {
                "extra_seconds": round(avoid_time - std_time),
                "extra_miles": round(
                    (avoiding_result["distance_miles"] or 0)
                    - (standard_result["distance_miles"] or 0), 2
                ),
                "pct_slower": round((avoid_time - std_time) / std_time * 100, 1),
            }

    return {
        "cameras_in_corridor": len(std_cams),
        "cameras_in_area": len(cameras),
        "detection_radius_m": radius,
        "avoid_categories": avoid_cats,
        "privacy_route": avoiding_result,
        "standard_route": standard_result,
        "overhead": overhead,
        "camera_locations": [
            {
                "id": c.get("id"),
                "lat": c["lat"],
                "lon": c["lon"],
                "operator": c.get("operator"),
                "camera_category": c.get("camera_category") or "alpr",
                "enforcement_rule": c.get("enforcement_rule"),
                "fine_range": c.get("fine_range"),
                "status_label": c.get("status_label"),
            }
            for c in cameras
        ],
    }


@app.get("/valhalla/status", tags=["Admin"])
def check_valhalla():
    """Check if the Valhalla routing engine is up and tiles are loaded."""
    status = valhalla_status()
    if not status["ok"]:
        raise HTTPException(status_code=503, detail=status["detail"])
    return status


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _fetch_corridor_cameras(conn, origin, dest, buffer_deg: float) -> list[dict]:
    """Fetch cameras in bounding box around origin→dest corridor."""
    min_lat = min(origin[0], dest[0]) - buffer_deg
    max_lat = max(origin[0], dest[0]) + buffer_deg
    min_lon = min(origin[1], dest[1]) - buffer_deg
    max_lon = max(origin[1], dest[1]) + buffer_deg

    with conn.cursor() as cur:
        cur.execute(
            f"""
            SELECT {_CAMERA_SELECT_COLS}
            FROM cameras
            WHERE geom && ST_MakeEnvelope(%s, %s, %s, %s, 4326)
            ORDER BY confidence DESC
            """,
            (min_lon, min_lat, max_lon, max_lat),
        )
        return [dict(row) for row in cur.fetchall()]


def _decode_valhalla_polyline(encoded: str) -> list[tuple[float, float]]:
    """Decode a Valhalla 6-digit precision encoded polyline → [(lat, lon), ...]."""
    result, index, lat, lon = [], 0, 0, 0
    while index < len(encoded):
        for is_lon in (False, True):
            b, shift, delta = 0, 0, 0
            while True:
                b = ord(encoded[index]) - 63
                index += 1
                delta |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            delta = ~delta >> 1 if delta & 1 else delta >> 1
            if is_lon:
                lon += delta
            else:
                lat += delta
        result.append((lat / 1e6, lon / 1e6))
    return result


# Cap on the camera detection / exclusion radius. Flock-class ALPRs read plates
# within roughly 30–50 m; larger radii count cameras on parallel streets and
# block cross streets, and exhaust Valhalla's exclusion budget. The frontend
# requests 120 m, so this cap is what actually applies.
MAX_DETECTION_RADIUS_M = float(os.getenv("MAX_DETECTION_RADIUS_M", "40"))


def _effective_radius(requested_m: float) -> float:
    return min(requested_m, MAX_DETECTION_RADIUS_M)


def _bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute initial compass bearing (0..360 deg) from point 1 to point 2."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dlon = math.radians(lon2 - lon1)
    y = math.sin(dlon) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlon)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def _segment_bearing_near(coords: list[tuple[float, float]], cam_lat: float, cam_lon: float) -> float | None:
    """Estimate road travel bearing at the vertex nearest to a camera."""
    if len(coords) < 2:
        return None
    cos_lat = math.cos(math.radians(cam_lat))
    best_i = 0
    best_d2 = float("inf")
    for i, (la, lo) in enumerate(coords):
        d2 = (la - cam_lat) ** 2 + ((lo - cam_lon) * cos_lat) ** 2
        if d2 < best_d2:
            best_d2 = d2
            best_i = i
    i0 = max(0, best_i - 1)
    i1 = min(len(coords) - 1, best_i + 1)
    if i0 == i1:
        return None
    return _bearing_deg(coords[i0][0], coords[i0][1], coords[i1][0], coords[i1][1])


def _cameras_near_route(
    conn,
    route: dict,
    radius_m: float,
    origin: tuple[float, float],
    dest: tuple[float, float],
    categories: list[str] | None = None,
) -> list[dict]:
    """
    Return active cameras within radius_m of the route geometry (excluding community-confirmed
    dismantled poles and off-street perpendicular cross-street mounts whose lens direction is known),
    with distance to the nearer trip endpoint.
    """
    all_coords: list[tuple[float, float]] = []
    for leg in route.get("trip", {}).get("legs", []):
        shape = leg.get("shape", "")
        if shape:
            all_coords.extend(_decode_valhalla_polyline(shape))

    if len(all_coords) < 2:
        return []

    # Only thin very long routes; thinning cuts corners and skews counts
    step = max(1, len(all_coords) // 4000)
    coords = all_coords[::step]
    if coords[-1] != all_coords[-1]:
        coords.append(all_coords[-1])

    wkt = "LINESTRING(" + ", ".join(f"{lon} {lat}" for lat, lon in coords) + ")"
    cat_sql = "AND COALESCE(camera_category, 'alpr') = ANY(%s)" if categories else ""
    cat_params = [categories] if categories else []

    with conn.cursor() as cur:
        cur.execute(
            f"""
            SELECT id,
                   ST_Y(geom::geometry) AS lat,
                   ST_X(geom::geometry) AS lon,
                   COALESCE(camera_category, 'alpr') AS camera_category,
                   operator,
                   direction,
                   confidence,
                   ST_Distance(geom, ST_GeomFromText(%s, 4326)::geography) AS route_dist_m,
                   LEAST(
                       ST_Distance(geom, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography),
                       ST_Distance(geom, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography)
                   ) AS endpoint_dist_m
            FROM cameras
            WHERE ST_DWithin(geom, ST_GeomFromText(%s, 4326)::geography, %s)
              AND COALESCE(confidence, 1.0) >= 0.35
              {cat_sql}
            """,
            (wkt, origin[1], origin[0], dest[1], dest[0], wkt, radius_m, *cat_params),
        )
        raw_rows = [dict(r) for r in cur.fetchall()]

    filtered: list[dict] = []
    for r in raw_rows:
        cam_dir = r.get("direction")
        r_dist = float(r.get("route_dist_m") or 0)
        if cam_dir is not None and r_dist > 18.0:
            seg_brg = _segment_bearing_near(coords, float(r["lat"]), float(r["lon"]))
            if seg_brg is not None:
                # Side-street camera aimed nearly perpendicular (>=75 deg off travel lane) >18m away
                axis_alignment = abs(math.cos(math.radians(float(cam_dir) - seg_brg)))
                if axis_alignment < 0.25:
                    continue
        filtered.append(r)
    return filtered

