import json
import math
import urllib.parse
import urllib.request

OPENWATERS_VESSELS_URL = "https://ais.openwaters.io/v1/vessels"
USER_AGENT = "NavCoPilot/1.2 (https://navcopilot-jldapps.vercel.app)"


def _haversine_nm(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r_km = 6371.0
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(dlon / 2) ** 2
    )
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return (r_km * c) / 1.852


class AisSnapshotClient:
    def query(self, lat: float, lon: float, radius_nm: float = 15.0) -> dict:
        # Conversion du rayon (NM) en bounding box (1 deg lat ~ 60 NM)
        d_lat = max(0.15, radius_nm / 60.0)
        cos_lat = max(0.2, abs(math.cos(math.radians(lat))))
        d_lon = max(0.15, radius_nm / (60.0 * cos_lat))

        bbox = (
            f"{lat - d_lat:.4f},{lon - d_lon:.4f},"
            f"{lat + d_lat:.4f},{lon + d_lon:.4f}"
        )
        params = urllib.parse.urlencode({"bbox": bbox, "max_age": "30m"})
        url = f"{OPENWATERS_VESSELS_URL}?{params}"

        try:
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": USER_AGENT,
                    "Accept": "application/json",
                },
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except Exception as exc:
            return {
                "ok": False,
                "error": f"Erreur Open Waters AIS : {exc}",
                "vessels": [],
            }

        features = data.get("features") or []
        results = []
        for feat in features:
            geom = feat.get("geometry") or {}
            coords = geom.get("coordinates") or []
            if len(coords) < 2:
                continue
            v_lon = float(coords[0])
            v_lat = float(coords[1])
            dist = _haversine_nm(lat, lon, v_lat, v_lon)
            if dist > radius_nm:
                continue

            vessel = _parse_vessel_feature(feat, dist_nm=dist)
            if vessel is not None:
                results.append(vessel)

        results.sort(key=lambda x: x["dist_nm"])
        return {
            "ok": True,
            "count": len(results),
            "radius_nm": radius_nm,
            "vessels": results[:200],
        }

    def query_vessel(self, mmsi: str) -> dict:
        clean = "".join(ch for ch in str(mmsi) if ch.isdigit())
        if len(clean) < 7:
            return {"ok": False, "error": "MMSI invalide"}
        url = f"{OPENWATERS_VESSELS_URL}/{clean}"
        try:
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": USER_AGENT,
                    "Accept": "application/json",
                },
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                feat = json.loads(resp.read().decode("utf-8"))
        except Exception as exc:
            return {"ok": False, "error": f"Navire introuvable : {exc}"}

        vessel = _parse_vessel_feature(feat)
        if vessel is None:
            return {"ok": False, "error": "Position AIS indisponible pour ce MMSI"}
        return {"ok": True, "vessel": vessel}

    def query_track(self, mmsi: str) -> dict:
        clean = "".join(ch for ch in str(mmsi) if ch.isdigit())
        if not clean:
            return {"ok": False, "error": "MMSI invalide", "points": []}
        url = f"{OPENWATERS_VESSELS_URL}/{clean}/track"
        try:
            req = urllib.request.Request(
                url,
                headers={
                    "User-Agent": USER_AGENT,
                    "Accept": "application/json",
                },
            )
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except Exception as exc:
            return {"ok": False, "error": f"Erreur trace AIS : {exc}", "points": []}

        coords = (data.get("geometry") or {}).get("coordinates") or []
        points = [
            {"lat": float(c[1]), "lon": float(c[0])}
            for c in coords
            if isinstance(c, list) and len(c) >= 2
        ]
        return {"ok": True, "mmsi": clean, "count": len(points), "points": points}


def _map_nav_status(code: int) -> str:
    return {
        0: "En route au moteur",
        1: "Au mouillage",
        2: "Non maître de sa manœuvre",
        3: "Capacité de manœuvre restreinte",
        4: "Contraint par son tirant d'eau",
        5: "Amarré",
        6: "Échoué",
        7: "En pêche",
        8: "En route à la voile",
        11: "Remorquage en cours",
        12: "Poussage / remorquage",
        14: "AIS-SART (détresse)",
        15: "Non défini",
    }.get(code, f"Statut {code}")


def _map_ship_type(code: int) -> str:
    if code == 30:
        return "Pêche"
    if 31 <= code <= 32 or code == 52:
        return "Remorqueur"
    if code == 36:
        return "Voilier"
    if code == 37:
        return "Plaisance"
    if 40 <= code <= 49:
        return "Navire rapide"
    if 50 <= code <= 59:
        return "Service / Secours"
    if 60 <= code <= 69:
        return "Passagers"
    if 70 <= code <= 79:
        return "Cargo"
    if 80 <= code <= 89:
        return "Pétrolier / Tanker"
    return "Navire AIS"


def _parse_vessel_feature(feat: dict, dist_nm: float | None = None) -> dict | None:
    geom = feat.get("geometry") or {}
    coords = geom.get("coordinates") or []
    if len(coords) < 2:
        return None
    v_lon = float(coords[0])
    v_lat = float(coords[1])

    props = feat.get("properties") or {}
    mmsi = str(props.get("mmsi") or feat.get("id") or "").strip()
    if not mmsi:
        return None
    name = (props.get("name") or "").strip() or f"MMSI {mmsi}"
    sog = props.get("sog")
    cog = props.get("cog")
    raw_type = props.get("type")
    ship_type = _map_ship_type(int(raw_type)) if raw_type is not None else "Navire AIS"

    raw_status = props.get("nav_status")
    nav_status = (
        _map_nav_status(int(raw_status))
        if raw_status is not None
        else None
    )

    out = {
        "mmsi": mmsi,
        "name": name,
        "type": ship_type,
        "lat": v_lat,
        "lon": v_lon,
        "sog": round(float(sog), 1) if sog is not None else 0.0,
        "cog": round(float(cog), 1) if (cog is not None and float(cog) < 360.0) else 0.0,
        "destination": (props.get("destination") or "").strip(),
        "eta": (props.get("eta") or "").strip(),
        "flag": (props.get("flag") or "").strip(),
        "imo": props.get("imo"),
        "callsign": (props.get("callsign") or "").strip(),
        "length": props.get("length"),
        "beam": props.get("beam"),
        "draught": props.get("draught"),
        "nav_status": nav_status or "",
        "seen": (props.get("seen") or "").strip(),
    }
    if dist_nm is not None:
        out["dist_nm"] = round(dist_nm, 2)
    return out


ais_cache = AisSnapshotClient()
