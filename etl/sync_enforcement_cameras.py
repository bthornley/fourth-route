#!/usr/bin/env python3
"""
ETL: Sync Automated Speed & Red-Light / Right-Turn-on-Red Cameras + Enforcement Hotspots.

Sources (all public / open-data):
  1. Long Beach PW AB 645 Speed Safety System (18 corridors live Dec 7, 2026)
  2. San Francisco SFMTA AB 645 FeatureServer (33 locations)
  3. Los Angeles LADOT AB 645 FeatureServer (125 locations)
  4. Oakland OakDOT AB 645 FeatureServer (18 locations)
  5. Chicago Data Portal Socrata APIs: Speed (4i42-qv3h) + Red-Light/RTOR (thvf-6diy)
  6. Washington, D.C. DDOT ArcGIS MapServer/13 (48 automated traffic sensors)
  7. Baltimore DOT Fixed Speed Cameras + Maryland Safe Zones + Portland Speed Cameras
  8. Nationwide OpenStreetMap Overpass (`highway=speed_camera` & `type=enforcement`)
  9. Enforcement violation hotspots from Chicago Socrata & Maryland Safe Zones

Usage:
    python etl/sync_enforcement_cameras.py [--skip-osm]
"""

from __future__ import annotations

import os
import sys
import time
import argparse
import logging
from datetime import datetime, timezone

import requests
import psycopg2
from psycopg2.extras import execute_values

try:
    from dotenv import load_dotenv
    load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))
    load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env.local"))
except ImportError:
    pass

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
log = logging.getLogger(__name__)

DATABASE_URL = os.getenv(
    "DATABASE_URL", "postgresql://alpr:alprpass@localhost:5432/alpr_nav"
)
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql://", 1)

HEADERS = {"User-Agent": "fourth-route-etl/1.0 (https://fourthroute.org)"}
OVERPASS_URLS = [
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
]

DIR_MAP = {
    "NB": 0, "N": 0, "NORTHBOUND": 0,
    "EB": 90, "E": 90, "EASTBOUND": 90,
    "SB": 180, "S": 180, "SOUTHBOUND": 180,
    "WB": 270, "W": 270, "WESTBOUND": 270,
}

# Official Table 3 & Table 4 corridors from Long Beach Public Works AB 645 Impact Report
LONG_BEACH_CORRIDORS = [
    ("lb-01", "Artesia Blvd & Harbor Ave", "Artesia Boulevard (Harbor – Butler)", 30, "CD 8,9 · School Zone · 30 street-racing events"),
    ("lb-02", "E 2nd St & Bay Shore Ave", "Second Street (Bay Shore – Appian)", 25, "CD 3 · School Zone · Pedestrian HIN"),
    ("lb-03", "Pacific Ave & Willow St", "Pacific Avenue (Willow – PCH)", 30, "CD 6,7 · School Zone · High Injury Network"),
    ("lb-04", "E 7th St & Cherry Ave", "7th Street (Cherry – Termino)", 30, "CD 2,3 · School Zone · High Injury Network"),
    ("lb-05", "Atlantic Ave & Artesia Blvd", "Atlantic Avenue (LA River – Artesia)", 35, "CD 9 · School Zone · 16 racing events"),
    ("lb-06", "Long Beach Blvd & Victoria St", "Long Beach Boulevard (Victoria – Market)", 30, "CD 8 · School Zone · 19 racing events"),
    ("lb-07", "W Ocean Blvd & Pacific Ave", "Ocean Boulevard (Pacific – Atlantic)", 30, "CD 1 · 11 racing events · Motorized HIN"),
    ("lb-08", "W Willow St & Pacific Ave", "Willow Street (Pacific – Atlantic)", 30, "CD 6,7 · School Zone · Truck Route"),
    ("lb-09", "E Anaheim St & Redondo Ave", "Anaheim Street (Redondo – Termino)", 30, "CD 3 · School Zone · High Injury Network"),
    ("lb-10", "Shoreline Dr & Pine Ave", "Shoreline Drive (Pine Ave – Ocean Blvd)", 35, "CD 1 · Geographic Diversity · 7 racing events"),
    ("lb-11", "E Ocean Blvd & Alamitos Ave", "Ocean Blvd (Alamitos Ave – Orange Ave)", 30, "CD 2 · Geographic Diversity · 4 racing events"),
    ("lb-12", "E 7th St & Park Ave", "7th Street (Park Ave – Santiago Ave)", 40, "CD 3 · School Zone · 40 mph corridor"),
    ("lb-13", "Bellflower Blvd & Stearns St", "Bellflower Boulevard (Stearns St – Willow St)", 40, "CD 4 · Geographic Diversity · 5 racing events"),
    ("lb-14", "Cherry Ave & Wardlow Rd", "Cherry Avenue (Wardlow Rd – Bixby Rd)", 40, "CD 5 · Geographic Diversity · 40 mph corridor"),
    ("lb-15", "E Anaheim St & Atlantic Ave", "Anaheim Street (Atlantic Ave – Walnut Ave)", 30, "CD 6 · School Zone · 10 severe injuries"),
    ("lb-16", "Santa Fe Ave & W Pacific Coast Hwy", "Santa Fe Avenue (PCH – 21st St)", 35, "CD 7 · School Zone · 2 racing events"),
    ("lb-17", "Long Beach Blvd & San Antonio Dr", "Long Beach Boulevard (San Antonio Dr – 45th St)", 35, "CD 8 · Geographic Diversity · Truck Route"),
    ("lb-18", "Long Beach Blvd & 70th St", "Long Beach Boulevard (Artesia Blvd – 70th St)", 35, "CD 9 · School Zone · 41 racing events"),
]

