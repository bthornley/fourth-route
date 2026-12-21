#!/usr/bin/env python3
"""
Sync municipal city-council debates, pre-install votes, approvals, pauses, and
ALPR contract cancellations from zero-WAF public sources:
  1) Google News municipal council RSS feeds
  2) DocumentCloud public records search API (agenda packets, vendor contracts)

Cross-matches extracted jurisdictions against Postgres `agency_portals` and
upserts into `municipal_radar_events`.

Usage:
    DATABASE_URL=postgres://... python etl/sync_municipal_radar.py
"""

from __future__ import annotations

import datetime as dt
import email.utils
import hashlib
import os
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import psycopg2
from psycopg2.extras import RealDictCursor, execute_values
import requests

try:
    from dotenv import load_dotenv
except ImportError:
    def load_dotenv(*_args, **_kwargs):
        return False

RSS_QUERIES = [
    '"Flock Safety" ("city council" OR "town council" OR "county" OR "police") (vote OR contract OR canceled OR terminated OR weighs OR considers)',
    '"Flock Safety" ("ends contract" OR "not renew" OR "suspends" OR "paused" OR "approves" OR "moratorium")',
]
DOC_CLOUD_URL = 'https://api.www.documentcloud.org/api/documents/search/?q="Flock+Safety"&per_page=25'

US_STATES = {
    "ALABAMA": "AL", "ALASKA": "AK", "ARIZONA": "AZ", "ARKANSAS": "AR",
    "CALIFORNIA": "CA", "COLORADO": "CO", "CONNECTICUT": "CT", "DELAWARE": "DE",
    "FLORIDA": "FL", "GEORGIA": "GA", "HAWAII": "HI", "IDAHO": "ID",
    "ILLINOIS": "IL", "INDIANA": "IN", "IOWA": "IA", "KANSAS": "KS",
    "KENTUCKY": "KY", "LOUISIANA": "LA", "MAINE": "ME", "MARYLAND": "MD",
    "MASSACHUSETTS": "MA", "MICHIGAN": "MI", "MINNESOTA": "MN", "MISSISSIPPI": "MS",
    "MISSOURI": "MO", "MONTANA": "MT", "NEBRASKA": "NE", "NEVADA": "NV",
    "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ", "NEW MEXICO": "NM", "NEW YORK": "NY",
    "NORTH CAROLINA": "NC", "NORTH DAKOTA": "ND", "OHIO": "OH", "OKLAHOMA": "OK",
    "OREGON": "OR", "PENNSYLVANIA": "PA", "RHODE ISLAND": "RI", "SOUTH CAROLINA": "SC",
    "SOUTH DAKOTA": "SD", "TENNESSEE": "TN", "TEXAS": "TX", "UTAH": "UT",
    "VERMONT": "VT", "VIRGINIA": "VA", "WASHINGTON": "WA", "WEST VIRGINIA": "WV",
    "WISCONSIN": "WI", "WYOMING": "WY",
}
VALID_STATE_ABBRS = set(US_STATES.values()) | {"DC"}

AP_STATES = {
    "Ala.": "AL", "Ariz.": "AZ", "Ark.": "AR", "Calif.": "CA", "Colo.": "CO",
    "Conn.": "CT", "Del.": "DE", "Fla.": "FL", "Ga.": "GA", "Ill.": "IL",
    "Ind.": "IN", "Kan.": "KS", "Ky.": "KY", "La.": "LA", "Md.": "MD",
    "Mass.": "MA", "Mich.": "MI", "Minn.": "MN", "Miss.": "MS", "Mo.": "MO",
    "Mont.": "MT", "Neb.": "NE", "Nev.": "NV", "N.H.": "NH", "N.J.": "NJ",
    "N.M.": "NM", "N.Y.": "NY", "N.C.": "NC", "N.D.": "ND", "Okla.": "OK",
    "Ore.": "OR", "Pa.": "PA", "R.I.": "RI", "S.C.": "SC", "S.D.": "SD",
    "Tenn.": "TN", "Vt.": "VT", "Va.": "VA", "Wash.": "WA", "W.Va.": "WV",
    "Wis.": "WI", "Wyo.": "WY",
}


