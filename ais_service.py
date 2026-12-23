import json
import math
import re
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
    def __init__(self) -> None:
        self._photo_cache: dict[str, dict] = {}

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

    def query_photo(
        self, imo: str = "", mmsi: str = "", name: str = "", ship_type: str = ""
    ) -> dict:
        clean_imo = "".join(ch for ch in str(imo or "") if ch.isdigit())
        st = (ship_type or "").strip().lower()
        # Ignorer les petits voiliers/plaisance sans IMO ; autoriser grands yachts/voiliers avec IMO (ex: Venus, Belem)
        if st in ("voilier", "plaisance") and not clean_imo:
            return {"ok": True, "url": None, "source": None}
        clean_mmsi = "".join(ch for ch in str(mmsi or "") if ch.isdigit())
        if clean_mmsi == "227000000":
            clean_mmsi = ""
        clean_name = " ".join(str(name or "").split())
        if (
            not clean_imo
            and not clean_mmsi
            and (not clean_name or clean_name.upper().startswith("MMSI "))
        ):
            return {"ok": True, "url": None, "source": None}

        cache_key = f"{clean_imo}|{clean_mmsi}|{clean_name.upper()}"
        if cache_key in self._photo_cache:
            return self._photo_cache[cache_key]

        result = self._resolve_commercial_photo(clean_imo, clean_mmsi, clean_name)
        if len(self._photo_cache) > 500:
            self._photo_cache.clear()
        self._photo_cache[cache_key] = result
        return result

    def _resolve_commercial_photo(self, imo: str, mmsi: str, name: str) -> dict:
        # 1. Wikimedia Commons par IMO (en priorisant le nom actuel du navire)
        wm_imo_fallback = None
        if imo:
            wm_url, name_matched = _search_wikimedia_by_imo(imo, name)
            if wm_url and name_matched:
                return {"ok": True, "url": wm_url, "source": "Wikimedia Commons (IMO)"}
            wm_imo_fallback = wm_url

        # 2. Wikimedia Commons par préfixe de fichier (ex: File:VN_Rebel_...)
        if name:
            wm_prefix_url = _search_wikimedia_by_prefix(name)
            if wm_prefix_url:
                return {"ok": True, "url": wm_prefix_url, "source": "Wikimedia Commons"}

        # 3. VesselFinder par IMO puis par MMSI (photos vérifiées de navires)
        for ident, label in ((imo, "IMO"), (mmsi, "MMSI")):
            if ident:
                vf_url = _search_vesselfinder_photo(ident)
                if vf_url:
                    return {"ok": True, "url": vf_url, "source": f"VesselFinder ({label})"}

        # 4. Repli Wikimedia IMO même si le navire a été renommé
        if wm_imo_fallback:
            return {"ok": True, "url": wm_imo_fallback, "source": "Wikimedia Commons (IMO)"}

        # 5. Repli Wikimedia par nom exact + mot-clé maritime obligatoire
        if name:
            wm_name_url = _search_wikimedia_by_name(name)
            if wm_name_url:
                return {"ok": True, "url": wm_name_url, "source": "Wikimedia Commons"}

        return {"ok": True, "url": None, "source": None}


def send_ntfy_notification(topic: str, message: str) -> dict:
    clean_topic = re.sub(r"[^a-zA-Z0-9_-]", "", (topic or "").strip())
    msg = (message or "").strip()
    if not clean_topic or not msg:
        return {"ok": False, "error": "Topic ou message manquant"}
    url = f"https://ntfy.sh/{clean_topic}"
    try:
        req = urllib.request.Request(
            url,
            data=msg.encode("utf-8"),
            method="POST",
            headers={
                "User-Agent": USER_AGENT,
                "Title": "NavCoPilot AIS",
                "Tags": "ship,ocean",
            },
        )
        with urllib.request.urlopen(req, timeout=8) as resp:
            return {"ok": 200 <= resp.status < 300, "status": resp.status}
    except Exception as exc:
        return {"ok": False, "error": f"Erreur ntfy : {exc}"}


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


def _normalize_tokens(text: str) -> list[str]:
    return [t for t in re.findall(r"[a-z0-9]+", (text or "").lower()) if len(t) >= 3]


def _wikimedia_query(search: str, limit: int = 12) -> list[tuple[str, str]]:
    params = urllib.parse.urlencode(
        {
            "action": "query",
            "generator": "search",
            "gsrsearch": search,
            "gsrnamespace": "6",
            "gsrlimit": str(limit),
            "prop": "imageinfo",
            "iiprop": "url",
            "iiurlwidth": "640",
            "format": "json",
        }
    )
    url = f"https://commons.wikimedia.org/w/api.php?{params}"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception:
        return []

    pages = (data.get("query") or {}).get("pages") or {}
    items: list[tuple[str, str]] = []
    for p in pages.values():
        title = str(p.get("title") or "")
        if any(title.lower().endswith(ext) for ext in (".svg", ".pdf", ".tif", ".tiff")):
            continue
        info = (p.get("imageinfo") or [None])[0]
        if not isinstance(info, dict):
            continue
        img_url = info.get("thumburl") or info.get("url") or ""
        if img_url:
            items.append((title, img_url))
    return items