# Regional & per-state slices sized to avoid Overpass gateway timeouts
US_BBOXES = [
    ("washington", "45.5,-124.8,49.0,-116.9"),
    ("oregon", "42.0,-124.6,46.3,-116.4"),
    ("idaho_south", "42.0,-117.2,45.5,-111.0"),
    ("idaho_north", "45.5,-117.1,49.0,-114.0"),
    ("montana", "44.3,-116.1,49.0,-104.0"),
    ("wyoming", "41.0,-111.1,45.0,-104.0"),
    ("ca_nv_az", "31.3,-124.6,42.0,-109.0"),
    ("mountain_co_ut_nm", "31.3,-114.1,42.0,-102.0"),
    ("plains_tx_ok", "25.8,-106.7,49.0,-93.5"),
    ("midwest_west", "36.0,-93.5,49.4,-86.5"),
    ("midwest_east", "36.0,-86.5,49.4,-80.5"),
    ("southeast", "24.4,-93.5,36.5,-75.0"),
    ("mid_atlantic", "36.5,-80.6,42.2,-73.8"),
    ("ny_nj_pa", "39.7,-80.6,45.1,-73.5"),
    ("ma_ct_ri", "40.9,-73.8,42.9,-69.9"),
    ("vt_nh_me", "42.7,-73.5,47.5,-66.8"),
]


def geocode_nominatim(query: str) -> tuple[float, float] | None:
    try:
        r = requests.get(
            "https://nominatim.openstreetmap.org/search",
            params={"q": query, "format": "json", "limit": 1, "countrycodes": "us"},
            headers=HEADERS,
            timeout=12,
        )
        if r.ok and r.json():
            d = r.json()[0]
            return float(d["lat"]), float(d["lon"])
    except Exception as e:
        log.warning(f"Nominatim geocode failed for {query}: {e}")
    # Photon fallback (clean OSM-based geocoder)
    try:
        rp = requests.get(
            "https://photon.komoot.io/api/",
            params={"q": query, "limit": 1, "lat": 33.79, "lon": -118.17},
            headers=HEADERS,
            timeout=12,
        )
        if rp.ok:
            feats = rp.json().get("features") or []
            if feats:
                coords = feats[0]["geometry"]["coordinates"]
                return float(coords[1]), float(coords[0])
    except Exception as e:
        log.warning(f"Photon fallback failed for {query}: {e}")
    return None


def make_record(
    *,
    external_key: str,
    lat: float,
    lon: float,
    source: str,
    camera_category: str,
    operator: str,
    direction: int | None = None,
    confidence: float = 0.95,
    notes: str | None = None,
    enforcement_rule: str | None = None,
    fine_range: str | None = None,
    retention_summary: str | None = None,
    program_url: str | None = None,
    status_label: str | None = None,
    city: str | None = None,
    state: str | None = None,
) -> dict:
    return {
        "external_key": external_key,
        "lat": float(lat),
        "lon": float(lon),
        "source": source,
        "camera_category": camera_category,
        "operator": operator[:180] if operator else None,
        "direction": direction,
        "confidence": float(confidence),
        "notes": notes[:500] if notes else None,
        "enforcement_rule": enforcement_rule,
        "fine_range": fine_range,
        "retention_summary": retention_summary,
        "program_url": program_url,
        "status_label": status_label,
        "city": city,
        "state": state,
    }


def fetch_long_beach() -> list[dict]:
    log.info("Syncing Long Beach PW AB 645 (18 corridors, live Dec 7, 2026)...")
    records = []
    ab645_ret = "Rear plate only · non-violations deleted within 5 business days (AB 645)"
    ab645_fine = "$50 (11–15 over) · $100 (16–25) · $200 (26+) · $500 (100+); 0 DMV points"
    lb_url = "https://longbeach.gov/pw/projects/automated-speed-enforcement-system/"

    for key, cross_q, segment_label, speed_lim, meta in LONG_BEACH_CORRIDORS:
        coords = geocode_nominatim(f"{cross_q}, Long Beach, CA")
        if not coords:
            time.sleep(1.25)
            main_st = cross_q.split("&")[0].strip()
            coords = geocode_nominatim(f"{main_st}, Long Beach, CA")
        if coords:
            # Verify point lies in greater Long Beach bounds (lat 33.72..33.90, lon -118.26..-118.06)
            if 33.72 <= coords[0] <= 33.90 and -118.26 <= coords[1] <= -118.06:
                records.append(make_record(
                    external_key=f"ca-lb-{key}",
                    lat=coords[0],
                    lon=coords[1],
                    source="city_open_data",
                    camera_category="speed",
                    operator="Long Beach Public Works (Verra Mobility · AB 645)",
                    confidence=0.95,
                    notes=f"{segment_label} · Posted {speed_lim} mph · {meta}",
                    enforcement_rule=f"Triggered at 11+ mph over {speed_lim} mph posted limit",
                    fine_range=ab645_fine,
                    retention_summary=ab645_ret,
                    program_url=lb_url,
                    status_label="Live Citations (Dec 7, 2026)",
                    city="Long Beach",
                    state="CA",
                ))
        time.sleep(1.25)  # Respect Nominatim 1 req/s rate limit
    log.info(f"  Long Beach resolved {len(records)} / 18 corridors")
    return records