def classify_event_status(text: str) -> str:
    """Classify municipal news/document title into pending_vote, terminated, paused, or approved."""
    low = (text or "").lower()
    if any(k in low for k in (
        "votes to end", "voted to end", "vote to end", "ends flock", "ends contract", "ending flock",
        "will not renew", "not renewing", "terminates", "terminated", "cancels", "cancel ",
        "canceled", "cancelled", "scraps", "pulls plug", "abandons", "move on from flock",
        "drops flock", "rejected", "shuts down", "shut down", "end contract", "ending contract",
    )) and not any(w in low for w in ("weighs", "considers", "considering", "will consider", "to discuss", "could end", "urges", "urging")):
        return "terminated"
    if any(k in low for k in (
        "pause", "paused", "pauses", "suspend", "suspended", "suspends",
        "cover ", "covering", "moratorium", "turns off", "turned off", "shut off",
    )):
        return "paused"
    if any(k in low for k in (
        "weighs", "consider", "considering", "to discuss", "proposed", "urges",
        "urging", "agenda", "debate", "mulls", "reviewing", "could end",
        "whether to", "weighing", "petition", "questions",
    )):
        return "pending_vote"
    if any(k in low for k in (
        "approves", "approved", "renews", "renewed", "expands", "expanded",
        "awards contract", "oks ", "to install",
    )):
        return "approved"
    return "pending_vote"


def extract_vendor(text: str) -> str:
    low = (text or "").lower()
    if "axon" in low:
        return "Axon"
    if "motorola" in low or "vigilant" in low:
        return "Motorola / Vigilant"
    if "rekor" in low:
        return "Rekor"
    return "Flock Safety"


def extract_state_hint(text: str) -> str | None:
    if not text:
        return None
    for ap, abbr in AP_STATES.items():
        if ap in text:
            return abbr
    upper_text = text.upper()
    for name, abbr in US_STATES.items():
        if re.search(rf"\b{re.escape(name)}\b", upper_text):
            return abbr
    m = re.search(r",\s*([A-Z]{2})\b", text)
    if m and m.group(1) in VALID_STATE_ABBRS:
        return m.group(1)
    return None


def match_agency_portal(
    text: str,
    portals_by_city: dict[str, list[dict]],
    portals_by_county: dict[str, list[dict]],
    state_hint: str | None,
) -> tuple[str | None, str | None, str | None, str | None]:
    """
    Attempt clean match from headline/document text to (agency_slug, city, county, state).
    Returns (slug, city, county, state).
    """
    low = (text or "").lower()
    # Try County match first ("Torrance County", "Alameda County")
    m_cnty = re.search(r"\b(?:(?:Why|How|What|When|Where)\s+)?([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+County\b", text)
    if m_cnty:
        raw_c = re.sub(r"^(?:Why|How|What|When|Where)\s+", "", m_cnty.group(1).strip())
        cname = raw_c.lower()
        candidates = portals_by_county.get(cname, [])
        if state_hint:
            candidates = [c for c in candidates if c["state"] == state_hint] or candidates
        if len(candidates) == 1 or (candidates and state_hint):
            p = candidates[0]
            return p["slug"], p.get("city"), p.get("county"), p["state"]
        return None, None, f"{raw_c} County", state_hint

    # Try matching known portal cities (longer names first to prevent partial prefix collisions)
    sorted_cities = sorted(portals_by_city.keys(), key=len, reverse=True)
    for ckey in sorted_cities:
        if len(ckey) < 5:
            continue
        if re.search(rf"(?:^|\b){re.escape(ckey)}(?:\b|\s+(?:city|town|pd|police|council|votes|weighs|ends|oks|to|approves|cancels|pauses))", low):
            candidates = portals_by_city[ckey]
            if state_hint:
                st_matches = [c for c in candidates if c["state"] == state_hint]
                if st_matches:
                    p = st_matches[0]
                    return p["slug"], p.get("city"), p.get("county"), p["state"]
            elif len(candidates) == 1:
                p = candidates[0]
                return p["slug"], p.get("city"), p.get("county"), p["state"]

    # Fallback: extract leading Proper Noun municipal subject ("Sand City ...", "Bethlehem City Council ...")
    m_lead = re.match(
        r"^([A-Z][A-Za-z.\-]+(?:\s+[A-Z][A-Za-z.\-]+){0,2}?)\s+"
        r"(?:City\s+Council|Town\s+Council|Village\s+Board|Board\s+of|leaders|weighs|votes|to\s+discuss|will\s+consider|ends|oks|approves|cancels|will\s+not\s+renew)\b",
        text.strip(),
    )
    if m_lead:
        city_guess = m_lead.group(1).strip()
        if city_guess.lower() not in {"how", "why", "what", "when", "community", "residents", "lawmakers", "police", "flock", "texas", "california", "oregon"}:
            return None, city_guess, None, state_hint

    return None, None, None, state_hint


