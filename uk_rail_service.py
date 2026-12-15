"""
Service National Rail UK (Rail Data Marketplace - Live Departure Board LDBWS REST).
"""

import datetime
import json
import math
import re
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

UK_TZ = ZoneInfo("Europe/London")
UK_API_URL = "https://api1.raildata.org.uk/1010-live-departure-board-dep1_2/LDBWS/api/20220120/GetDepBoardWithDetails"

# Principales gares UK (code CRS, nom, lat, lon) - l'utilisateur peut aussi saisir n'importe quel code CRS à 3 lettres
UK_STATIONS = [
    ("PAD", "London Paddington", 51.5154, -0.1755),
    ("KGX", "London King's Cross", 51.5308, -0.1238),
    ("STP", "London St Pancras International", 51.5319, -0.1263),
    ("EUS", "London Euston", 51.5282, -0.1337),
    ("VIC", "London Victoria", 51.4952, -0.1439),
    ("WAT", "London Waterloo", 51.5031, -0.1132),
    ("LBG", "London Bridge", 51.5052, -0.0864),
    ("LST", "London Liverpool Street", 51.5178, -0.0823),
    ("CHX", "London Charing Cross", 51.5080, -0.1247),
    ("MYB", "London Marylebone", 51.5225, -0.1631),
    ("FST", "London Fenchurch Street", 51.5117, -0.0786),
    ("BFR", "London Blackfriars", 51.5120, -0.1030),
    ("CTK", "City Thameslink", 51.5162, -0.1036),
    ("RDG", "Reading", 51.4589, -0.9718),
    ("OXF", "Oxford", 51.7534, -1.2700),
    ("BRI", "Bristol Temple Meads", 51.4492, -2.5811),
    ("BPW", "Bristol Parkway", 51.5137, -2.5422),
    ("BTH", "Bath Spa", 51.3776, -2.3569),
    ("EXE", "Exeter St Davids", 50.7291, -3.5435),
    ("PLY", "Plymouth", 50.3776, -4.1435),
    ("PNZ", "Penzance", 50.1219, -5.5326),
    ("CDF", "Cardiff Central", 51.4758, -3.1782),
    ("SWA", "Swansea", 51.6253, -3.9410),
    ("BHM", "Birmingham New Street", 52.4778, -1.8989),
    ("BMO", "Birmingham Moor Street", 52.4791, -1.8926),
    ("COV", "Coventry", 52.4008, -1.5136),
    ("MAN", "Manchester Piccadilly", 53.4774, -2.2309),
    ("MCV", "Manchester Victoria", 53.4875, -2.2423),
    ("LIV", "Liverpool Lime Street", 53.4076, -2.9773),
    ("LDS", "Leeds", 53.7950, -1.5476),
    ("SHF", "Sheffield", 53.3782, -1.4622),
    ("YRK", "York", 53.9579, -1.0932),
    ("NCL", "Newcastle", 54.9685, -1.6171),
    ("EDB", "Edinburgh Waverley", 55.9520, -3.1899),
    ("GLC", "Glasgow Central", 55.8591, -4.2581),
    ("GLQ", "Glasgow Queen Street", 55.8624, -4.2512),
    ("ABD", "Aberdeen", 57.1431, -2.0987),
    ("INV", "Inverness", 57.4804, -4.2229),
    ("CBG", "Cambridge", 52.1943, 0.1376),
    ("NRW", "Norwich", 52.6270, 1.3067),
    ("IPS", "Ipswich", 52.0510, 1.1440),
    ("COL", "Colchester", 51.9006, 0.8928),
    ("SSD", "Stansted Airport", 51.8894, 0.2618),
    ("GTW", "Gatwick Airport", 51.1565, -0.1609),
    ("LHR", "Heathrow Terminals 2 & 3", 51.4713, -0.4524),
    ("LTN", "Luton Airport Parkway", 51.8726, -0.3958),
    ("BTN", "Brighton", 50.8289, -0.1411),
    ("SOU", "Southampton Central", 50.9077, -1.4140),
    ("BMH", "Bournemouth", 50.7273, -1.8644),
    ("PMH", "Portsmouth Harbour", 50.7972, -1.1073),
    ("GUI", "Guildford", 51.2371, -0.5805),
    ("DOV", "Dover Priory", 51.1260, 1.3052),
    ("ASH", "Ashford International", 51.1435, 0.8754),
    ("CBW", "Canterbury West", 51.2842, 1.0749),
    ("CLJ", "Clapham Junction", 51.4644, -0.1703),
    ("ECR", "East Croydon", 51.3755, -0.0922),
    ("WOK", "Woking", 51.3186, -0.5567),
    ("SRA", "Stratford (London)", 51.5416, -0.0037),
    ("MKC", "Milton Keynes Central", 52.0345, -0.7747),
    ("PBO", "Peterborough", 52.5747, -0.2500),
    ("DON", "Doncaster", 53.5225, -1.1394),
    ("NOT", "Nottingham", 52.9471, -1.1467),
    ("LEI", "Leicester", 52.6315, -1.1246),
    ("DBY", "Derby", 52.9163, -1.4631),
    ("CRE", "Crewe", 53.0890, -2.4335),
    ("PRE", "Preston", 53.7556, -2.7072),
    ("CAR", "Carlisle", 54.8908, -2.9333),
    ("BZK", "Basingstoke", 51.2683, -1.0870),
    ("WIN", "Winchester", 51.0672, -1.3199),
    ("SAL", "Salisbury", 51.0702, -1.8053),
    ("TAU", "Taunton", 51.0235, -3.1023),
    ("NWP", "Newport (South Wales)", 51.5886, -3.0010),
    ("WVH", "Wolverhampton", 52.5877, -2.1199),
    ("CTR", "Chester", 53.1966, -2.8797),
    ("DAR", "Darlington", 54.5205, -1.5471),
    ("DHM", "Durham", 54.7798, -1.5815),
    ("STG", "Stirling", 56.1195, -3.9355),
    ("PTH", "Perth", 56.3917, -3.4383),
    ("DEE", "Dundee", 56.4567, -2.9701),
]


