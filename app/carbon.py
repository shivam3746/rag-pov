import csv
import io
from datetime import date
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import RedirectResponse, Response
from psycopg.errors import UniqueViolation
from pydantic import AfterValidator, BaseModel, Field, HttpUrl, StringConstraints

from app.aws import client
from app.config import get_settings
from app.db import audit, get_db_connection
from app.demo_context import Principal, principal

router = APIRouter(prefix="/api/carbon", tags=["carbon inventory"])

# ISO 3166-1 alpha-2 assignments plus XK, the Eurostat code for Kosovo.
COUNTRY_CODES = tuple("""
AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG
BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI
CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH
ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ
GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT
JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS
LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU
MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG
PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG
SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK
TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU
WF WS XK YE YT ZA ZM ZW
""".split())

def country_code(value: str) -> str:
    code = value.upper()
    if code not in COUNTRY_CODES:
        raise ValueError("Choose a listed country or territory.")
    return code


Country = Annotated[str, AfterValidator(country_code)]
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
Region = Annotated[str, StringConstraints(strip_whitespace=True, max_length=160)]
Year = Annotated[int, Field(ge=1900, le=2200)]
Actor = Annotated[Principal, Depends(principal)]


class FirmInput(BaseModel):
    name: Label
    registration_country: Country


class SiteInput(BaseModel):
    name: Label
    country: Country
    region: Region = ""


class ObligationInput(BaseModel):
    jurisdiction: Label
    framework: Label
    reporting_year: Year


class FactorInput(BaseModel):
    country: Country
    region: Region = ""
    factor_year: Year
    kg_co2e_per_kwh: Decimal = Field(ge=0, max_digits=18, decimal_places=10)
    source_title: Label
    source_url: HttpUrl
    source_version: Label


def month_start(value: date) -> date:
    if value.day != 1 or not 1900 <= value.year <= 2200:
        raise ValueError("Use the first day of the reporting month.")
    return value


class ReadingInput(BaseModel):
    site_id: UUID
    factor_id: UUID
    evidence_id: UUID
    evidence_page: int = Field(ge=1, le=100_000)
    meter: Label
    period: Annotated[date, AfterValidator(month_start)]
    kwh: Decimal = Field(ge=0, max_digits=18, decimal_places=6)


class DecisionInput(BaseModel):
    approve: bool


def firm_for(conn, firm_id: UUID, actor: Principal):
    firm = conn.execute(
        "SELECT id, name, registration_country FROM carbon_firms WHERE id=%s AND tenant_id=%s",
        (firm_id, actor.tenant),
    ).fetchone()
    if firm is None:
        raise HTTPException(404, "Firm not found.")
    return firm


def require_admin(actor: Principal):
    if not actor.admin:
        raise HTTPException(403, "Reviewer access required.")


def inventory_rows(conn, firm_id: UUID, year: int):
    return conn.execute("""
        SELECT a.id, a.site_id, s.name AS site, s.country, s.region, a.meter, a.period,
               a.kwh::text AS kwh, a.status, a.reviewer, a.reviewed_at,
               f.kg_co2e_per_kwh::text AS factor, f.factor_year,
               f.country AS factor_country, f.region AS factor_region,
               f.source_title, f.source_version, f.source_url,
               a.evidence_id, a.evidence_page, d.title AS evidence_title,
               CASE WHEN a.status='approved'
                 THEN round(a.kwh * f.kg_co2e_per_kwh / 1000, 9)::text END AS tco2e
        FROM carbon_electricity a
        JOIN carbon_sites s ON s.id=a.site_id
        JOIN carbon_factors f ON f.id=a.factor_id
        JOIN documents d ON d.id=a.evidence_id
        WHERE a.firm_id=%s AND a.period >= %s AND a.period < %s
        ORDER BY a.period DESC, s.name, a.meter, a.created_at DESC
    """, (firm_id, date(year, 1, 1), date(year + 1, 1, 1))).fetchall()