def fetch_council_rss() -> list[dict]:
    items: list[dict] = []
    seen_urls: set[str] = set()
    for q in RSS_QUERIES:
        url = "https://news.google.com/rss/search"
        resp = requests.get(
            url,
            params={"q": q, "hl": "en-US", "gl": "US", "ceid": "US:en"},
            timeout=20,
            headers={"User-Agent": "FourthRoute-CivicRadar/1.0 (+https://fourthroute.org)"},
        )
        if not resp.ok:
            continue
        root = ET.fromstring(resp.content)
        for el in root.findall("./channel/item")[:50]:
            raw_title = (el.findtext("title") or "").strip()
            link = (el.findtext("link") or "").strip()
            pub_raw = (el.findtext("pubDate") or "").strip()
            src_el = el.find("source")
            publisher = (src_el.text or "Local News").strip() if src_el is not None else "Local News"

            # Google News format ends in " - Publisher"
            clean_title = raw_title
            if " - " in raw_title:
                parts = raw_title.rsplit(" - ", 1)
                clean_title = parts[0].strip()
                if parts[1].strip():
                    publisher = parts[1].strip()

            if not clean_title or not link or link in seen_urls:
                continue
            if "flock" not in clean_title.lower() and "alpr" not in clean_title.lower() and "license plate" not in clean_title.lower():
                continue
            seen_urls.add(link)

            pub_date: dt.date | None = None
            try:
                parsed_dt = email.utils.parsedate_to_datetime(pub_raw)
                pub_date = parsed_dt.date()
            except Exception:
                pub_date = dt.date.today()

            items.append({
                "source_type": "council_news",
                "title": clean_title,
                "url": link,
                "publisher": publisher,
                "published_at": pub_date,
                "summary": f"{publisher}: {clean_title}",
            })
    return items


def fetch_documentcloud_records() -> list[dict]:
    items: list[dict] = []
    try:
        resp = requests.get(
            DOC_CLOUD_URL,
            timeout=20,
            headers={"User-Agent": "FourthRoute-CivicRadar/1.0 (+https://fourthroute.org)"},
        )
        if not resp.ok:
            return items
        for doc in resp.json().get("results", []):
            title = (doc.get("title") or "").strip()
            url = (doc.get("canonical_url") or "").strip()
            if not title or not url:
                continue
            org_raw = doc.get("organization")
            org = (org_raw.get("name") if isinstance(org_raw, dict) else None) or "DocumentCloud Public Records"
            created_raw = (doc.get("created_at") or "")[:10]
            pub_date = None
            if len(created_raw) == 10:
                try:
                    pub_date = dt.date.fromisoformat(created_raw)
                except ValueError:
                    pub_date = None
            desc = (doc.get("description") or "").strip()
            items.append({
                "source_type": "documentcloud",
                "title": title[:220],
                "url": url,
                "publisher": org,
                "published_at": pub_date,
                "summary": (desc or f"Public records packet uploaded via {org}: {title}")[:500],
            })
    except Exception as e:
        print(f"DocumentCloud fetch warning: {e}", file=sys.stderr)
    return items