def _norm(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text or "")
    return "".join(c for c in nfkd if not unicodedata.combining(c)).lower().strip()


def _fmt_station(item: tuple[str, str, float, float]) -> dict:
    crs, name, lat, lon = item
    return {"id": crs, "uic": crs, "name": f"{name} ({crs})", "lat": lat, "lon": lon}


def search_stations(query: str = "", limit: int = 20) -> list[dict]:
    q = _norm(query)
    if not q:
        return [_fmt_station(s) for s in UK_STATIONS[:limit]]

    starts = []
    contains = []
    for s in UK_STATIONS:
        crs, name, _, _ = s
        n_name = _norm(name)
        n_crs = crs.lower()
        if n_crs == q or n_name.startswith(q) or n_crs.startswith(q):
            starts.append(s)
        elif q in n_name:
            contains.append(s)

    results = [_fmt_station(s) for s in (starts + contains)[:limit]]
    # Permet de saisir n'importe quel code CRS à 3 lettres même absent de la liste
    if not results and re.fullmatch(r"[a-z]{3}", q):
        crs_up = q.upper()
        results.append({"id": crs_up, "uic": crs_up, "name": f"Station {crs_up} ({crs_up})", "lat": 0.0, "lon": 0.0})
    return results


def nearest_stations(lat: float, lon: float, limit: int = 5) -> list[dict]:
    lat1 = math.radians(lat)
    lon1 = math.radians(lon)

    def dist_km(s: tuple[str, str, float, float]) -> float:
        _, _, s_lat, s_lon = s
        lat2 = math.radians(s_lat)
        lon2 = math.radians(s_lon)
        dlat = lat2 - lat1
        dlon = lon2 - lon1
        a = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
        return 6371.0 * 2 * math.asin(math.sqrt(a))

    ranked = sorted(UK_STATIONS, key=dist_km)[:limit]
    return [_fmt_station(s) for s in ranked]


def _extract_crs(val: str) -> str:
    m = re.search(r"\(([A-Z]{3})\)", val or "")
    if m:
        return m.group(1)
    clean = (val or "").strip().upper()
    if re.fullmatch(r"[A-Z]{3}", clean):
        return clean
    return clean[:3]


def _hhmm_to_dt(hhmm: str, ref_dt: datetime.datetime) -> datetime.datetime | None:
    if not hhmm or not re.fullmatch(r"\d{2}:\d{2}", hhmm.strip()):
        return None
    hh, mm = map(int, hhmm.strip().split(":"))
    cand = ref_dt.replace(hour=hh, minute=mm, second=0, microsecond=0)
    if (cand - ref_dt).total_seconds() < -6 * 3600:
        cand += datetime.timedelta(days=1)
    return cand


def _fmt_navitia_dt(dt: datetime.datetime | None) -> str:
    return dt.strftime("%Y%m%dT%H%M%S") if dt else ""