def fetch_sfmta() -> list[dict]:
    url = "https://services.arcgis.com/Zs2aNLFN00jrS4gG/arcgis/rest/services/Proposed_Automated_Speed_Enforcement_Locations_WFL1/FeatureServer/0/query?where=1%3D1&outFields=*&f=geojson"
    r = requests.get(url, headers=HEADERS, timeout=20)
    r.raise_for_status()
    feats = r.json().get("features", [])
    records = []
    for f in feats:
        coords = (f.get("geometry") or {}).get("coordinates") or []
        if len(coords) < 2:
            continue
        p = f.get("properties") or {}
        st = p.get("Street") or "Unknown Corridor"
        b_s = p.get("BlockStart") or ""
        b_e = p.get("BlockEnd") or ""
        lim = p.get("POSTED_SPEED_LIMIT")
        p85 = p.get("F85TH_PERCENTILE_SPEED")
        oid = p.get("OBJECTID") or p.get("Id")
        seg = f"{st} ({b_s}–{b_e})" if (b_s or b_e) else st
        extra = []
        if lim:
            extra.append(f"Posted {lim} mph")
        if p85:
            extra.append(f"85th pct {p85} mph")
        if p.get("In_an_Equity_Priority_Community") == "Yes":
            extra.append("Equity Priority Area")
        records.append(make_record(
            external_key=f"ca-sf-ase-{oid}",
            lat=coords[1],
            lon=coords[0],
            source="city_open_data",
            camera_category="speed",
            operator="SFMTA (Verra Mobility · AB 645)",
            confidence=0.98,
            notes=f"{seg} · {' · '.join(extra)}" if extra else seg,
            enforcement_rule=f"Triggered at 11+ mph over {lim or 'posted'} mph limit",
            fine_range="$50–$500 civil penalty · 0 DMV points",
            retention_summary="Rear plate only · non-violations deleted within 5 business days (AB 645)",
            program_url="https://www.sfmta.com/reports/speed-safety-camera-calibrations",
            status_label="Active AB 645 Corridor",
            city="San Francisco",
            state="CA",
        ))
    log.info(f"  SFMTA: {len(records)} locations")
    return records


def fetch_ladot() -> list[dict]:
    url = "https://services.arcgis.com/G3nmNsarwQblLhip/arcgis/rest/services/CameraSystem_120126/FeatureServer/0/query?where=1%3D1&outFields=*&f=geojson"
    r = requests.get(url, headers=HEADERS, timeout=20)
    r.raise_for_status()
    feats = r.json().get("features", [])
    records = []
    for f in feats:
        coords = (f.get("geometry") or {}).get("coordinates") or []
        if len(coords) < 2:
            continue
        p = f.get("properties") or {}
        st = p.get("Street_Seg") or "LA Corridor"
        frm = p.get("From_") or ""
        to = p.get("To_") or ""
        lim = p.get("Speed_Limi")
        sys_status = p.get("System") or "Planned / Deploying"
        cam_id = p.get("ID") or p.get("FID")
        seg = f"{st} ({frm}–{to})" if (frm or to) else st
        records.append(make_record(
            external_key=f"ca-la-ase-{cam_id}",
            lat=coords[1],
            lon=coords[0],
            source="city_open_data",
            camera_category="speed",
            operator="LADOT (Verra Mobility · AB 645)",
            confidence=0.98,
            notes=f"{seg} · {p.get('Address_1') or ''} · Posted {lim or '?'} mph",
            enforcement_rule=f"11+ mph over {lim or 'posted'} mph limit (AB 645)",
            fine_range="$50–$500 civil penalty · 0 DMV points",
            retention_summary="Rear plate only · non-violations purged within 5 business days (AB 645)",
            program_url="https://ladot.lacity.gov/speed-safety-system",
            status_label=str(sys_status),
            city="Los Angeles",
            state="CA",
        ))
    log.info(f"  LADOT: {len(records)} locations")
    return records


def fetch_oakdot() -> list[dict]:
    url = "https://services.arcgis.com/9tC74aDHuml0x5Yz/arcgis/rest/services/Proposed_ASE_Locations_wSpeednPopData/FeatureServer/0/query?where=1%3D1&outFields=*&f=geojson"
    r = requests.get(url, headers=HEADERS, timeout=20)
    r.raise_for_status()
    feats = r.json().get("features", [])
    records = []
    for f in feats:
        coords = (f.get("geometry") or {}).get("coordinates") or []
        if len(coords) < 2:
            continue
        p = f.get("properties") or {}
        st = p.get("Location__Main_Street_") or p.get("Street_Name") or "Oakland Corridor"
        cross = p.get("Location__Cross_Streets_") or ""
        lim = p.get("Speed_Limit__based_on_Oakland_M") or ""
        loc_num = p.get("Location_Number") or p.get("OBJECTID")
        records.append(make_record(
            external_key=f"ca-oak-ase-{loc_num}",
            lat=coords[1],
            lon=coords[0],
            source="city_open_data",
            camera_category="speed",
            operator="OakDOT (Verra Mobility · AB 645)",
            confidence=0.98,
            notes=f"{st} {cross} · {lim} · {p.get('Additional_Reasoning_for_ASE') or ''}".strip(" ·"),
            enforcement_rule=f"11+ mph over {lim or 'posted'} limit (AB 645)",
            fine_range="$50–$500 civil penalty · 0 DMV points",
            retention_summary="Rear plate only · 5-business-day non-violation purge (AB 645)",
            program_url="https://www.oaklandca.gov/Public-Safety-Streets/Traffic-Safety/Speed-Safety-Cameras-Pilot-Program",
            status_label="Approved AB 645 Site",
            city="Oakland",
            state="CA",
        ))
    log.info(f"  OakDOT: {len(records)} locations")
    return records


