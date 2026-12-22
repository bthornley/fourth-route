#!/usr/bin/env python3
"""
Sync live Flock Safety transparency portal disclosures from Eyes on Flock's
public CC BY-SA 4.0 feed (https://eyesonflock.com/api/v1/data), append dated
snapshots to `agency_portals_history`, and compute policy/sharing/takedown
diffs into `agency_portal_diffs`.

Usage:
    DATABASE_URL=postgres://... python etl/sync_agency_portals.py [--json-file PATH]
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
from pathlib import Path

import psycopg2
from psycopg2.extras import RealDictCursor, execute_values
import requests

try:
    from dotenv import load_dotenv
except ImportError:
    def load_dotenv(*_args, **_kwargs):
        return False

sys.path.insert(0, os.path.dirname(__file__))
from load_agency_portals import CITY_ALIASES, derive_agency_name, parse_timestamp

EOF_DATA_URL = os.getenv("EYESONFLOCK_DATA_URL", "https://eyesonflock.com/api/v1/data")
MIN_SAFE_PORTAL_COUNT = 1000


def fetch_portals_payload(json_file: str | None = None) -> dict:
    """Download the latest Eyes on Flock JSON payload or read from a local snapshot file."""
    if json_file:
        with open(json_file, "r", encoding="utf-8") as f:
            return json.load(f)

    resp = requests.get(
        EOF_DATA_URL,
        timeout=60,
        headers={
            "User-Agent": "FourthRoute-Sync/1.0 (https://fourthroute.org; CC-BY-SA-4.0)",
            "Accept": "application/json",
        },
    )
    resp.raise_for_status()
    return resp.json()


def normalize_portal_row(p: dict, snapshot_dt: dt.datetime) -> tuple | None:
    """Normalize a raw portal JSON object into an `agency_portals` tuple."""
    slug = (p.get("slug") or "").strip()
    if not slug:
        return None

    st = (p.get("state") or "").strip().upper()
    raw_city = p.get("city")
    city = CITY_ALIASES.get(st, {}).get(raw_city.lower() if raw_city else "", raw_city)
    county = p.get("county")
    atype = (p.get("type") or "PD").strip().upper()
    agency_name = derive_agency_name({**p, "city": city})
    portal_url = p.get("portal_url") or f"https://transparency.flocksafety.com/{slug}"

    return (
        slug,
        portal_url,
        agency_name,
        city,
        county,
        st,
        atype,
        p.get("population"),
        p.get("total_cameras"),
        p.get("total_searches"),
        p.get("data_retention"),
        p.get("vehicles_captured"),
        p.get("hotlist_hits"),
        p.get("hotlist_hit_rate"),
        p.get("organization_count"),
        json.dumps(p.get("organizations_shared_with") or []),
        p.get("receiving_organization_count"),
        json.dumps(p.get("organizations_received_from") or []),
        p.get("prohibited_uses"),
        p.get("public_search_audit", False),
        parse_timestamp(p.get("data_last_updated")),
        snapshot_dt,
    )


def compute_portal_diffs(
    prev: dict | None,
    curr_raw: dict,
    curr_row: tuple,
    snapshot_date: dt.date,
) -> list[tuple]:
    """Compare previous `agency_portals` row against incoming live record and emit diffs."""
    slug, _, agency_name, _, _, st, *_ = curr_row
    cams = curr_row[8]
    retention = curr_row[10]
    org_count = curr_row[14]
    audit = curr_row[19]

    diffs: list[tuple] = []
    if prev is None:
        orgs_num = org_count or 0
        sev = "medium" if (orgs_num >= 25 or audit is False) else "info"
        summary = f"Newly indexed transparency portal ({cams or 0} cameras, {orgs_num} shared partners"
        if retention:
            summary += f", {retention}d retention"
        if audit is False:
            summary += ", search audit disabled"
        summary += ")"
        diffs.append((
            slug, agency_name, st, snapshot_date, None,
            "new_portal", sev, summary, "slug", None, slug, float(orgs_num),
        ))
        return diffs

    prev_date = prev["snapshot_date"].date() if hasattr(prev.get("snapshot_date"), "date") else prev.get("snapshot_date")

    if prev.get("portal_status") == "offline":
        diffs.append((
            slug, agency_name, st, snapshot_date, prev_date,
            "portal_restored", "info",
            "Transparency portal came back online in latest public index",
            "portal_status", "offline", "active", 1.0,
        ))

    # 1. Public search audit log toggle
    old_audit = prev.get("public_search_audit")
    if old_audit is not None and audit is not None and bool(old_audit) != bool(audit):
        sev = "high" if not audit else "info"
        summary = (
            "Public search audit log disabled (was enabled)"
            if not audit
            else "Public search audit log enabled (was disabled)"
        )
        diffs.append((
            slug, agency_name, st, snapshot_date, prev_date,
            "audit_changed", sev, summary, "public_search_audit",
            str(bool(old_audit)), str(bool(audit)), -1.0 if not audit else 1.0,
        ))

    # 2. Retention days change
    old_ret = prev.get("data_retention")
    if old_ret is not None and retention is not None and int(old_ret) != int(retention):
        delta_ret = int(retention) - int(old_ret)
        if abs(delta_ret) >= 1:
            if delta_ret > 0 and (int(retention) >= 365 or delta_ret >= 60):
                sev = "high"
            elif delta_ret > 0:
                sev = "medium"
            else:
                sev = "info"
            direction = f"+{delta_ret}d" if delta_ret > 0 else f"{delta_ret}d"
            diffs.append((
                slug, agency_name, st, snapshot_date, prev_date,
                "retention_changed", sev,
                f"Retention window changed from {old_ret}d to {retention}d ({direction})",
                "data_retention", str(old_ret), str(retention), float(delta_ret),
            ))

    # 3. External sharing organizations growth / reduction
    old_orgs = prev.get("organization_count")
    if old_orgs is not None and org_count is not None:
        delta_orgs = int(org_count) - int(old_orgs)
        pct = abs(delta_orgs) / max(1, int(old_orgs))
        if abs(delta_orgs) >= 5 or (abs(delta_orgs) >= 3 and pct >= 0.20):
            if delta_orgs >= 20:
                sev = "high"
            elif delta_orgs > 0:
                sev = "medium"
            else:
                sev = "info"
            sign = "+" if delta_orgs > 0 else ""
            diffs.append((
                slug, agency_name, st, snapshot_date, prev_date,
                "sharing_spike", sev,
                f"Shared partner agencies changed {old_orgs} → {org_count} ({sign}{delta_orgs})",
                "organization_count", str(old_orgs), str(org_count), float(delta_orgs),
            ))

    # 4. Camera fleet expansion / reduction
    old_cams = prev.get("total_cameras")
    if old_cams is not None and cams is not None:
        delta_cams = int(cams) - int(old_cams)
        if abs(delta_cams) >= 2:
            sev = "medium" if delta_cams > 0 else "info"
            sign = "+" if delta_cams > 0 else ""
            diffs.append((
                slug, agency_name, st, snapshot_date, prev_date,
                "cameras_changed", sev,
                f"Portal camera count changed {old_cams} → {cams} ({sign}{delta_cams})",
                "total_cameras", str(old_cams), str(cams), float(delta_cams),
            ))

    return diffs


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync live Eyes on Flock transparency portals and log diffs.")
    parser.add_argument("--json-file", help="Optional local JSON file instead of live API fetch")
    args = parser.parse_args()

    load_dotenv()
    db_url = os.environ.get("DATABASE_URL")
    if not db_url:
        print("Error: DATABASE_URL environment variable is required", file=sys.stderr)
        sys.exit(1)
    if db_url.startswith("postgres://"):
        db_url = db_url.replace("postgres://", "postgresql://", 1)

    payload = fetch_portals_payload(args.json_file)
    portals = payload.get("portals", [])
    raw_snap = payload.get("snapshot_date")
    if isinstance(raw_snap, dict) and "$date" in raw_snap:
        snap_iso = raw_snap["$date"]
        snapshot_dt = dt.datetime.fromisoformat(snap_iso.replace("Z", "+00:00"))
    elif isinstance(raw_snap, str) and raw_snap:
        snapshot_dt = dt.datetime.fromisoformat(raw_snap.replace("Z", "+00:00"))
    else:
        snapshot_dt = dt.datetime.now(dt.timezone.utc)
    snapshot_date = snapshot_dt.date()

    print(f"Fetched {len(portals)} portal records (snapshot_date={snapshot_date.isoformat()})")
    if len(portals) < MIN_SAFE_PORTAL_COUNT and not args.json_file:
        print(
            f"Aborting portal takedown/diff pass: fetched only {len(portals)} portals (< {MIN_SAFE_PORTAL_COUNT}).",
            file=sys.stderr,
        )
        sys.exit(1)

    conn = psycopg2.connect(db_url)
    conn.autocommit = False
    cur = conn.cursor(cursor_factory=RealDictCursor)

    # Ensure schemas exist before sync
    root_dir = Path(__file__).resolve().parent.parent
    cur.execute("SET statement_timeout = '10min'")
    for sql_rel in ("db/agency_portals.sql", "db/legal_pro.sql", "db/portal_diffs.sql", "db/watchlist_alerts.sql"):
        sql_file = root_dir / sql_rel
        if sql_file.exists():
            cur.execute(sql_file.read_text(encoding="utf-8"))
    conn.commit()

    # Load existing baseline for diff computation
    cur.execute(
        """
        SELECT slug, agency_name, state, total_cameras, total_searches,
               data_retention, organization_count, receiving_organization_count,
               public_search_audit, snapshot_date, portal_status, missed_syncs
        FROM agency_portals
        """
    )
    existing = {row["slug"]: row for row in cur.fetchall()}

    normalized_rows = []
    diffs_to_insert: list[tuple] = []
    seen_slugs: set[str] = set()

    for raw in portals:
        row = normalize_portal_row(raw, snapshot_dt)
        if not row:
            continue
        slug = row[0]
        if slug in seen_slugs:
            continue
        seen_slugs.add(slug)
        normalized_rows.append(row)
        diffs_to_insert.extend(compute_portal_diffs(existing.get(slug), raw, row, snapshot_date))

    # Upsert current portals
    upsert_sql = """
    INSERT INTO agency_portals (
        slug, portal_url, agency_name, city, county, state, agency_type,
        population, total_cameras, total_searches, data_retention,
        vehicles_captured, hotlist_hits, hotlist_hit_rate,
        organization_count, organizations_shared_with,
        receiving_organization_count, organizations_received_from,
        prohibited_uses, public_search_audit, data_last_updated,
        snapshot_date, portal_status, missed_syncs, updated_at
    ) VALUES %s
    ON CONFLICT (slug) DO UPDATE SET
        portal_url = EXCLUDED.portal_url,
        agency_name = EXCLUDED.agency_name,
        city = EXCLUDED.city,
        county = EXCLUDED.county,
        state = EXCLUDED.state,
        agency_type = EXCLUDED.agency_type,
        population = EXCLUDED.population,
        total_cameras = EXCLUDED.total_cameras,
        total_searches = EXCLUDED.total_searches,
        data_retention = EXCLUDED.data_retention,
        vehicles_captured = EXCLUDED.vehicles_captured,
        hotlist_hits = EXCLUDED.hotlist_hits,
        hotlist_hit_rate = EXCLUDED.hotlist_hit_rate,
        organization_count = EXCLUDED.organization_count,
        organizations_shared_with = EXCLUDED.organizations_shared_with,
        receiving_organization_count = EXCLUDED.receiving_organization_count,
        organizations_received_from = EXCLUDED.organizations_received_from,
        prohibited_uses = EXCLUDED.prohibited_uses,
        public_search_audit = EXCLUDED.public_search_audit,
        data_last_updated = EXCLUDED.data_last_updated,
        snapshot_date = EXCLUDED.snapshot_date,
        portal_status = 'active',
        missed_syncs = 0,
        updated_at = now();
    """
    template = """(
        %s, %s, %s, %s, %s, %s, %s,
        %s, %s, %s, %s,
        %s, %s, %s,
        %s, %s::jsonb,
        %s, %s::jsonb,
        %s, %s, %s,
        %s, 'active', 0, now()
    )"""
    execute_values(cur, upsert_sql, normalized_rows, template=template, page_size=200)

    # Append dated snapshots to longitudinal history table
    history_rows = [
        (
            r[0],
            snapshot_date,
            r[8], r[10], r[14], r[16], r[19], r[9], r[11], r[15],
        )
        for r in normalized_rows
    ]
    history_sql = """
    INSERT INTO agency_portals_history (
        slug, snapshot_date, total_cameras, data_retention,
        organization_count, receiving_organization_count,
        public_search_audit, total_searches, vehicles_captured,
        organizations_shared_with
    ) VALUES %s
    ON CONFLICT (slug, snapshot_date) DO UPDATE SET
        total_cameras = EXCLUDED.total_cameras,
        data_retention = EXCLUDED.data_retention,
        organization_count = EXCLUDED.organization_count,
        receiving_organization_count = EXCLUDED.receiving_organization_count,
        public_search_audit = EXCLUDED.public_search_audit,
        total_searches = EXCLUDED.total_searches,
        vehicles_captured = EXCLUDED.vehicles_captured,
        organizations_shared_with = EXCLUDED.organizations_shared_with,
        recorded_at = now();
    """
    execute_values(
        cur,
        history_sql,
        history_rows,
        template="(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)",
        page_size=200,
    )

    # Detect portals that disappeared from upstream index
    missing_slugs = [slug for slug in existing.keys() if slug not in seen_slugs]
    if missing_slugs and len(portals) >= MIN_SAFE_PORTAL_COUNT:
        for mslug in missing_slugs:
            prev = existing[mslug]
            prev_date = prev["snapshot_date"].date() if hasattr(prev.get("snapshot_date"), "date") else prev.get("snapshot_date")
            if prev.get("portal_status") != "offline":
                diffs_to_insert.append((
                    mslug,
                    prev["agency_name"],
                    prev.get("state"),
                    snapshot_date,
                    prev_date,
                    "portal_offline",
                    "high",
                    "Previously published transparency portal no longer present in live public index",
                    "portal_status",
                    "active",
                    "offline",
                    -1.0,
                ))
        cur.execute(
            """
            UPDATE agency_portals
            SET portal_status = 'offline',
                missed_syncs = COALESCE(missed_syncs, 0) + 1,
                updated_at = now()
            WHERE slug = ANY(%s)
            """,
            (missing_slugs,),
        )

    if diffs_to_insert:
        diff_sql = """
        INSERT INTO agency_portal_diffs (
            slug, agency_name, state, snapshot_date, previous_snapshot_date,
            change_type, severity, summary, field_name, old_value, new_value,
            delta_numeric
        ) VALUES %s
        ON CONFLICT (slug, snapshot_date, change_type) DO UPDATE SET
            severity = EXCLUDED.severity,
            summary = EXCLUDED.summary,
            old_value = EXCLUDED.old_value,
            new_value = EXCLUDED.new_value,
            delta_numeric = EXCLUDED.delta_numeric,
            detected_at = now();
        """
        execute_values(cur, diff_sql, diffs_to_insert, page_size=200)

    alert_stats = dispatch_watchlist_alerts(cur, snapshot_date)
    conn.commit()
    conn.close()

    by_type: dict[str, int] = {}
    for d in diffs_to_insert:
        by_type[d[5]] = by_type.get(d[5], 0) + 1

    print(
        f"Portal sync complete: {len(normalized_rows)} active portals stored, "
        f"{len(missing_slugs)} marked offline, {len(diffs_to_insert)} diffs logged."
    )
    if by_type:
        print("Diff breakdown:", json.dumps(by_type, sort_keys=True))
    print(f"Watchlist alert dispatch: {json.dumps(alert_stats, sort_keys=True)}")


def dispatch_watchlist_alerts(cur, snapshot_date: dt.date) -> dict[str, int]:
    """Match newly detected diffs against `legal_monitor_requests` and deliver or queue email digests."""
    cur.execute(
        """
        ALTER TABLE legal_monitor_requests
            ADD COLUMN IF NOT EXISTS unsubscribe_token text DEFAULT replace(gen_random_uuid()::text, '-', '');
        UPDATE legal_monitor_requests
        SET unsubscribe_token = replace(gen_random_uuid()::text, '-', '')
        WHERE unsubscribe_token IS NULL;
        """
    )
    cur.execute(
        """
        WITH matched AS (
            SELECT DISTINCT
                r.id AS request_id,
                r.email,
                r.unsubscribe_token,
                r.organization,
                r.request_kind,
                r.target_label,
                d.id AS diff_id,
                d.slug,
                d.agency_name,
                d.state,
                d.severity,
                d.summary
            FROM legal_monitor_requests r
            JOIN agency_portal_diffs d
              ON d.snapshot_date = %s
            WHERE r.email IS NOT NULL
              AND TRIM(r.email) <> ''
              AND (
                (r.request_kind = 'agency_alert' AND r.target_slug = d.slug)
                OR (
                  r.request_kind = 'state_alert'
                  AND (
                    UPPER(TRIM(COALESCE(r.target_slug, 'ALL'))) = 'ALL'
                    OR UPPER(TRIM(r.target_slug)) = UPPER(TRIM(d.state))
                  )
                  AND d.severity IN ('high', 'medium')
                )
                OR (
                  r.request_kind = 'corridor_alert'
                  AND r.lat IS NOT NULL AND r.lon IS NOT NULL
                  AND EXISTS (
                    SELECT 1
                    FROM camera_agency ca
                    JOIN cameras c ON c.id = ca.camera_id
                    WHERE ca.agency_slug = d.slug
                      AND ST_DWithin(
                        c.geom,
                        ST_SetSRID(ST_MakePoint(r.lon, r.lat), 4326)::geography,
                        LEAST(COALESCE(r.radius_m, 1600), 16000)
                      )
                  )
                )
              )
              AND NOT EXISTS (
                SELECT 1
                FROM watchlist_alert_deliveries w
                WHERE w.request_id = r.id AND w.diff_id = d.id
              )
        )
        SELECT * FROM matched
        ORDER BY email, CASE severity WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, diff_id
        """,
        (snapshot_date,),
    )
    rows = cur.fetchall()
    if not rows:
        return {"subscribers": 0, "matches": 0, "sent": 0, "queued": 0}

    grouped: dict[str, list[dict]] = {}
    for row in rows:
        grouped.setdefault(row["email"].strip().lower(), []).append(row)

    resend_key = os.getenv("RESEND_API_KEY")
    webhook_url = os.getenv("ALERT_WEBHOOK_URL")
    api_base = os.getenv("PUBLIC_API_URL", "https://fourth-route-production.up.railway.app").rstrip("/")
    deliveries: list[tuple] = []
    sent_cnt = 0
    queued_cnt = 0

    for recipient, items in grouped.items():
        unsub_token = next((it.get("unsubscribe_token") for it in items if it.get("unsubscribe_token")), "")
        unsub_url = f"{api_base}/pro/unsubscribe?token={unsub_token}" if unsub_token else ""
        lines = [
            f"Fourth Route Automated Watchlist Alert ({snapshot_date.isoformat()})",
            "",
            f"{len(items)} transparency portal update(s) matched your monitored agency/corridor watchlist:",
            "",
        ]
        for it in items:
            loc = f" ({it['state']})" if it.get("state") else ""
            lines.append(
                f"- [{it['severity'].upper()}] {it['agency_name']}{loc}: {it['summary']}\n"
                f"  Dossier: https://fourthroute.org/portals?agency={it['slug']}"
            )
        lines.extend([
            "",
            "—",
            "Fourth Route · https://fourthroute.org · Informational records archive (not legal advice).",
        ])
        if unsub_url:
            lines.append(f"Unsubscribe & permanently delete your email from all alerts: {unsub_url}")
        body_text = "\n".join(lines)
        subject = (
            f"Fourth Route Watchlist Alert: {items[0]['agency_name']} "
            f"({len(items)} change{'s' if len(items) != 1 else ''})"
        )

        status = "queued_no_mailer"
        channel = "none"
        if resend_key:
            channel = "resend"
            payload: dict = {
                "from": "Fourth Route Alerts <alerts@fourthroute.org>",
                "to": [recipient],
                "subject": subject,
                "text": body_text,
            }
            if unsub_url:
                payload["headers"] = {
                    "List-Unsubscribe": f"<{unsub_url}>",
                    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
                }
            try:
                resp = requests.post(
                    "https://api.resend.com/emails",
                    headers={"Authorization": f"Bearer {resend_key}", "Content-Type": "application/json"},
                    json=payload,
                    timeout=10,
                )
                status = "sent" if resp.ok else f"failed_{resp.status_code}"
            except Exception:
                status = "failed_exception"

        if status == "sent":
            sent_cnt += len(items)
        else:
            queued_cnt += len(items)

        for it in items:
            deliveries.append((it["request_id"], it["diff_id"], channel, status))

    execute_values(
        cur,
        """
        INSERT INTO watchlist_alert_deliveries (request_id, diff_id, delivery_channel, delivery_status)
        VALUES %s
        ON CONFLICT (request_id, diff_id) DO NOTHING
        """,
        deliveries,
        page_size=200,
    )

    if webhook_url:
        try:
            requests.post(
                webhook_url,
                json={
                    "text": (
                        f"📬 Watchlist Alert Digest ({snapshot_date.isoformat()}): "
                        f"{len(rows)} matched change(s) across {len(grouped)} subscriber(s) "
                        f"(sent={sent_cnt}, queued={queued_cnt})"
                    )
                },
                timeout=5,
            )
        except Exception:
            pass

    return {
        "subscribers": len(grouped),
        "matches": len(rows),
        "sent": sent_cnt,
        "queued": queued_cnt,
    }


if __name__ == "__main__":
    main()
