#!/usr/bin/env python3
"""
Idempotently pre-seed `camera_evidence_submissions` with verified primary-source
public FOIA releases, official calibration portals, signage/impact audits, and
documented automated-enforcement dismissal outcomes.
"""

from __future__ import annotations

import hashlib
import os
from pathlib import Path

import psycopg2
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

SUBMITTER_HASH = hashlib.sha256(b"fourthroute-verified-public-seed-v1").hexdigest()[:32]

SEED_RECORDS: list[dict] = [
    {
        "agency_slug": None,
        "state": "CA",
        "city": "Long Beach",
        "lat": 33.8755,
        "lon": -118.1945,
        "record_type": "signage_audit",
        "title": "Long Beach AB 645 Speed Safety System Impact Report & Deployment Compliance",
        "outcome_summary": (
            "Official Long Beach Public Works AB 645 Speed Safety System Impact Report "
            "documenting corridor deployments, California Vehicle Code warning-signage/notice "
            "requirements, and privacy governance."
        ),
        "source_url": "https://longbeach.gov/globalassets/pw/media-library/documents/projects/automated-speed-enforcement/speed-system-impact-report",
    },
    {
        "agency_slug": "-el-cajon-pd-ca",
        "state": "CA",
        "city": "El Cajon",
        "lat": 32.7948,
        "lon": -116.9625,
        "record_type": "foia_response",
        "title": "CA Attorney General SB 34 Enforcement Action vs. El Cajon (ALPR Sharing)",
        "outcome_summary": (
            "California Attorney General Rob Bonta filed suit against the City of El Cajon "
            "alleging out-of-state and federal ALPR data sharing in violation of California SB 34."
        ),
        "source_url": "https://oag.ca.gov/news/press-releases/attorney-general-bonta-sues-el-cajon-illegally-sharing-license-plate-data-out",
    },
    {
        "agency_slug": "everett-wa-pd",
        "state": "WA",
        "city": "Everett",
        "lat": 47.9790,
        "lon": -122.2021,
        "record_type": "foia_response",
        "title": "MuckRock Release: Everett PD Flock Search Audits, Sharing & General Order",
        "outcome_summary": (
            "Completed MuckRock public records release (#195356) producing Everett Police "
            "Department Flock Safety search audits, network sharing records, and general order."
        ),
        "source_url": "https://www.muckrock.com/foi/everett/flock-safety-search-audits-network-sharing-and-general-order-everett-police-department-195356/",
    },
    {
        "agency_slug": "san-diego-ca-pd",
        "state": "CA",
        "city": "San Diego",
        "lat": 32.7157,
        "lon": -117.1611,
        "record_type": "foia_response",
        "title": "San Diego Privacy Advisory Board ALPR Update (June 2025 PDF)",
        "outcome_summary": (
            "City of San Diego Privacy Advisory Board (PAB) June 2025 official briefing "
            "reviewing SDPD automated license plate reader oversight and TRUST Ordinance compliance."
        ),
        "source_url": "https://www.sandiego.gov/sites/default/files/2025-06/pab-alpr-update-250613.pdf",
    },
    {
        "agency_slug": "san-diego-ca-pd",
        "state": "CA",
        "city": "San Diego",
        "lat": 32.7157,
        "lon": -117.1611,
        "record_type": "foia_response",
        "title": "MuckRock Release: San Diego PD Public Records ALPR Disclosures",
        "outcome_summary": (
            "Completed California Public Records Act release (#66875) containing San Diego "
            "Police Department ALPR program records and disclosures."
        ),
        "source_url": "https://www.muckrock.com/foi/san-diego/california-public-records-request-license-plate-readers-san-diego-police-department-66875/",
    },
    {
        "agency_slug": "san-francisco-ca-pd",
        "state": "CA",
        "city": "San Francisco",
        "lat": 37.7749,
        "lon": -122.4194,
        "record_type": "calibration_log",
        "title": "SFMTA AB 645 Speed Safety Camera Calibrations & Compliance Portal",
        "outcome_summary": (
            "Official SFMTA Speed Safety Camera Calibrations portal publishing equipment "
            "calibration records, maintenance compliance, and third-party certifications under AB 645."
        ),
        "source_url": "https://www.sfmta.com/reports/speed-safety-camera-calibrations",
    },
    {
        "agency_slug": "san-francisco-ca-pd",
        "state": "CA",
        "city": "San Francisco",
        "lat": 37.7749,
        "lon": -122.4194,
        "record_type": "foia_response",
        "title": "MuckRock Release: SFPD Flock Safety Network Audit Records",
        "outcome_summary": (
            "Completed MuckRock public records release (#196348) producing San Francisco "
            "Police Department Flock Safety network audit logs."
        ),
        "source_url": "https://www.muckrock.com/foi/san-francisco/three-flock-safety-network-audit-records-san-francisco-police-department-196348/",
    },
    {
        "agency_slug": "oakland-ca-pd",
        "state": "CA",
        "city": "Oakland",
        "lat": 37.8044,
        "lon": -122.2712,
        "record_type": "foia_response",
        "title": "MuckRock Release: Oakland PD Flock Search Audits & General Order",
        "outcome_summary": (
            "Completed MuckRock public records release (#193052) producing Oakland Police "
            "Department Flock Safety search audits, network sharing records, and general order."
        ),
        "source_url": "https://www.muckrock.com/foi/oakland/flock-safety-search-audits-network-sharing-and-general-order-193052/",
    },
    {
        "agency_slug": None,
        "state": "CA",
        "city": "Sacramento",
        "lat": 38.5816,
        "lon": -121.4944,
        "record_type": "ticket_dismissed",
        "title": "Sacramento County Red-Light Shutdown: 17,000+ Open Tickets Recommended for Dismissal",
        "outcome_summary": (
            "In March 2024, the Sacramento County Sheriff's Office ended its 23-intersection "
            "red-light camera program over financial deficits and recommended courts dismiss "
            "more than 17,000 open or pending citations."
        ),
        "source_url": "https://blog.photoenforced.com/2024/04/sacramento-ca-ends-red-lght-camera.html",
    },
    {
        "agency_slug": "austin-tx-pd",
        "state": "TX",
        "city": "Austin",
        "lat": 30.2672,
        "lon": -97.7431,
        "record_type": "foia_response",
        "title": "Austin City Auditor ALPR Program Audit Report (May 2025 PDF)",
        "outcome_summary": (
            "City of Austin Office of the City Auditor evaluation of APD's 1-year ALPR pilot "
            "documenting data-pull/processing gaps and broad vendor sharing terms ahead of wind-down."
        ),
        "source_url": "https://services.austintexas.gov/edims/document.cfm?id=451731",
    },
    {
        "agency_slug": None,
        "state": "IL",
        "city": "Chicago",
        "lat": 41.8781,
        "lon": -87.6298,
        "record_type": "ticket_dismissed",
        "title": "Chicago $38.75M Automated Camera Notice Class-Action Settlement",
        "outcome_summary": (
            "Class-action settlement resolving claims that Chicago violated statutory due-process "
            "notice requirements in red-light and speed camera citations, resulting in refunds and debt relief."
        ),
        "source_url": "https://www.illinoispolicy.org/chicago-to-reach-38m-settlement-over-red-light-camera-tickets/",
    },
    {
        "agency_slug": "evanston-il-pd",
        "state": "IL",
        "city": "Evanston",
        "lat": 42.0451,
        "lon": -87.6877,
        "record_type": "foia_response",
        "title": "MuckRock Release: Evanston PD Flock Contract, Sharing Agreements & Audit Logs",
        "outcome_summary": (
            "Completed MuckRock FOIA release (#216472) containing Evanston Police Department "
            "Flock Safety camera contract, external data-sharing agreements, and audit logs."
        ),
        "source_url": "https://www.muckrock.com/foi/evanston/flock-safety-camera-contract-data-sharing-agreements-audit-logs-216472/",
    },
]