def get_journeys(from_id: str, to_id: str, api_key: str, time_offset_min: int = 0, count: int = 12) -> dict:
    from_crs = _extract_crs(from_id)
    to_crs = _extract_crs(to_id)
    if not from_crs or not to_crs or from_crs == to_crs:
        return {"journeys": [], "disruptions": []}

    params = urllib.parse.urlencode(
        {
            "numRows": str(min(max(count, 5), 25)),
            "filterCrs": to_crs,
            "filterType": "to",
            "timeOffset": str(max(-120, min(time_offset_min, 120))),
            "timeWindow": "120",
        }
    )
    url = f"{UK_API_URL}/{from_crs}?{params}"
    req = urllib.request.Request(
        url,
        headers={
            "x-apikey": api_key.strip(),
            "Accept": "application/json",
            "User-Agent": "RailCoPilot-PWA/1.0",
        },
    )

    with urllib.request.urlopen(req, timeout=12) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    now_uk = datetime.datetime.now(UK_TZ)
    services = data.get("trainServices") or []
    journeys = []
    disruptions = []

    for idx, srv in enumerate(services):
        std = srv.get("std") or ""
        etd = srv.get("etd") or "On time"
        base_dep_dt = _hhmm_to_dt(std, now_uk)
        if not base_dep_dt:
            continue

        is_canceled = bool(srv.get("isCancelled")) or etd.lower() == "cancelled"
        est_dep_dt = _hhmm_to_dt(etd, now_uk)
        dep_dt = est_dep_dt if est_dep_dt else base_dep_dt
        delay_sec = max(0, int((dep_dt - base_dep_dt).total_seconds()))

        # Extraire les arrêts (calling points) jusqu'à to_crs
        calling_groups = srv.get("subsequentCallingPoints") or []
        calling_points = []
        if calling_groups and isinstance(calling_groups, list):
            calling_points = calling_groups[0].get("callingPoint") or []

        stop_date_times = [
            {
                "stop_point": {"name": data.get("locationName") or from_crs},
                "departure_date_time": _fmt_navitia_dt(dep_dt),
                "arrival_date_time": _fmt_navitia_dt(dep_dt),
            }
        ]

        arr_dt = None
        for cp in calling_points:
            cp_name = cp.get("locationName") or cp.get("crs") or ""
            cp_time_str = cp.get("et") if re.fullmatch(r"\d{2}:\d{2}", str(cp.get("et") or "")) else cp.get("st")
            cp_dt = _hhmm_to_dt(cp_time_str or "", base_dep_dt)
            stop_date_times.append(
                {
                    "stop_point": {"name": cp_name},
                    "departure_date_time": _fmt_navitia_dt(cp_dt),
                    "arrival_date_time": _fmt_navitia_dt(cp_dt),
                }
            )
            if (cp.get("crs") or "").upper() == to_crs:
                arr_dt = cp_dt
                break

        if not arr_dt:
            arr_dt = dep_dt + datetime.timedelta(minutes=35)

        dest_list = srv.get("destination") or []
        dest_name = dest_list[0].get("locationName") if dest_list else to_crs

        train_num = (srv.get("rsid") or srv.get("operatorCode") or "UK").strip()
        operator = (srv.get("operator") or srv.get("operatorCode") or "National Rail").strip()
        platform = (srv.get("platform") or "").strip()

        status = ""
        links = []
        cause = (srv.get("cancelReason") or srv.get("delayReason") or "").strip()
        is_delayed = delay_sec >= 60 or etd.lower() == "delayed"

        if is_canceled:
            status = "NO_SERVICE"
        elif is_delayed:
            status = "SIGNIFICANT_DELAYS"

        if is_canceled or is_delayed or cause:
            dis_id = f"uk_dis_{idx}"
            links.append({"type": "disruption", "id": dis_id})
            effect = "NO_SERVICE" if is_canceled else "SIGNIFICANT_DELAYS"
            cause_text = cause or (
                "Train supprimé (National Rail)" if is_canceled else (
                    f"Retard +{round(delay_sec / 60)} min" if delay_sec >= 60 else "Retardé (National Rail)"
                )
            )
            disruptions.append(
                {
                    "id": dis_id,
                    "status": "active",
                    "severity": {"effect": effect},
                    "cause": cause_text,
                    "messages": [{"text": cause_text}],
                }
            )

        section = {
            "type": "public_transport",
            "departure_date_time": _fmt_navitia_dt(dep_dt),
            "arrival_date_time": _fmt_navitia_dt(arr_dt),
            "display_informations": {
                "commercial_mode": operator,
                "headsign": train_num,
                "direction": dest_name,
                "platform": platform,
            },
            "stop_date_times": stop_date_times,
            "links": links,
        }
        if delay_sec >= 60:
            section["base_departure_date_time"] = _fmt_navitia_dt(base_dep_dt)

        journeys.append(
            {
                "departure_date_time": _fmt_navitia_dt(dep_dt),
                "arrival_date_time": _fmt_navitia_dt(arr_dt),
                "duration": max(60, int((arr_dt - dep_dt).total_seconds())),
                "status": status,
                "sections": [section],
            }
        )

    return {"journeys": journeys, "disruptions": disruptions}