@router.get("/firms")
def list_firms(actor: Actor):
    with get_db_connection() as conn:
        firms = conn.execute("""
            SELECT id, name, registration_country FROM carbon_firms
            WHERE tenant_id=%s ORDER BY name, registration_country
        """, (actor.tenant,)).fetchall()
    return {"firms": firms, "country_codes": COUNTRY_CODES}


@router.post("/firms", status_code=201)
def add_firm(body: FirmInput, actor: Actor):
    try:
        with get_db_connection() as conn:
            firm = conn.execute("""
                INSERT INTO carbon_firms(tenant_id, name, registration_country) VALUES (%s,%s,%s)
                RETURNING id, name, registration_country
            """, (actor.tenant, body.name, body.registration_country)).fetchone()
            audit(conn, actor.subject, actor.tenant, "carbon_firm_created", {"firm_id": str(firm["id"])})
    except UniqueViolation as exc:
        raise HTTPException(409, "A firm with this name and country already exists.") from exc
    return firm


@router.get("/firms/{firm_id}")
def inventory(firm_id: UUID, actor: Actor, year: Annotated[int, Query(ge=1900, le=2200)]):
    with get_db_connection() as conn:
        firm = firm_for(conn, firm_id, actor)
        sites = conn.execute(
            "SELECT id, name, country, region FROM carbon_sites WHERE firm_id=%s ORDER BY name",
            (firm_id,),
        ).fetchall()
        obligations = conn.execute("""
            SELECT id, jurisdiction, framework, reporting_year FROM carbon_obligations
            WHERE firm_id=%s AND reporting_year=%s ORDER BY jurisdiction, framework
        """, (firm_id, year)).fetchall()
        factors = conn.execute("""
            SELECT id, country, region, factor_year, kg_co2e_per_kwh::text AS kg_co2e_per_kwh,
                   source_title, source_url, source_version
            FROM carbon_factors WHERE firm_id=%s ORDER BY factor_year DESC, country, source_title
        """, (firm_id,)).fetchall()
        documents = conn.execute("""
            SELECT d.id, d.title FROM documents d LEFT JOIN carbon_evidence e ON e.document_id=d.id
            WHERE d.tenant_id=%s AND d.status='ready'
              AND (d.allowed_groups && %s::text[] OR d.owner_sub=%s)
              AND (e.firm_id IS NULL OR e.firm_id=%s)
            ORDER BY d.created_at DESC LIMIT 100
        """, (actor.tenant, list(actor.groups), actor.subject, firm_id)).fetchall()
        readings = inventory_rows(conn, firm_id, year)

    approved = [row for row in readings if row["status"] == "approved"]
    today = date.today()
    closed = 12 if year < today.year else today.month - 1 if year == today.year else 0
    months = {site["id"]: set() for site in sites}
    for row in approved:
        months[row["site_id"]].add(row["period"].month)
    return {
        "firm": firm, "sites": sites, "obligations": obligations, "factors": factors,
        "documents": documents, "readings": readings, "reviewer": actor.admin, "closed_months": closed,
        "summary": {
            "kwh": str(sum((Decimal(row["kwh"]) for row in approved), Decimal(0))),
            "tco2e": str(sum((Decimal(row["tco2e"]) for row in approved), Decimal(0))),
            "approved": len(approved),
            "pending": sum(row["status"] == "pending" for row in readings),
        },
        "coverage": [{
            "site_id": site["id"],
            "months_without_approved_reading": sorted(set(range(1, closed + 1)) - months[site["id"]]),
        } for site in sites],
    }


@router.post("/firms/{firm_id}/sites", status_code=201)
def add_site(firm_id: UUID, body: SiteInput, actor: Actor):
    try:
        with get_db_connection() as conn:
            firm_for(conn, firm_id, actor)
            return conn.execute("""
                INSERT INTO carbon_sites(firm_id, name, country, region) VALUES (%s,%s,%s,%s)
                RETURNING id, name, country, region
            """, (firm_id, body.name, body.country, body.region)).fetchone()
    except UniqueViolation as exc:
        raise HTTPException(409, "A site with this name already exists for this firm.") from exc