def main() -> None:
    db_url = os.environ["DATABASE_URL"]
    if db_url.startswith("postgres://"):
        db_url = db_url.replace("postgres://", "postgresql://", 1)

    conn = psycopg2.connect(db_url)
    inserted = 0
    skipped = 0
    try:
        with conn.cursor() as cur:
            for rec in SEED_RECORDS:
                cur.execute(
                    """
                    SELECT 1
                    FROM camera_evidence_submissions
                    WHERE title = %s
                       OR (source_url IS NOT NULL AND source_url = %s)
                    LIMIT 1
                    """,
                    (rec["title"], rec["source_url"]),
                )
                if cur.fetchone():
                    skipped += 1
                    continue
                cur.execute(
                    """
                    INSERT INTO camera_evidence_submissions (
                        agency_slug, state, city, lat, lon,
                        record_type, title, outcome_summary, source_url,
                        status, submitter_hash
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, 'approved', %s)
                    """,
                    (
                        rec["agency_slug"],
                        rec["state"],
                        rec["city"],
                        rec["lat"],
                        rec["lon"],
                        rec["record_type"],
                        rec["title"],
                        rec["outcome_summary"],
                        rec["source_url"],
                        SUBMITTER_HASH,
                    ),
                )
                inserted += 1
        conn.commit()
    finally:
        conn.close()

    print(f"Evidence Vault seed complete: inserted={inserted}, skipped_existing={skipped}, total_catalog={len(SEED_RECORDS)}")


if __name__ == "__main__":
    main()