def fetch_chicago() -> tuple[list[dict], list[dict]]:
    records: list[dict] = []
    hotspots: list[dict] = []

    # Speed cameras (with retry)
    for attempt in range(1, 4):
        try:
            r = requests.get(
                "https://data.cityofchicago.org/resource/4i42-qv3h.json?$limit=500",
                headers=HEADERS,
                timeout=30,
            )
            if r.ok:
                rows = r.json()
                for row in rows:
                    lat, lon = row.get("latitude"), row.get("longitude")
                    if not lat or not lon:
                        continue
                    cid = row.get("location_id") or row.get("id") or f"{lat},{lon}"
                    addr = row.get("address") or "Chicago Speed Zone"
                    d_str = row.get("first_approach") or ""
                    records.append(make_record(
                        external_key=f"il-chi-spd-{cid}",
                        lat=float(lat),
                        lon=float(lon),
                        source="city_open_data",
                        camera_category="speed",
                        operator="Chicago DOT (Verra Mobility)",
                        direction=DIR_MAP.get(d_str.upper()),
                        confidence=0.98,
                        notes=f"{addr} · Approaches: {d_str} {row.get('second_approach') or ''}".strip(),
                        enforcement_rule="6+ mph over limit in Children's Safety Zones ($35 at 6–10 over, $100 at 11+)",
                        fine_range="$35–$100 civil fine",
                        retention_summary="Municipal automated speed enforcement (Chicago Data Portal)",
                        program_url="https://data.cityofchicago.org/d/4i42-qv3h",
                        status_label="Active Speed Camera",
                        city="Chicago",
                        state="IL",
                    ))
                break
        except Exception as e:
            log.warning(f"Chicago speed feed attempt {attempt} failed: {e}")
            time.sleep(2 * attempt)

    # Red-light / RTOR cameras (with retry)
    for attempt in range(1, 4):
        try:
            r = requests.get(
                "https://data.cityofchicago.org/resource/thvf-6diy.json?$limit=500",
                headers=HEADERS,
                timeout=30,
            )
            if r.ok:
                rows = r.json()
                for idx, row in enumerate(rows):
                    lat, lon = row.get("latitude"), row.get("longitude")
                    if not lat or not lon:
                        continue
                    inter = row.get("intersection") or f"Chicago Intersection #{idx}"
                    d_str = row.get("first_approach") or ""
                    approaches = ", ".join(x for x in [row.get("first_approach"), row.get("second_approach"), row.get("third_approach")] if x)
                    records.append(make_record(
                        external_key=f"il-chi-rlc-{inter.lower().replace(' ', '-')}-{idx}",
                        lat=float(lat),
                        lon=float(lon),
                        source="city_open_data",
                        camera_category="red_light",
                        operator="Chicago DOT (Verra Mobility)",
                        direction=DIR_MAP.get(d_str.upper()),
                        confidence=0.98,
                        notes=f"{inter} · Approaches: {approaches}" if approaches else inter,
                        enforcement_rule="Red-light entry OR rolling right turn on red without complete 0 mph stop",
                        fine_range="$100 civil violation",
                        retention_summary="Intersection photo/video triggers on red entry or rolling RTOR",
                        program_url="https://data.cityofchicago.org/d/thvf-6diy",
                        status_label="Active Red-Light / RTOR Camera",
                        city="Chicago",
                        state="IL",
                    ))
                break
        except Exception as e:
            log.warning(f"Chicago red-light feed attempt {attempt} failed: {e}")
            time.sleep(2 * attempt)

    hotspots.extend(fetch_chicago_hotspots())
    log.info(f"  Chicago: {len(records)} cameras, {len(hotspots)} hotspots")
    return records, hotspots