@router.post("/firms/{firm_id}/obligations", status_code=201)
def add_obligation(firm_id: UUID, body: ObligationInput, actor: Actor):
    try:
        with get_db_connection() as conn:
            firm_for(conn, firm_id, actor)
            return conn.execute("""
                INSERT INTO carbon_obligations(firm_id, jurisdiction, framework, reporting_year)
                VALUES (%s,%s,%s,%s) RETURNING id
            """, (firm_id, body.jurisdiction, body.framework, body.reporting_year)).fetchone()
    except UniqueViolation as exc:
        raise HTTPException(409, "This reporting obligation is already recorded for the year.") from exc


@router.post("/firms/{firm_id}/factors", status_code=201)
def register_factor(firm_id: UUID, body: FactorInput, actor: Actor):
    require_admin(actor)
    try:
        with get_db_connection() as conn:
            firm_for(conn, firm_id, actor)
            factor = conn.execute("""
                INSERT INTO carbon_factors(firm_id, country, region, factor_year, kg_co2e_per_kwh,
                                           source_title, source_url, source_version)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id
            """, (firm_id, body.country, body.region, body.factor_year, body.kg_co2e_per_kwh,
                  body.source_title, str(body.source_url), body.source_version)).fetchone()
            audit(conn, actor.subject, actor.tenant, "carbon_factor_registered",
                  {"firm_id": str(firm_id), "factor_id": str(factor["id"])})
    except UniqueViolation as exc:
        raise HTTPException(409, "This factor source and version are already registered for the location and year.") from exc
    return factor


@router.post("/firms/{firm_id}/readings", status_code=201)
def submit_reading(firm_id: UUID, body: ReadingInput, actor: Actor):
    try:
        with get_db_connection() as conn:
            firm_for(conn, firm_id, actor)
            match = conn.execute("""
                SELECT s.country AS site_country, s.region AS site_region,
                       f.country AS factor_country, f.region AS factor_region, f.factor_year
                FROM carbon_sites s JOIN carbon_factors f ON f.firm_id=s.firm_id
                WHERE s.firm_id=%s AND s.id=%s AND f.id=%s
            """, (firm_id, body.site_id, body.factor_id)).fetchone()
            if match is None:
                raise HTTPException(400, "Choose a site and factor belonging to this firm.")
            if match["site_country"] != match["factor_country"] or (
                match["factor_region"] and match["site_region"].casefold() != match["factor_region"].casefold()
            ):
                raise HTTPException(400, "The factor geography must match the site.")
            if match["factor_year"] > body.period.year:
                raise HTTPException(400, "The factor year cannot be later than the activity year.")

            evidence = conn.execute("""
                SELECT id FROM documents WHERE id=%s AND tenant_id=%s AND status='ready'
                AND (allowed_groups && %s::text[] OR owner_sub=%s)
            """, (body.evidence_id, actor.tenant, list(actor.groups), actor.subject)).fetchone()
            if evidence is None:
                raise HTTPException(400, "Choose a ready evidence document you can access.")
            conn.execute("""
                INSERT INTO carbon_evidence(document_id, firm_id) VALUES (%s,%s)
                ON CONFLICT (document_id) DO NOTHING
            """, (body.evidence_id, firm_id))
            owner = conn.execute("SELECT firm_id FROM carbon_evidence WHERE document_id=%s",
                                 (body.evidence_id,)).fetchone()
            if owner["firm_id"] != firm_id:
                raise HTTPException(409, "This evidence is already associated with another firm.")
            reading = conn.execute("""
                INSERT INTO carbon_electricity(firm_id,site_id,factor_id,evidence_id,evidence_page,meter,period,kwh)
                VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id, status
            """, (firm_id, body.site_id, body.factor_id, body.evidence_id, body.evidence_page,
                  body.meter, body.period, body.kwh)).fetchone()
            audit(conn, actor.subject, actor.tenant, "carbon_reading_submitted",
                  {"firm_id": str(firm_id), "reading_id": str(reading["id"])})
    except UniqueViolation as exc:
        raise HTTPException(409, "This meter already has a pending or approved reading for the site and month.") from exc
    return reading