def main() -> None:
    load_dotenv()
    db_url = os.environ.get("DATABASE_URL")
    if not db_url:
        print("Error: DATABASE_URL environment variable is required", file=sys.stderr)
        sys.exit(1)
    if db_url.startswith("postgres://"):
        db_url = db_url.replace("postgres://", "postgresql://", 1)

    conn = psycopg2.connect(db_url)
    conn.autocommit = False
    cur = conn.cursor(cursor_factory=RealDictCursor)

    sql_path = Path(__file__).resolve().parent.parent / "db" / "municipal_radar.sql"
    if sql_path.exists():
        cur.execute(sql_path.read_text(encoding="utf-8"))
        conn.commit()

    # Load portal lookup index
    cur.execute("SELECT slug, agency_name, city, county, state FROM agency_portals")
    portals_by_city: dict[str, list[dict]] = {}
    portals_by_county: dict[str, list[dict]] = {}
    for p in cur.fetchall():
        if p.get("city"):
            portals_by_city.setdefault(p["city"].strip().lower(), []).append(p)
        if p.get("county"):
            cname = p["county"].lower().replace(" county", "").strip()
            portals_by_county.setdefault(cname, []).append(p)

    raw_items = fetch_council_rss() + fetch_documentcloud_records()
    rows: list[tuple] = []
    seen_keys: set[str] = set()

    for it in raw_items:
        title = it["title"]
        st_hint = extract_state_hint(f"{title} {it['publisher']}")
        slug, city, county, state = match_agency_portal(
            title, portals_by_city, portals_by_county, st_hint
        )
        # Keep strictly items that resolve to an actual municipal agency, city, county, or state
        if not (slug or city or county or state):
            continue

        jurisdiction = (
            f"{city}{', ' + state if state else ''}"
            if city
            else f"{county}{', ' + state if state else ''}"
            if county
            else f"{state} Municipality"
        )
        status = classify_event_status(title)
        vendor = extract_vendor(f"{title} {it['summary']}")
        event_key = hashlib.sha256(f"{it['source_type']}:{title.lower()}".encode("utf-8")).hexdigest()[:32]
        if event_key in seen_keys:
            continue
        seen_keys.add(event_key)

        rows.append((
            event_key,
            slug,
            city,
            county,
            state,
            jurisdiction,
            vendor,
            status,
            title[:260],
            it["summary"][:600],
            it["published_at"],
            it["publisher"][:120],
            it["url"][:500],
            it["source_type"],
        ))

    if rows:
        upsert_sql = """
        INSERT INTO municipal_radar_events (
            event_key, agency_slug, city, county, state, jurisdiction_name,
            vendor, event_status, title, summary, published_at, source_label,
            source_url, source_type
        ) VALUES %s
        ON CONFLICT (event_key) DO UPDATE SET
            agency_slug = COALESCE(EXCLUDED.agency_slug, municipal_radar_events.agency_slug),
            city = COALESCE(EXCLUDED.city, municipal_radar_events.city),
            county = COALESCE(EXCLUDED.county, municipal_radar_events.county),
            state = COALESCE(EXCLUDED.state, municipal_radar_events.state),
            jurisdiction_name = EXCLUDED.jurisdiction_name,
            event_status = EXCLUDED.event_status,
            published_at = COALESCE(EXCLUDED.published_at, municipal_radar_events.published_at);
        """
        execute_values(cur, upsert_sql, rows, page_size=100)
    conn.commit()

    by_status: dict[str, int] = {}
    matched = sum(1 for r in rows if r[1])
    for r in rows:
        by_status[r[7]] = by_status.get(r[7], 0) + 1
    conn.close()

    print(
        f"Municipal Radar sync complete: {len(rows)} events indexed "
        f"({matched} matched to agency_portals); statuses={by_status}"
    )


if __name__ == "__main__":
    main()