def fetch_chicago_hotspots() -> list[dict]:
    """Fetch peak single-day Chicago Speed (hhkd-xvj4) & Red-Light/RTOR (spqx-js37) hotspots."""
    hotspots: list[dict] = []

    # Top single-day Chicago Speed Camera hotspots (hhkd-xvj4, 2026+)
    try:
        r = requests.get(
            "https://data.cityofchicago.org/resource/hhkd-xvj4.json?$where=violation_date%20>=%20%272026-01-01T00:00:00%27&$order=violations%20DESC&$limit=200",
            headers=HEADERS,
            timeout=30,
        )
        if r.ok:
            seen_spd = {}
            for row in r.json():
                addr = (row.get("address") or "").strip()
                if not addr:
                    continue
                v = int(float(row.get("violations") or 0))
                if addr not in seen_spd or v > seen_spd[addr]["v"]:
                    seen_spd[addr] = {
                        "v": v,
                        "lat": float(row["latitude"]) if row.get("latitude") else None,
                        "lon": float(row["longitude"]) if row.get("longitude") else None,
                        "dt": (row.get("violation_date") or "")[:10],
                    }
            for addr, info in sorted(seen_spd.items(), key=lambda x: x[1]["v"], reverse=True)[:5]:
                slug = "".join(c if c.isalnum() else "-" for c in addr.lower()).strip("-")
                hotspots.append({
                    "hotspot_key": f"chi-spd-peak-{slug}",
                    "city": "Chicago",
                    "state": "IL",
                    "camera_type": "speed",
                    "intersection": addr,
                    "lat": info["lat"],
                    "lon": info["lon"],
                    "citations_count": info["v"],
                    "period_label": f"Peak single-day volume ({info['dt']})" if info["dt"] else "Peak recorded day",
                    "rtor_share_note": "Children's Safety Zone automated speed enforcement (6+ mph over limit)",
                    "source_label": "Chicago Data Portal (Speed Camera Violations)",
                    "source_url": "https://data.cityofchicago.org/d/hhkd-xvj4",
                })
    except Exception as e:
        log.warning(f"Chicago speed hotspots query skipped: {e}")

    # Top recent Chicago Red-Light / RTOR hotspots (spqx-js37 via indexed violation_date DESC)
    try:
        r = requests.get(
            "https://data.cityofchicago.org/resource/spqx-js37.json?$order=violation_date%20DESC&$limit=250",
            headers=HEADERS,
            timeout=30,
        )
        if r.ok:
            seen = {}
            for row in r.json():
                inter = row.get("intersection")
                if not inter:
                    continue
                v = int(float(row.get("violations") or 0))
                if inter not in seen or v > seen[inter]["v"]:
                    seen[inter] = {
                        "v": v,
                        "lat": float(row["latitude"]) if row.get("latitude") else None,
                        "lon": float(row["longitude"]) if row.get("longitude") else None,
                        "dt": (row.get("violation_date") or "")[:10],
                    }
            for inter, info in sorted(seen.items(), key=lambda x: x[1]["v"], reverse=True)[:5]:
                hotspots.append({
                    "hotspot_key": f"chi-rlc-peak-{inter.lower().replace(' ', '-')}",
                    "city": "Chicago",
                    "state": "IL",
                    "camera_type": "red_light",
                    "intersection": inter,
                    "lat": info["lat"],
                    "lon": info["lon"],
                    "citations_count": info["v"],
                    "period_label": f"Peak recent single-day volume ({info['dt']})" if info["dt"] else "Peak recorded day",
                    "rtor_share_note": "Includes rolling right-turn-on-red infractions captured without full stop",
                    "source_label": "Chicago Data Portal (Red Light Violations)",
                    "source_url": "https://data.cityofchicago.org/d/spqx-js37",
                })
        else:
            log.warning(f"Chicago red-light hotspots HTTP {r.status_code}")
    except Exception as e:
        log.warning(f"Chicago red-light hotspots query skipped: {e}")

    log.info(f"  Chicago hotspots collected: {len(hotspots)}")
    return hotspots


# Update inside fetch_chicago caller below -> replace inline block



