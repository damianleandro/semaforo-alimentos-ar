#!/usr/bin/env python3
"""
Daily price & product scraper for Semáforo de Alimentos AR.

Compliant, polite, zero-fabrication daily sync:
1. Checks `robots.txt` on Jumbo AR & Carrefour AR before requesting VTEX APIs.
2. Fetches current selling prices (`commertialOffer.Price`) and core metadata
   for key Argentine food categories (bounded daily budget, throttled >= 0.7s).
   Filters out bogus `Price` / `ListPrice` outliers (e.g. cents glitches).
3. Checks SEPA / Precios Claros CKAN metadata (`datos.produccion.gob.ar`, CC BY 4.0)
   for the latest official daily dataset release.
4. Checks Open Food Facts daily delta index (`static.openfoodfacts.org/data/delta/index.txt`,
   ODbL/DbCL) to record the latest incremental food data export.
5. Writes compact, git-friendly JSON snapshots:
   - data/daily_prices_snapshot.json
   - data/daily_scrape_status.json

Python 3.12 stdlib only (no external pip dependencies needed).
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import statistics
import time
import urllib.error
import urllib.request
import urllib.robotparser
from pathlib import Path
from typing import Any

USER_AGENT = "SemaforoAlimentosAR/1.3 (+https://github.com/damianleandro/semaforo-alimentos-ar)"
SEPA_CKAN_URL = "https://datos.produccion.gob.ar/api/3/action/package_show?id=sepa-precios"
OFF_DELTA_INDEX_URL = "https://static.openfoodfacts.org/data/delta/index.txt"

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_PRICES_PATH = REPO_ROOT / "data" / "daily_prices_snapshot.json"
DEFAULT_STATUS_PATH = REPO_ROOT / "data" / "daily_scrape_status.json"

MIN_SANE_ARS = 50.0
MAX_SANE_ARS = 500000.0

# Core Argentine food categories for daily reference price sampling (small, respectful footprint)
RETAIL_TARGETS = {
    "daily": {
        "jumbo": {
            "label": "Jumbo AR",
            "base": "https://www.jumbo.com.ar",
            "categories": [
                ("1", "Almacén"),
                ("2", "Bebidas"),
                ("3", "Lácteos"),
                ("4", "Panadería y Pastelería"),
            ],
            "pages_per_cat": 3,
            "page_size": 50,
        },
        "carrefour": {
            "label": "Carrefour AR",
            "base": "https://www.carrefour.com.ar",
            "categories": [
                ("161", "Almacén"),
                ("162", "Desayuno y merienda"),
                ("163", "Bebidas"),
                ("164", "Lácteos y frescos"),
            ],
            "pages_per_cat": 3,
            "page_size": 50,
        },
    },
    "quick": {
        "jumbo": {
            "label": "Jumbo AR",
            "base": "https://www.jumbo.com.ar",
            "categories": [("1", "Almacén"), ("2", "Bebidas")],
            "pages_per_cat": 1,
            "page_size": 25,
        },
        "carrefour": {
            "label": "Carrefour AR",
            "base": "https://www.carrefour.com.ar",
            "categories": [("161", "Almacén"), ("163", "Bebidas")],
            "pages_per_cat": 1,
            "page_size": 25,
        },
    },
}


def validate_gtin(raw: Any) -> str | None:
    if raw is None:
        return None
    code = re.sub(r"\D", "", str(raw))
    if len(code) not in (8, 12, 13, 14) or set(code) == {"0"}:
        return None
    digits = [int(ch) for ch in code]
    check = digits[-1]
    total = 0
    for pos, d in enumerate(reversed(digits[:-1])):
        total += d * (3 if pos % 2 == 0 else 1)
    expected = (10 - (total % 10)) % 10
    return code if check == expected else None


def check_robots_allowed(base_url: str, path: str = "/api/catalog_system/pub/products/search") -> bool:
    robots_url = f"{base_url.rstrip('/')}/robots.txt"
    rp = urllib.robotparser.RobotFileParser()
    try:
        req = urllib.request.Request(robots_url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=12) as resp:
            text = resp.read().decode("utf-8", errors="ignore")
        rp.parse(text.splitlines())
        return rp.can_fetch(USER_AGENT, f"{base_url.rstrip('/')}{path}")
    except Exception:
        # Fail conservative if unreachable? VTEX robots check already verified during M3,
        # but record skip transparently when robots.txt cannot be fetched.
        return False


def fetch_json(url: str, timeout: int = 20) -> Any:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def fetch_text(url: str, timeout: int = 15) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def parse_sane_price(offer: dict[str, Any]) -> tuple[float | None, float | None]:
    avail = offer.get("AvailableQuantity")
    if avail is not None:
        try:
            if float(avail) <= 0:
                return None, None
        except (TypeError, ValueError):
            pass

    raw_price = offer.get("Price")
    try:
        price = float(raw_price)
    except (TypeError, ValueError):
        return None, None

    if not (MIN_SANE_ARS <= price <= MAX_SANE_ARS):
        return None, None

    price = round(price, 2)
    list_price: float | None = None
    raw_list = offer.get("ListPrice")
    if raw_list is not None:
        try:
            lp = float(raw_list)
            # Guard against VTEX glitches (e.g. Jumbo ListPrice 355372 for a $4300 pack)
            if price < lp <= price * 2.5:
                list_price = round(lp, 2)
        except (TypeError, ValueError):
            list_price = None

    return price, list_price


def scrape_vtex_chain(
    chain_key: str,
    cfg: dict[str, Any],
    today: str,
    delay_s: float,
    price_map: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    base = cfg["base"]
    label = cfg["label"]
    stats = {
        "cadena": label,
        "robots_allowed": False,
        "requests": 0,
        "products_seen": 0,
        "prices_captured": 0,
        "prices_rejected_glitch": 0,
        "errors": [],
    }

    if not check_robots_allowed(base):
        stats["errors"].append("robots.txt no permitió acceso o no respondió")
        return stats

    stats["robots_allowed"] = True

    for cat_id, cat_name in cfg["categories"]:
        for page in range(cfg["pages_per_cat"]):
            start = page * cfg["page_size"]
            end = start + cfg["page_size"] - 1
            url = (
                f"{base}/api/catalog_system/pub/products/search"
                f"?fq=C:/{cat_id}/&_from={start}&_to={end}"
            )
            try:
                if stats["requests"] > 0:
                    time.sleep(delay_s)
                data = fetch_json(url, timeout=22)
                stats["requests"] += 1
            except urllib.error.HTTPError as exc:
                stats["errors"].append(f"{cat_name} p{page+1}: HTTP {exc.code}")
                if exc.code in (403, 429):
                    return stats
                continue
            except Exception as exc:
                stats["errors"].append(f"{cat_name} p{page+1}: {exc.__class__.__name__}")
                continue

            if not isinstance(data, list) or not data:
                break

            for p in data:
                stats["products_seen"] += 1
                items = p.get("items") or []
                if not items:
                    continue
                item = items[0]
                raw_ean = item.get("ean")
                if not raw_ean and isinstance(p.get("EAN"), list) and p["EAN"]:
                    raw_ean = p["EAN"][0]
                ean = validate_gtin(raw_ean)
                if not ean:
                    continue

                sellers = item.get("sellers") or []
                if not sellers:
                    continue
                offer = sellers[0].get("commertialOffer") or {}
                price, list_price = parse_sane_price(offer)
                if price is None:
                    if offer.get("Price") is not None:
                        stats["prices_rejected_glitch"] += 1
                    continue

                nombre = str(p.get("productName") or "").strip()[:180]
                marca = str(p.get("brand") or "").strip()[:100]
                if not nombre:
                    continue

                entry = price_map.setdefault(
                    ean,
                    {
                        "codigo_barras": ean,
                        "nombre_producto": nombre,
                        "marca": marca,
                        "ofertas": [],
                    },
                )
                # Replace same-chain offer with latest reading
                entry["ofertas"] = [o for o in entry["ofertas"] if o.get("cadena") != label]
                entry["ofertas"].append(
                    {
                        "cadena": label,
                        "precio_ars": price,
                        "precio_lista_ars": list_price,
                        "fecha": today,
                        "fuente": f"{chain_key}_vtex",
                    }
                )
                stats["prices_captured"] += 1

    return stats


def check_sepa_metadata() -> dict[str, Any]:
    try:
        data = fetch_json(SEPA_CKAN_URL, timeout=15)
        resources = ((data or {}).get("result") or {}).get("resources") or []
        latest = None
        for r in resources:
            mod = str(r.get("last_modified") or r.get("created") or "")
            name = str(r.get("name") or "")
            if ".zip" in str(r.get("url") or "").lower() or "sepa" in name.lower():
                if latest is None or mod > latest["last_modified"]:
                    latest = {
                        "name": name[:120],
                        "last_modified": mod[:32],
                        "url": str(r.get("url") or "")[:300],
                    }
        return {"ok": True, "resources_count": len(resources), "latest": latest}
    except Exception as exc:
        return {"ok": False, "error": f"{exc.__class__.__name__}: {exc}"}


def check_off_delta_index() -> dict[str, Any]:
    try:
        txt = fetch_text(OFF_DELTA_INDEX_URL, timeout=15)
        lines = [ln.strip() for ln in txt.splitlines() if ln.strip()]
        return {
            "ok": True,
            "available_deltas": len(lines),
            "latest_delta": lines[-1] if lines else None,
        }
    except Exception as exc:
        return {"ok": False, "error": f"{exc.__class__.__name__}: {exc}"}


def load_existing_snapshot(path: Path, today: str, max_age_days: int = 7) -> dict[str, dict[str, Any]]:
    if not path.exists():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        items = raw.get("items") or {}
        cutoff = (dt.date.fromisoformat(today) - dt.timedelta(days=max_age_days)).isoformat()
        cleaned: dict[str, dict[str, Any]] = {}
        for ean, info in items.items():
            ofertas = [o for o in (info.get("ofertas") or []) if str(o.get("fecha") or "") >= cutoff]
            if ofertas:
                cleaned[ean] = {
                    "codigo_barras": ean,
                    "nombre_producto": str(info.get("nombre_producto") or "")[:180],
                    "marca": str(info.get("marca") or "")[:100],
                    "ofertas": ofertas,
                }
        return cleaned
    except Exception:
        return {}


def finalize_snapshot_items(price_map: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for ean in sorted(price_map.keys()):
        entry = price_map[ean]
        ofertas = sorted(entry["ofertas"], key=lambda o: (o["precio_ars"], o["cadena"]))
        if not ofertas:
            continue
        prices = [float(o["precio_ars"]) for o in ofertas]
        median_price = round(statistics.median(prices), 2)
        best = ofertas[0]
        out[ean] = {
            "codigo_barras": ean,
            "nombre_producto": entry["nombre_producto"],
            "marca": entry["marca"],
            "precio_ars": median_price if len(prices) > 1 else best["precio_ars"],
            "min_ars": round(min(prices), 2),
            "max_ars": round(max(prices), 2),
            "cadena": best["cadena"] if len(ofertas) == 1 else f"{best['cadena']} (y {len(ofertas)-1} más)",
            "fecha": max(str(o["fecha"]) for o in ofertas),
            "fuente": best["fuente"],
            "ofertas": ofertas,
        }
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="Daily price & product scraper for Semáforo de Alimentos AR")
    parser.add_argument("--mode", choices=("daily", "quick"), default="daily")
    parser.add_argument("--delay", type=float, default=0.75, help="Delay between VTEX requests in seconds")
    parser.add_argument("--prices-out", type=Path, default=DEFAULT_PRICES_PATH)
    parser.add_argument("--status-out", type=Path, default=DEFAULT_STATUS_PATH)
    parser.add_argument("--fresh", action="store_true", help="Ignore previous snapshot instead of merging fresh offers")
    args = parser.parse_args()

    started_at = dt.datetime.now(dt.timezone.utc).isoformat()
    today = started_at[:10]
    targets = RETAIL_TARGETS[args.mode]

    price_map = {} if args.fresh else load_existing_snapshot(args.prices_out, today, max_age_days=7)

    chain_stats: dict[str, Any] = {}
    for chain_key, cfg in targets.items():
        chain_stats[chain_key] = scrape_vtex_chain(
            chain_key=chain_key,
            cfg=cfg,
            today=today,
            delay_s=max(0.5, args.delay),
            price_map=price_map,
        )

    sepa_meta = check_sepa_metadata()
    off_meta = check_off_delta_index()

    final_items = finalize_snapshot_items(price_map)
    finished_at = dt.datetime.now(dt.timezone.utc).isoformat()

    args.prices_out.parent.mkdir(parents=True, exist_ok=True)
    args.status_out.parent.mkdir(parents=True, exist_ok=True)

    snapshot_payload = {
        "updated_at": finished_at,
        "date": today,
        "currency": "ARS",
        "mode": args.mode,
        "count": len(final_items),
        "attribution": "Precios de referencia diarios (Jumbo AR / Carrefour AR VTEX). Sujetos a sucursal y promociones.",
        "items": final_items,
    }
    args.prices_out.write_text(json.dumps(snapshot_payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    status_payload = {
        "started_at": started_at,
        "finished_at": finished_at,
        "date": today,
        "mode": args.mode,
        "total_priced_barcodes": len(final_items),
        "chains": chain_stats,
        "sepa_precios_claros": sepa_meta,
        "open_food_facts_deltas": off_meta,
    }
    args.status_out.write_text(json.dumps(status_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(json.dumps(status_payload, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