def _search_wikimedia_by_imo(imo: str, name: str) -> tuple[str | None, bool]:
    items = _wikimedia_query(f'"IMO {imo}"', limit=12)
    if not items:
        return None, False
    tokens = _normalize_tokens(name)
    norm_name = " ".join(tokens)

    best_url = None
    best_score = -1
    for title, img_url in items:
        t_low = title.lower()
        score = 0
        if norm_name and norm_name in " ".join(_normalize_tokens(title)):
            score += 200
        elif tokens:
            hits = sum(1 for tok in tokens if tok in t_low)
            if hits == len(tokens):
                score += 120
            elif hits > 0:
                score += hits * 30
        if score > best_score:
            best_score = score
            best_url = img_url
    return best_url, best_score >= 100


def _search_wikimedia_by_prefix(name: str) -> str | None:
    tokens = [t for t in re.findall(r"[a-zA-Z0-9]+", (name or "").strip())]
    if len("".join(tokens)) < 4:
        return None
    prefixes = []
    # Ex: "VN REBEL" -> "VN_Rebel", "SOPHIE GERMAIN" -> "Sophie_Germain"
    smart_title = "_".join(
        t.upper() if len(t) <= 2 else t.capitalize() for t in tokens
    )
    cap_title = "_".join(t.capitalize() for t in tokens)
    for p in (smart_title, cap_title, "_".join(tokens)):
        if p not in prefixes:
            prefixes.append(p)

    images = []
    for prefix in prefixes:
        params = urllib.parse.urlencode(
            {
                "action": "query",
                "list": "allimages",
                "aiprefix": prefix,
                "ailimit": "10",
                "format": "json",
            }
        )
        url = f"https://commons.wikimedia.org/w/api.php?{params}"
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=6) as resp:
                data = json.loads(resp.read().decode("utf-8"))
        except Exception:
            continue
        images = (data.get("query") or {}).get("allimages") or []
        if images:
            break
    non_ship = (
        "signature",
        "portrait",
        "bust",
        "statue",
        "plaque",
        "grave",
        "tomb",
        "stamp",
        "coin",
        "medal",
        "painting",
        "drawing",
        "monument",
        "rue_",
        "street",
        "infantin",
        "princess",
        "queen",
        "king",
        "archduchess",
        "duchess",
    )
    valid = [
        img
        for img in images
        if isinstance(img, dict)
        and img.get("url")
        and not any(
            str(img.get("name") or "").lower().endswith(ext)
            for ext in (".svg", ".pdf", ".tif", ".tiff")
        )
        and not any(bad in str(img.get("name") or "").lower() for bad in non_ship)
    ]
    if not valid:
        return None
    # Éviter les homonymes (ex. personnes célèbres) si aucun indice maritime
    ship_prefixes = ("vn_", "mv_", "ms_", "ss_", "sv_", "my_", "sy_", "abeille_")
    ship_words = (
        "ship",
        "vessel",
        "tug",
        "ferry",
        "cargo",
        "tanker",
        "navire",
        "bateau",
        "remorqueur",
        "vedette",
        "navette",
        "cable",
        "offshore",
        "harbour",
        "harbor",
        "maritime",
    )
    ship_valid = [
        img
        for img in valid
        if any(str(img.get("name") or "").lower().startswith(p) for p in ship_prefixes)
        or any(w in str(img.get("name") or "").lower() for w in ship_words)
    ]
    if not ship_valid:
        return None
    ship_valid.sort(key=lambda img: str(img.get("timestamp") or ""), reverse=True)
    return str(ship_valid[0]["url"])


def _search_wikimedia_by_name(name: str) -> str | None:
    tokens = _normalize_tokens(name)
    if not tokens:
        return None
    items = _wikimedia_query(f'"{name}" ship OR vessel OR navire OR bateau', limit=8)
    maritime_hints = (
        "ship",
        "vessel",
        "tug",
        "ferry",
        "cargo",
        "tanker",
        "navire",
        "bateau",
        "remorqueur",
        "vedette",
        "navette",
        "chalutier",
        "cable",
        "maritime",
        "offshore",
    )
    non_ship = (
        "signature",
        "portrait",
        "bust",
        "statue",
        "plaque",
        "grave",
        "tomb",
        "stamp",
        "coin",
        "medal",
        "painting",
        "drawing",
        "monument",
        "infantin",
        "queen",
        "king",
        "prince",
        "princess",
    )
    for title, img_url in items:
        t_low = title.lower()
        if any(bad in t_low for bad in non_ship):
            continue
        if all(tok in t_low for tok in tokens) and any(h in t_low for h in maritime_hints):
            return img_url
    return None


def _search_vesselfinder_photo(imo: str) -> str | None:
    url = f"https://www.vesselfinder.com/vessels/details/{imo}"
    try:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                "Accept": "text/html,application/xhtml+xml",
            },
        )
        with urllib.request.urlopen(req, timeout=8) as resp:
            html = resp.read().decode("utf-8", "ignore")
    except Exception:
        return None

    matches = re.findall(
        r"https://static\.vesselfinder\.net/ship-photo/[^\s\"'<>]+",
        html,
    )
    return matches[0] if matches else None


ais_cache = AisSnapshotClient()