def fetch_dc_baltimore_md_portland() -> tuple[list[dict], list[dict]]:
    records: list[dict] = []
    hotspots: list[dict] = []

    # Washington DC DDOT
    try:
        r = requests.get(
            "https://maps2.dcgis.dc.gov/dcgis/rest/services/DCGIS_DATA/Transportation_Sensors_WebMercator/MapServer/13/query?where=1%3D1&outFields=*&f=geojson",
            headers=HEADERS,
            timeout=15,
        )
        if r.ok:
            for f in r.json().get("features", []):
                coords = (f.get("geometry") or {}).get("coordinates") or []
                if len(coords) < 2:
                    continue
                p = f.get("properties") or {}
                gid = p.get("GIS_ID") or p.get("OBJECTID")
                road = (p.get("ROADNAME") or "DC Corridor").replace("-", " ")
                rdir = (p.get("ROADDIR") or "").upper()
                is_rlc = "red" in str(gid).lower()
                records.append(make_record(
                    external_key=f"dc-ddot-{gid}",
                    lat=coords[1],
                    lon=coords[0],
                    source="city_open_data",
                    camera_category="red_light" if is_rlc else "speed",
                    operator="DC DDOT (Automated Traffic Enforcement)",
                    direction=DIR_MAP.get(rdir),
                    confidence=0.97,
                    notes=f"{road} ({rdir or 'Bi-dir'}) · {gid}",
                    enforcement_rule="Speeding / Red-Light / Stop-Sign ATE Zone",
                    fine_range="$100–$500 DC civil ATE fine",
                    retention_summary="Published via Open Data DC Transportation Sensors",
                    program_url="https://opendata.dc.gov/",
                    status_label="Active DC ATE Sensor",
                    city="Washington",
                    state="DC",
                ))
    except Exception as e:
        log.warning(f"DC DDOT failed: {e}")

    # Baltimore DOT Fixed Speed Cameras
    try:
        r = requests.get(
            "https://services3.arcgis.com/ZTvQ9NuONePFYofE/arcgis/rest/services/ATVES_Speed_Cameras_Fixed/FeatureServer/3/query?where=1%3D1&outFields=*&f=geojson",
            headers=HEADERS,
            timeout=15,
        )
        if r.ok:
            for f in r.json().get("features", []):
                coords = (f.get("geometry") or {}).get("coordinates") or []
                if len(coords) < 2:
                    continue
                p = f.get("properties") or {}
                cid = p.get("CamID") or p.get("OBJECTID")
                records.append(make_record(
                    external_key=f"md-balt-{cid}",
                    lat=coords[1],
                    lon=coords[0],
                    source="city_open_data",
                    camera_category="speed",
                    operator="Baltimore DOT (ATVES)",
                    confidence=0.97,
                    notes=f"{p.get('Location') or 'Baltimore School Zone'} · {p.get('SchlLocation') or ''}".strip(" ·"),
                    enforcement_rule="12+ mph over posted school zone limit",
                    fine_range="$40 civil citation (no points)",
                    retention_summary="Baltimore City ATVES Fixed Camera Inventory",
                    program_url="https://transportation.baltimorecity.gov/",
                    status_label=str(p.get("Status") or "Active"),
                    city="Baltimore",
                    state="MD",
                ))
    except Exception as e:
        log.warning(f"Baltimore DOT failed: {e}")

    # Maryland Safe Zones
    try:
        r = requests.get(
            "https://services.arcgis.com/njFNhDsUCentVYJW/arcgis/rest/services/Maryland_Safe_Zones_Automated_Speed_Camera/FeatureServer/0/query?where=1%3D1&outFields=*&f=geojson",
            headers=HEADERS,
            timeout=15,
        )
        if r.ok:
            md_ranked = []
            for f in r.json().get("features", []):
                coords = (f.get("geometry") or {}).get("coordinates") or []
                if len(coords) < 2:
                    continue
                p = f.get("properties") or {}
                loc_id = p.get("LOCATION") or p.get("OBJECTID")
                desc = p.get("LOCATION_DESCRIPTION") or "MD Highway Work Zone"
                cits = int(p.get("TOTAL_CITATIONS") or 0)
                lim = p.get("SPEED_LIMIT")
                records.append(make_record(
                    external_key=f"md-safezones-{loc_id}",
                    lat=coords[1],
                    lon=coords[0],
                    source="city_open_data",
                    camera_category="speed",
                    operator="Maryland Safe Zones (MDOT SHA)",
                    confidence=0.96,
                    notes=f"{desc} ({p.get('COUNTY') or 'MD'}) · {cits:,} cumulative citations",
                    enforcement_rule=f"12+ mph over {lim or 'work zone'} mph limit",
                    fine_range="$40+ civil work-zone citation (tiered MD law)",
                    retention_summary="Published cumulative totals via Maryland Open Data",
                    program_url=p.get("CITATION_URL") or "https://www.safezones.maryland.gov/",
                    status_label=str(p.get("STATUS") or "Active"),
                    city=p.get("COUNTY"),
                    state="MD",
                ))
                if cits > 0:
                    md_ranked.append((cits, loc_id, desc, coords[1], coords[0], p.get("CITATION_URL")))
            for cits, loc_id, desc, lat, lon, curl in sorted(md_ranked, reverse=True)[:5]:
                hotspots.append({
                    "hotspot_key": f"md-sz-{loc_id}",
                    "city": "Maryland Safe Zones",
                    "state": "MD",
                    "camera_type": "speed",
                    "intersection": desc,
                    "lat": lat,
                    "lon": lon,
                    "citations_count": cits,
                    "period_label": "Cumulative reported citations",
                    "rtor_share_note": None,
                    "source_label": "Maryland Safe Zones ArcGIS",
                    "source_url": curl or "https://www.safezones.maryland.gov/",
                })
    except Exception as e:
        log.warning(f"Maryland Safe Zones failed: {e}")

    # Portland OR
    try:
        r = requests.get(
            "https://services2.arcgis.com/6Miy5NqQWjMYTGFY/arcgis/rest/services/Speed_Cameras/FeatureServer/0/query?where=1%3D1&outFields=*&f=geojson",
            headers=HEADERS,
            timeout=15,
        )
        if r.ok:
            for f in r.json().get("features", []):
                coords = (f.get("geometry") or {}).get("coordinates") or []
                if len(coords) < 2:
                    continue
                p = f.get("properties") or {}
                oid = p.get("OBJECTID")
                d_str = (p.get("Direction") or "").upper()
                records.append(make_record(
                    external_key=f"or-pdx-spd-{oid}",
                    lat=coords[1],
                    lon=coords[0],
                    source="city_open_data",
                    camera_category="speed",
                    operator="Portland PBOT Fixed Speed Safety",
                    direction=DIR_MAP.get(d_str),
                    confidence=0.97,
                    notes=f"{p.get('Address') or 'Portland Corridor'} ({p.get('Direction') or ''})",
                    enforcement_rule="11+ mph over posted corridor speed limit",
                    fine_range="Traffic citation per Oregon ORS 810.438",
                    retention_summary="Portland Bureau of Transportation open GIS dataset",
                    program_url="https://www.portland.gov/transportation/vision-zero/speed-cameras",
                    status_label="Active Speed Camera",
                    city="Portland",
                    state="OR",
                ))
    except Exception as e:
        log.warning(f"Portland failed: {e}")

    log.info(f"  DC+Balt+MD+PDX: {len(records)} cameras, {len(hotspots)} hotspots")
    return records, hotspots


