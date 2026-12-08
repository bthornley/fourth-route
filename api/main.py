"""
ALPR Navigation API — Phase 1
Endpoints: camera listing, bounding box query, user reports, sync status
"""

import os
import re
import math
import time
import logging
from contextlib import asynccontextmanager
from typing import Generator

import hmac
import requests
import psycopg2
import psycopg2.extras
from fastapi import FastAPI, HTTPException, Depends, Query, Header, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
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

@asynccontextmanager
async def lifespan(app: FastAPI):
    log.info("API starting — checking DB connection...")
    try:
        conn = psycopg2.connect(DATABASE_URL)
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

DIRECTION_DEGREES = {"NB": 0, "EB": 90, "SB": 180, "WB": 270}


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
                   program_url, status_label, city AS cam_city, state AS cam_state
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
    result = dict(row)
    result["camera_category"] = "alpr"
    result["state"] = state_abbr
    result["actions"] = actions
    result["contract"] = contract
    result["incidents"] = incidents
    result["federal_awards"] = federal_awards
    result["foia_requests"] = foia_requests
    result["court_cases"] = court_cases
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
    result = dict(row)
    result["actions"] = actions
    result["contract"] = contract
    result["incidents"] = incidents
    result["federal_awards"] = federal_awards
    result["foia_requests"] = foia_requests
    result["court_cases"] = court_cases
    return result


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
        },
        "actions": actions,
        "contracts": contracts,
        "incidents": incidents,
        "federal_awards": federal_awards,
        "foia_requests": foia_requests,
        "court_cases": court_cases,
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


def _notify_new_camera_report(
    report_id: int,
    lat: float,
    lon: float,
    operator: str,
    notes: str,
    placement_type: str | None = None,
    facing_direction: str | None = None,
):
    """Best-effort notification via Webhook, Resend, or SMTP if configured."""
    log.info(
        f"🚨 NEW CAMERA REPORTED [ID #{report_id}]: ({lat}, {lon}) operator={operator} placement={placement_type} dir={facing_direction}"
    )

    extra = []
    if placement_type:
        extra.append(f"Placement: {placement_type}")
    if facing_direction:
        extra.append(f"Facing: {facing_direction}")
    extra_line = " · ".join(extra)

    # 1. Discord/Slack/Generic Webhook
    webhook_url = os.getenv("ALERT_WEBHOOK_URL")
    if webhook_url:
        try:
            payload = {
                "text": (
                    f"🚨 *New ALPR Camera Reported* (ID #{report_id})\n"
                    f"• Location: {lat:.5f}, {lon:.5f}\n"
                    f"• Operator: {operator or 'Unknown'}\n"
                    + (f"• {extra_line}\n" if extra_line else "")
                    + f"• Notes: {notes or 'None'}\n• Inspect: https://fourthroute.org?lat={lat}&lon={lon}"
                )
            }
            requests.post(webhook_url, json=payload, timeout=5)
        except Exception as e:
            log.warning(f"Failed to post alert webhook: {e}")

    # 2. Resend API if configured
    resend_key = os.getenv("RESEND_API_KEY")
    alert_email = os.getenv("ALERT_EMAIL", "bthornley@gmail.com")
    if resend_key:
        try:
            requests.post(
                "https://api.resend.com/emails",
                headers={"Authorization": f"Bearer {resend_key}", "Content-Type": "application/json"},
                json={
                    "from": "Fourth Route Alerts <alerts@fourthroute.org>",
                    "to": [alert_email],
                    "subject": f"🚨 New Camera Reported: ({lat:.4f}, {lon:.4f})",
                    "text": (
                        f"A user reported a new surveillance camera:\n\n"
                        f"ID: #{report_id}\n"
                        f"Coordinates: {lat}, {lon}\n"
                        f"Operator: {operator or 'Not specified'}\n"
                        + (f"{extra_line}\n" if extra_line else "")
                        + f"Notes: {notes or 'None'}\n\n"
                        f"Map link: https://fourthroute.org?lat={lat}&lon={lon}"
                    )
                },
                timeout=5
            )
        except Exception as e:
            log.warning(f"Failed to send email via Resend: {e}")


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


def _cameras_near_route(
    conn,
    route: dict,
    radius_m: float,
    origin: tuple[float, float],
    dest: tuple[float, float],
    categories: list[str] | None = None,
) -> list[dict]:
    """
    Return every camera within radius_m of the route geometry (optionally filtered by category),
    with its distance to the nearer trip endpoint (used to avoid excluding cameras at endpoints).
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
                   LEAST(
                       ST_Distance(geom, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography),
                       ST_Distance(geom, ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography)
                   ) AS endpoint_dist_m
            FROM cameras
            WHERE ST_DWithin(geom, ST_GeomFromText(%s, 4326)::geography, %s)
              {cat_sql}
            """,
            (origin[1], origin[0], dest[1], dest[0], wkt, radius_m, *cat_params),
        )
        return [dict(r) for r in cur.fetchall()]