@router.post("/firms/{firm_id}/readings/{reading_id}/decision")
def review_reading(firm_id: UUID, reading_id: UUID, body: DecisionInput, actor: Actor):
    require_admin(actor)
    status = "approved" if body.approve else "rejected"
    with get_db_connection() as conn:
        firm_for(conn, firm_id, actor)
        reading = conn.execute("""
            UPDATE carbon_electricity SET status=%s, reviewer=%s, reviewed_at=now()
            WHERE firm_id=%s AND id=%s AND status='pending' RETURNING id, status
        """, (status, actor.subject, firm_id, reading_id)).fetchone()
        if reading is None:
            raise HTTPException(409, "This reading is no longer awaiting review.")
        audit(conn, actor.subject, actor.tenant, "carbon_reading_reviewed",
              {"firm_id": str(firm_id), "reading_id": str(reading_id), "status": status})
    return reading


@router.get("/firms/{firm_id}/evidence/{document_id}")
def open_evidence(firm_id: UUID, document_id: UUID, actor: Actor,
                  page: Annotated[int, Query(ge=1, le=100_000)] = 1):
    with get_db_connection() as conn:
        firm_for(conn, firm_id, actor)
        document = conn.execute("""
            SELECT d.s3_key FROM carbon_evidence e JOIN documents d ON d.id=e.document_id
            WHERE e.firm_id=%s AND d.id=%s AND d.tenant_id=%s
              AND (d.allowed_groups && %s::text[] OR d.owner_sub=%s)
        """, (firm_id, document_id, actor.tenant, list(actor.groups), actor.subject)).fetchone()
    if document is None:
        raise HTTPException(404, "Evidence not found.")
    key = document["s3_key"]
    params = {"Bucket": get_settings().s3_bucket_name, "Key": key}
    if key.lower().endswith(".pdf"):
        params["ResponseContentType"] = "application/pdf"
    url = client("s3").generate_presigned_url("get_object", Params=params, ExpiresIn=120)
    return RedirectResponse(f"{url}#page={page}", headers={"Cache-Control": "no-store"})


def csv_text(value: str) -> str:
    # Spreadsheet applications may execute cells that start with formula syntax.
    return "'" + value if value.lstrip().startswith(("=", "+", "-", "@")) else value


@router.get("/firms/{firm_id}/export")
def export_inventory(firm_id: UUID, actor: Actor, year: Annotated[int, Query(ge=1900, le=2200)]):
    with get_db_connection() as conn:
        firm = firm_for(conn, firm_id, actor)
        rows = inventory_rows(conn, firm_id, year)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(("firm", "registration_country", "site", "country", "region", "meter", "month",
                     "scope_2_method", "kwh", "kg_co2e_per_kwh", "tco2e", "factor_year", "factor_country",
                     "factor_region", "factor_source", "factor_version", "factor_url", "evidence_id",
                     "evidence_title", "evidence_page", "reviewer", "reviewed_at"))
    for row in rows:
        if row["status"] != "approved":
            continue
        writer.writerow((csv_text(firm["name"]), firm["registration_country"], csv_text(row["site"]),
                         row["country"], csv_text(row["region"]), csv_text(row["meter"]),
                         row["period"].isoformat()[:7], "location-based", row["kwh"], row["factor"],
                         row["tco2e"], row["factor_year"], row["factor_country"],
                         csv_text(row["factor_region"]), csv_text(row["source_title"]),
                         csv_text(row["source_version"]), row["source_url"], row["evidence_id"],
                         csv_text(row["evidence_title"]), row["evidence_page"],
                         csv_text(row["reviewer"]), row["reviewed_at"].isoformat()))
    return Response(output.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="scope2-{firm_id}-{year}.csv"'})