def fetch_osm_enforcement() -> list[dict]:
    """Fetch nationwide US speed_camera nodes cleanly across rotating Overpass mirrors."""
    by_key: dict[str, dict] = {}
    for region_name, bbox in US_BBOXES:
        query = f"""
[out:json][timeout:35];
node["highway"="speed_camera"]({bbox});
out qt;
"""
        for attempt, ep in enumerate(OVERPASS_URLS, start=1):
            try:
                log.info(f"Fetching OSM speed_camera [{region_name}] (try {attempt}) via {ep}...")
                r = requests.post(ep, data={"data": query}, headers=HEADERS, timeout=45)
                r.raise_for_status()
                if not r.text.lstrip().startswith("{"):
                    raise RuntimeError(f"Non-JSON response from Overpass: {r.text[:100]!r}")
                data = r.json()
                elems = data.get("elements", [])
                if data.get("remark") and not elems:
                    raise RuntimeError(f"Overpass remark: {data['remark'][:120]}")
                log.info(f"  OSM [{region_name}] -> {len(elems)} nodes")
                for e in elems:
                    tags = e.get("tags") or {}
                    lat = e.get("lat")
                    lon = e.get("lon")
                    if lat is None or lon is None:
                        continue
                    ek = f"osm-{e['type']}-{e['id']}"
                    d_raw = tags.get("direction") or tags.get("camera:direction")
                    try:
                        d_val = int(float(d_raw)) if d_raw else None
                    except Exception:
                        d_val = None
                    enf_val = (tags.get("enforcement") or "").lower()
                    cat = "red_light" if ("traffic_signals" in enf_val or "red" in enf_val) else "speed"
                    maxspd = tags.get("maxspeed")
                    by_key[ek] = make_record(
                        external_key=ek,
                        lat=lat,
                        lon=lon,
                        source="osm_enforcement",
                        camera_category=cat,
                        operator=tags.get("operator") or tags.get("brand") or tags.get("name") or ("OSM Red-Light Camera" if cat == "red_light" else "OSM Speed Camera"),
                        direction=d_val,
                        confidence=0.86,
                        notes=(f"Max speed: {maxspd}" if maxspd else None) or tags.get("description"),
                        enforcement_rule="Red-light & right-turn-on-red enforcement" if cat == "red_light" else (f"Speed enforcement ({maxspd})" if maxspd else "Fixed speed camera"),
                        status_label="Community Mapped (OSM)",
                    )
                break
            except Exception as exc:
                log.warning(f"  OSM [{region_name}] via {ep} failed: {exc}")
                time.sleep(3)
        time.sleep(2.5)

    log.info(f"  Nationwide OSM enforcement nodes collected: {len(by_key)}")
    return list(by_key.values())


def upsert_enforcement_cameras(conn, records: list[dict]) -> tuple[int, int]:
    if not records:
        return 0, 0
    dedup = {r["external_key"]: r for r in records}
    vals = list(dedup.values())

    rows = [
        (
            r["external_key"],
            r["lon"],
            r["lat"],
            r["source"],
            r["camera_category"],
            r["operator"],
            r["direction"],
            r["confidence"],
            r["notes"],
            r["enforcement_rule"],
            r["fine_range"],
            r["retention_summary"],
            r["program_url"],
            r["status_label"],
            r["city"],
            r["state"],
        )
        for r in vals
    ]

    with conn.cursor() as cur:
        cur.execute("SELECT COUNT(*) FROM cameras WHERE COALESCE(camera_category, 'alpr') != 'alpr'")
        before = cur.fetchone()[0]

        execute_values(
            cur,
            """
            INSERT INTO cameras (
                external_key, geom, source, camera_category, operator, direction,
                confidence, notes, enforcement_rule, fine_range, retention_summary,
                program_url, status_label, city, state, updated_at
            )
            VALUES %s
            ON CONFLICT (external_key) DO UPDATE SET
                geom = EXCLUDED.geom,
                source = EXCLUDED.source,
                camera_category = EXCLUDED.camera_category,
                operator = COALESCE(EXCLUDED.operator, cameras.operator),
                direction = COALESCE(EXCLUDED.direction, cameras.direction),
                confidence = EXCLUDED.confidence,
                notes = COALESCE(EXCLUDED.notes, cameras.notes),
                enforcement_rule = COALESCE(EXCLUDED.enforcement_rule, cameras.enforcement_rule),
                fine_range = COALESCE(EXCLUDED.fine_range, cameras.fine_range),
                retention_summary = COALESCE(EXCLUDED.retention_summary, cameras.retention_summary),
                program_url = COALESCE(EXCLUDED.program_url, cameras.program_url),
                status_label = COALESCE(EXCLUDED.status_label, cameras.status_label),
                city = COALESCE(EXCLUDED.city, cameras.city),
                state = COALESCE(EXCLUDED.state, cameras.state),
                updated_at = now()
            """,
            rows,
            template="""(
                %s,
                ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography,
                %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now()
            )""",
        )

        cur.execute("SELECT COUNT(*) FROM cameras WHERE COALESCE(camera_category, 'alpr') != 'alpr'")
        after = cur.fetchone()[0]
    conn.commit()
    inserted = max(0, after - before)
    updated = max(0, len(vals) - inserted)
    return inserted, updated


def upsert_hotspots(conn, hotspots: list[dict]) -> int:
    # Include verified SFMTA Speed Survey benchmark corners alongside live API hotspots
    static_ca = [
        {
            "hotspot_key": "sf-ase-fulton-42nd",
            "city": "San Francisco",
            "state": "CA",
            "camera_type": "speed",
            "intersection": "Fulton St (42nd Ave – 43rd Ave)",
            "lat": 37.77172,
            "lon": -122.50293,
            "citations_count": 1620,
            "period_label": "Baseline daily 10+ mph over vehicles (SFMTA Survey)",
            "rtor_share_note": "11.22% of 14,440 daily vehicles exceeded trigger threshold",
            "source_label": "SFMTA AB 645 GIS",
            "source_url": "https://www.sfmta.com/reports/speed-safety-camera-calibrations",
        },
        {
            "hotspot_key": "ca-la-rtor-pattern",
            "city": "Long Beach",
            "state": "CA",
            "camera_type": "speed",
            "intersection": "Long Beach Blvd (Artesia Blvd – 70th St)",
            "lat": 33.8755,
            "lon": -118.1945,
            "citations_count": None,
            "period_label": "Live Citations Started Dec 7, 2026 (41 reported racing events)",
            "rtor_share_note": "Highest street-racing call volume among all 18 Long Beach AB 645 corridors",
            "source_label": "Long Beach PW Impact Report",
            "source_url": "https://longbeach.gov/pw/projects/automated-speed-enforcement-system/",
        },
    ]
    all_rows = hotspots + static_ca
    if not all_rows:
        return 0
    tuples = [
        (
            h["hotspot_key"], h["city"], h["state"], h["camera_type"],
            h["intersection"], h.get("lat"), h.get("lon"), h.get("citations_count"),
            h.get("period_label"), h.get("rtor_share_note"), h["source_label"], h["source_url"],
        )
        for h in all_rows
    ]
    with conn.cursor() as cur:
        execute_values(
            cur,
            """
            INSERT INTO enforcement_hotspots (
                hotspot_key, city, state, camera_type, intersection, lat, lon,
                citations_count, period_label, rtor_share_note, source_label, source_url, updated_at
            )
            VALUES %s
            ON CONFLICT (hotspot_key) DO UPDATE SET
                citations_count = COALESCE(EXCLUDED.citations_count, enforcement_hotspots.citations_count),
                period_label = COALESCE(EXCLUDED.period_label, enforcement_hotspots.period_label),
                rtor_share_note = COALESCE(EXCLUDED.rtor_share_note, enforcement_hotspots.rtor_share_note),
                updated_at = now()
            """,
            tuples,
            template="(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())",
        )
    conn.commit()
    return len(all_rows)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--skip-osm", action="store_true", help="Skip nationwide Overpass query")
    parser.add_argument("--failed-only", action="store_true", help="Only backfill Chicago hotspots + nationwide OSM Overpass")
    args = parser.parse_args()

    started_at = datetime.now(timezone.utc)
    all_cams: list[dict] = []
    all_hotspots: list[dict] = []

    if args.failed_only:
        all_hotspots.extend(fetch_chicago_hotspots())
        if not args.skip_osm:
            all_cams.extend(fetch_osm_enforcement())
    else:
        for label, fn in [
            ("Long Beach AB 645", fetch_long_beach),
            ("SFMTA AB 645", fetch_sfmta),
            ("LADOT AB 645", fetch_ladot),
            ("OakDOT AB 645", fetch_oakdot),
        ]:
            try:
                all_cams.extend(fn())
            except Exception as e:
                log.warning(f"{label} failed: {e}")

        try:
            chi_cams, chi_hs = fetch_chicago()
            all_cams.extend(chi_cams)
            all_hotspots.extend(chi_hs)
        except Exception as e:
            log.warning(f"Chicago Open Data failed: {e}")

        try:
            east_cams, east_hs = fetch_dc_baltimore_md_portland()
            all_cams.extend(east_cams)
            all_hotspots.extend(east_hs)
        except Exception as e:
            log.warning(f"East Coast / Portland open data failed: {e}")

        if not args.skip_osm:
            all_cams.extend(fetch_osm_enforcement())

    conn = psycopg2.connect(DATABASE_URL)
    inserted, updated = upsert_enforcement_cameras(conn, all_cams)
    hs_cnt = upsert_hotspots(conn, all_hotspots)

    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO sync_log (source, started_at, finished_at, inserted, updated, deleted, error)
            VALUES ('enforcement_open_data', %s, now(), %s, %s, 0, NULL)
            """,
            (started_at, inserted, updated),
        )
    conn.commit()
    conn.close()
    log.info(f"Done ✓ Speed/Red-Light Cameras: +{inserted} inserted, {updated} updated · Hotspots: {hs_cnt}")


if __name__ == "__main__":
    main()
