"""
Service GTFS + GTFS-RT temps réel SNCF (sans clé API) pour tout trajet TER en France.
Sources officielles :
- Horaires théoriques : Export_OpenData_SNCF_GTFS_NewTripId.zip (Open Data SNCF)
- Temps réel (retards / suppressions / alertes) : proxy.transport.data.gouv.fr
"""

import csv
import datetime
import gzip
import io
import math
import re
import threading
import time
import unicodedata
import urllib.request
import zipfile
from pathlib import Path
from zoneinfo import ZoneInfo

PARIS_TZ = ZoneInfo("Europe/Paris")

GTFS_ZIP_URL = "https://eu.ftp.opendatasoft.com/sncf/plandata/Export_OpenData_SNCF_GTFS_NewTripId.zip"
GTFS_RT_UPDATES_URL = "https://proxy.transport.data.gouv.fr/resource/sncf-gtfs-rt-trip-updates"
GTFS_RT_ALERTS_URL = "https://proxy.transport.data.gouv.fr/resource/sncf-gtfs-rt-service-alerts"
SIRI_ET_URL = "https://proxy.transport.data.gouv.fr/resource/sncf-siri-lite-estimated-timetable"

CACHE_DIR = Path(__file__).resolve().parent / ".cache"
GTFS_ZIP_PATH = CACHE_DIR / "sncf_gtfs.zip"
GTFS_MAX_AGE_SECONDS = 12 * 3600
RT_CACHE_SECONDS = 45
SIRI_CACHE_SECONDS = 90

_LOCK = threading.Lock()
_STATIONS_CACHE: list[dict] | None = None
_STOP_NAMES_CACHE: dict[str, str] | None = None
_STATIONS_LOADED_AT = 0.0
_PAIR_CACHE: dict[tuple[str, str], tuple[float, dict]] = {}
_RT_CACHE = None
_RT_LOADED_AT = 0.0
_SIRI_XML_CACHE: str | None = None
_SIRI_LOADED_AT = 0.0


def _norm(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", text or "")
    return "".join(c for c in nfkd if not unicodedata.combining(c)).lower().strip()


def _extract_uic(station_id: str) -> str:
    m = re.search(r"(\d{8})", station_id or "")
    return m.group(1) if m else (station_id or "").strip()


def _read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    res = 0
    shift = 0
    while True:
        b = buf[pos]
        pos += 1
        res |= (b & 0x7F) << shift
        if not (b & 0x80):
            return res, pos
        shift += 7


def _to_signed32(val: int) -> int:
    return val - 0x100000000 if val >= 0x80000000 else val


def _parse_pb_fields(buf: bytes) -> list[tuple[int, int, object]]:
    pos = 0
    n = len(buf)
    out = []
    while pos < n:
        tag, pos = _read_varint(buf, pos)
        fn = tag >> 3
        wt = tag & 7
        if wt == 0:
            val, pos = _read_varint(buf, pos)
        elif wt == 1:
            val = buf[pos : pos + 8]
            pos += 8
        elif wt == 2:
            ln, pos = _read_varint(buf, pos)
            val = buf[pos : pos + ln]
            pos += ln
        elif wt == 5:
            val = buf[pos : pos + 4]
            pos += 4
        else:
            break
        out.append((fn, wt, val))
    return out


def _extract_train_num(trip_id: str) -> str:
    m = re.search(r"OCES[A-Z]*(\d+)F", trip_id or "")
    if m:
        return m.group(1)
    return ""


def _extract_commercial_mode(stop_id: str) -> str:
    m = re.match(r"StopPoint:OCE([^-]+)-\d+", stop_id or "")
    if m:
        raw = m.group(1).strip()
        if raw == "Train TER":
            return "TER"
        return raw
    return "TER"


def _parse_gtfs_time_seconds(t_str: str) -> int:
    parts = t_str.strip().split(":")
    h, m, s = int(parts[0]), int(parts[1]), int(parts[2])
    return h * 3600 + m * 60 + s


def _ensure_gtfs_zip() -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    if GTFS_ZIP_PATH.is_file():
        age = time.time() - GTFS_ZIP_PATH.stat().st_mtime
        if age < GTFS_MAX_AGE_SECONDS:
            return GTFS_ZIP_PATH
    req = urllib.request.Request(
        GTFS_ZIP_URL,
        headers={"User-Agent": "TER-Bandol-Marseille-PWA/1.0"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = resp.read()
    tmp_path = GTFS_ZIP_PATH.with_suffix(".tmp")
    tmp_path.write_bytes(data)
    tmp_path.replace(GTFS_ZIP_PATH)
    return GTFS_ZIP_PATH


def _load_stations() -> tuple[list[dict], dict[str, str]]:
    global _STATIONS_CACHE, _STOP_NAMES_CACHE, _STATIONS_LOADED_AT
    with _LOCK:
        if (
            _STATIONS_CACHE is not None
            and _STOP_NAMES_CACHE is not None
            and (time.time() - _STATIONS_LOADED_AT) < GTFS_MAX_AGE_SECONDS
        ):
            return _STATIONS_CACHE, _STOP_NAMES_CACHE

    zip_path = _ensure_gtfs_zip()
    stop_names: dict[str, str] = {}
    stations_by_uic: dict[str, dict] = {}

    with zipfile.ZipFile(zip_path, "r") as zf:
        with zf.open("stops.txt") as f:
            for row in csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig")):
                sid = row["stop_id"]
                name = row["stop_name"].strip()
                stop_names[sid] = name
                if sid.startswith("StopArea:OCE"):
                    uic = _extract_uic(sid)
                    if uic and uic not in stations_by_uic:
                        try:
                            lat = float(row.get("stop_lat") or 0)
                            lon = float(row.get("stop_lon") or 0)
                        except ValueError:
                            lat, lon = 0.0, 0.0
                        stations_by_uic[uic] = {
                            "id": f"stop_area:SNCF:{uic}",
                            "uic": uic,
                            "name": name,
                            "lat": lat,
                            "lon": lon,
                            "_norm": _norm(name),
                        }

    stations = sorted(stations_by_uic.values(), key=lambda s: s["name"])
    with _LOCK:
        _STATIONS_CACHE = stations
        _STOP_NAMES_CACHE = stop_names
        _STATIONS_LOADED_AT = time.time()
    return stations, stop_names


def _fmt_station(s: dict) -> dict:
    return {"id": s["id"], "uic": s["uic"], "name": s["name"], "lat": s["lat"], "lon": s["lon"]}


def search_stations(query: str = "", limit: int = 25) -> list[dict]:
    stations, _ = _load_stations()
    q = _norm(query)
    if not q:
        return [_fmt_station(s) for s in stations[:limit]]

    starts = []
    contains = []
    for s in stations:
        n = s["_norm"]
        if n.startswith(q):
            starts.append(s)
        elif q in n:
            contains.append(s)
    combined = (starts + contains)[:limit]
    return [_fmt_station(s) for s in combined]


def nearest_stations(lat: float, lon: float, limit: int = 5) -> list[dict]:
    stations, _ = _load_stations()
    lat1 = math.radians(lat)
    lon1 = math.radians(lon)

    def dist_km(s: dict) -> float:
        if not s["lat"] and not s["lon"]:
            return 1e9
        lat2 = math.radians(s["lat"])
        lon2 = math.radians(s["lon"])
        dlat = lat2 - lat1
        dlon = lon2 - lon1
        a = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
        return 6371.0 * 2 * math.asin(math.sqrt(a))

    ranked = sorted(stations, key=dist_km)[:limit]
    return [_fmt_station(s) for s in ranked]


def _build_pair_index(uic_a: str, uic_b: str) -> dict:
    _, stop_names = _load_stations()
    zip_path = _ensure_gtfs_zip()

    with zipfile.ZipFile(zip_path, "r") as zf:
        a_trips = set()
        b_trips = set()
        with zf.open("stop_times.txt") as f:
            for row in csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig")):
                sid = row["stop_id"]
                tid = row["trip_id"]
                if uic_a in sid:
                    a_trips.add(tid)
                elif uic_b in sid:
                    b_trips.add(tid)

        target_trips = a_trips & b_trips
        trip_stops: dict[str, list[dict]] = {tid: [] for tid in target_trips}
        if target_trips:
            with zf.open("stop_times.txt") as f:
                for row in csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig")):
                    tid = row["trip_id"]
                    if tid in trip_stops:
                        sid = row["stop_id"]
                        trip_stops[tid].append(
                            {
                                "stop_id": sid,
                                "name": stop_names.get(sid, sid),
                                "seq": int(row["stop_sequence"]),
                                "arr_sec": _parse_gtfs_time_seconds(row["arrival_time"]),
                                "dep_sec": _parse_gtfs_time_seconds(row["departure_time"]),
                            }
                        )

        trips_meta = {}
        service_ids = set()
        if target_trips:
            with zf.open("trips.txt") as f:
                for row in csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig")):
                    tid = row["trip_id"]
                    if tid in target_trips:
                        stops = sorted(trip_stops[tid], key=lambda s: s["seq"])
                        a_idx = next((i for i, s in enumerate(stops) if uic_a in s["stop_id"]), -1)
                        b_idx = next((i for i, s in enumerate(stops) if uic_b in s["stop_id"]), -1)
                        if a_idx == -1 or b_idx == -1 or a_idx == b_idx:
                            continue
                        direction = "A_B" if a_idx < b_idx else "B_A"
                        start_idx, end_idx = (a_idx, b_idx) if a_idx < b_idx else (b_idx, a_idx)
                        segment = stops[start_idx : end_idx + 1]
                        train_num = (row.get("trip_headsign") or _extract_train_num(tid) or "TER").strip()
                        service_ids.add(row["service_id"])
                        trips_meta[tid] = {
                            "trip_id": tid,
                            "service_id": row["service_id"],
                            "route_id": row["route_id"],
                            "mode": _extract_commercial_mode(segment[0]["stop_id"]),
                            "train_num": train_num,
                            "direction": direction,
                            "terminus": stops[-1]["name"],
                            "dep_sec": segment[0]["dep_sec"],
                            "arr_sec": segment[-1]["arr_sec"],
                            "stops": segment,
                        }

        service_dates: dict[str, set[str]] = {}
        if service_ids:
            with zf.open("calendar_dates.txt") as f:
                for row in csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig")):
                    sid = row["service_id"]
                    if sid in service_ids and row.get("exception_type", "1") == "1":
                        service_dates.setdefault(sid, set()).add(row["date"])

    return {"trips": list(trips_meta.values()), "service_dates": service_dates}


def _get_pair_index(uic_a: str, uic_b: str) -> tuple[dict, str]:
    pair_key = (min(uic_a, uic_b), max(uic_a, uic_b))
    with _LOCK:
        cached = _PAIR_CACHE.get(pair_key)
        if cached and (time.time() - cached[0]) < GTFS_MAX_AGE_SECONDS:
            idx_data = cached[1]
        else:
            idx_data = None

    if idx_data is None:
        idx_data = _build_pair_index(pair_key[0], pair_key[1])
        with _LOCK:
            _PAIR_CACHE[pair_key] = (time.time(), idx_data)

    wanted_dir = "A_B" if uic_a == pair_key[0] else "B_A"
    return idx_data, wanted_dir


def _parse_translated_string(buf: bytes) -> str:
    texts = []
    for fn, wt, val in _parse_pb_fields(buf):
        if fn == 1 and wt == 2:
            text_val = ""
            lang_val = ""
            for tfn, twt, tval in _parse_pb_fields(val):
                if tfn == 1 and twt == 2:
                    text_val = tval.decode("utf-8", "ignore")
                elif tfn == 2 and twt == 2:
                    lang_val = tval.decode("utf-8", "ignore")
            if text_val:
                if lang_val.startswith("fr"):
                    return text_val
                texts.append(text_val)
    return texts[0] if texts else ""


def _decode_stop_time_event(buf: bytes) -> tuple[int | None, int | None]:
    delay = None
    event_time = None
    for fn, wt, val in _parse_pb_fields(buf):
        if fn == 1 and wt == 0:
            delay = _to_signed32(val)
        elif fn == 2 and wt == 0:
            event_time = val
    return delay, event_time


def _fetch_rt_data() -> dict:
    global _RT_CACHE, _RT_LOADED_AT
    with _LOCK:
        if _RT_CACHE is not None and (time.time() - _RT_LOADED_AT) < RT_CACHE_SECONDS:
            return _RT_CACHE

    updates_by_num: dict[str, dict] = {}
    alerts_by_num: dict[str, list[dict]] = {}

    try:
        req = urllib.request.Request(
            GTFS_RT_UPDATES_URL,
            headers={"User-Agent": "TER-Bandol-Marseille-PWA/1.0"},
        )
        raw_tu = urllib.request.urlopen(req, timeout=10).read()
        for fn, wt, val in _parse_pb_fields(raw_tu):
            if fn != 2 or wt != 2:
                continue
            for efn, ewt, eval_ in _parse_pb_fields(val):
                if efn != 3 or ewt != 2:
                    continue
                tid = ""
                sched_rel = 0
                trip_delay = None
                stop_delays: dict[str, int] = {}
                stop_times: dict[str, int] = {}
                skipped_stops: set[str] = set()
                for tfn, twt, tval in _parse_pb_fields(eval_):
                    if tfn == 1 and twt == 2:
                        for dfn, dwt, dval in _parse_pb_fields(tval):
                            if dfn == 1 and dwt == 2:
                                tid = dval.decode("utf-8", "ignore")
                            elif dfn == 6 and dwt == 0:
                                sched_rel = dval
                    elif tfn == 5 and twt == 0:
                        trip_delay = _to_signed32(tval)
                    elif tfn == 2 and twt == 2:
                        stop_id = ""
                        stu_sr = 0
                        dep_d = dep_t = arr_d = arr_t = None
                        for sfn, swt, sval in _parse_pb_fields(tval):
                            if sfn == 4 and swt == 2:
                                stop_id = sval.decode("utf-8", "ignore")
                            elif sfn == 5 and swt == 0:
                                stu_sr = sval
                            elif sfn == 2 and swt == 2:
                                arr_d, arr_t = _decode_stop_time_event(sval)
                            elif sfn == 3 and swt == 2:
                                dep_d, dep_t = _decode_stop_time_event(sval)
                        if stop_id:
                            if stu_sr == 1:
                                skipped_stops.add(stop_id)
                            d = dep_d if dep_d is not None else arr_d
                            t = dep_t if dep_t is not None else arr_t
                            if d is not None:
                                stop_delays[stop_id] = d
                            if t is not None:
                                stop_times[stop_id] = t
                num = _extract_train_num(tid)
                if num:
                    updates_by_num[num] = {
                        "canceled": sched_rel == 3,
                        "trip_delay": trip_delay,
                        "stop_delays": stop_delays,
                        "stop_times": stop_times,
                        "skipped_stops": skipped_stops,
                    }
    except Exception:
        pass

    try:
        req = urllib.request.Request(
            GTFS_RT_ALERTS_URL,
            headers={"User-Agent": "TER-Bandol-Marseille-PWA/1.0"},
        )
        raw_al = urllib.request.urlopen(req, timeout=10).read()
        for fn, wt, val in _parse_pb_fields(raw_al):
            if fn != 2 or wt != 2:
                continue
            for efn, ewt, eval_ in _parse_pb_fields(val):
                if efn != 5 or ewt != 2:
                    continue
                nums = []
                effect = 0
                header = ""
                desc = ""
                for afn, awt, aval in _parse_pb_fields(eval_):
                    if afn == 5 and awt == 2:
                        for ifn, iwt, ival in _parse_pb_fields(aval):
                            if ifn == 5 and iwt == 2:
                                for dfn, dwt, dval in _parse_pb_fields(ival):
                                    if dfn == 1 and dwt == 2:
                                        n = _extract_train_num(dval.decode("utf-8", "ignore"))
                                        if n:
                                            nums.append(n)
                    elif afn == 7 and awt == 0:
                        effect = aval
                    elif afn == 10 and awt == 2:
                        header = _parse_translated_string(aval)
                    elif afn == 11 and awt == 2:
                        desc = _parse_translated_string(aval)
                if nums and (header or desc):
                    msg = header or desc
                    for n in nums:
                        alerts_by_num.setdefault(n, []).append({"effect": effect, "text": msg})
    except Exception:
        pass

    result = {"updates": updates_by_num, "alerts": alerts_by_num}
    with _LOCK:
        _RT_CACHE = result
        _RT_LOADED_AT = time.time()
    return result


def _fetch_siri_platforms(train_nums: list[str], stop_uic: str) -> dict[str, dict]:
    global _SIRI_XML_CACHE, _SIRI_LOADED_AT
    if not train_nums or not stop_uic:
        return {}

    with _LOCK:
        xml_text = _SIRI_XML_CACHE if (_SIRI_XML_CACHE and (time.time() - _SIRI_LOADED_AT) < SIRI_CACHE_SECONDS) else None

    if xml_text is None:
        try:
            req = urllib.request.Request(
                SIRI_ET_URL,
                headers={
                    "User-Agent": "TER-Bandol-Marseille-PWA/1.0",
                    "Accept-Encoding": "gzip",
                },
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                raw_bytes = resp.read()
                if resp.headers.get("Content-Encoding") == "gzip" or raw_bytes[:2] == b"\x1f\x8b":
                    raw_bytes = gzip.decompress(raw_bytes)
                xml_text = raw_bytes.decode("utf-8", "ignore")
            with _LOCK:
                _SIRI_XML_CACHE = xml_text
                _SIRI_LOADED_AT = time.time()
        except Exception:
            return {}

    platforms: dict[str, dict] = {}
    for num in train_nums:
        marker = f":{num}:"
        idx = xml_text.find(marker)
        if idx == -1:
            idx = xml_text.find(f">{num}<")
        if idx == -1:
            continue
        start = max(0, idx - 300)
        end = xml_text.find("</EstimatedVehicleJourney>", idx)
        if end == -1:
            continue
        block = xml_text[start:end]
        stop_idx = block.find(stop_uic)
        if stop_idx == -1:
            continue
        call_end = block.find("</EstimatedCall>", stop_idx)
        call_block = block[stop_idx : call_end if call_end != -1 else stop_idx + 600]
        m = re.search(r"<DeparturePlatformName>([^<]+)</DeparturePlatformName>", call_block)
        if not m:
            m = re.search(r"<ArrivalPlatformName>([^<]+)</ArrivalPlatformName>", call_block)
        plat_raw = m.group(1).strip() if m else ""

        hall = ""
        platform = plat_raw
        hall_m = re.search(r"Hall\s*([A-Za-z0-9]+)", call_block, re.IGNORECASE)
        if hall_m:
            hall = hall_m.group(1).strip()
            # Si DeparturePlatformName ne contenait que "Hall X", la voie n'est pas encore connue
            if re.fullmatch(r"Hall\s*[A-Za-z0-9]+", plat_raw, re.IGNORECASE):
                platform = ""
            else:
                platform = re.sub(r"Hall\s*[A-Za-z0-9]+\s*[-–•/]?\s*", "", plat_raw, flags=re.IGNORECASE).strip()

        if hall or platform:
            platforms[num] = {"hall": hall, "platform": platform}
    return platforms


def _fmt_navitia_dt(dt: datetime.datetime) -> str:
    return dt.strftime("%Y%m%dT%H%M%S")


def get_journeys(from_id: str, to_id: str, dt_str: str = "", count: int = 12) -> dict:
    from_uic = _extract_uic(from_id)
    to_uic = _extract_uic(to_id)
    if not from_uic or not to_uic or from_uic == to_uic:
        return {"journeys": [], "disruptions": []}

    index, wanted_dir = _get_pair_index(from_uic, to_uic)
    rt = _fetch_rt_data()

    if dt_str and len(dt_str) >= 15:
        query_dt = datetime.datetime.strptime(dt_str[:15], "%Y%m%dT%H%M%S").replace(tzinfo=PARIS_TZ)
    else:
        query_dt = datetime.datetime.now(PARIS_TZ)

    target_date_str = query_dt.strftime("%Y%m%d")
    day_start = query_dt.replace(hour=0, minute=0, second=0, microsecond=0)
    query_sec = int((query_dt - day_start).total_seconds())

    dir_trips = [t for t in index["trips"] if t["direction"] == wanted_dir]
    active_trips = [
        t
        for t in dir_trips
        if target_date_str in index["service_dates"].get(t["service_id"], ())
    ]

    if not active_trips and dir_trips:
        target_wd = query_dt.weekday()
        all_dates = sorted({d for dates in index["service_dates"].values() for d in dates})
        same_wd = [
            d
            for d in all_dates
            if datetime.datetime.strptime(d, "%Y%m%d").weekday() == target_wd
        ]
        fallback_date = same_wd[0] if same_wd else (all_dates[0] if all_dates else target_date_str)
        active_trips = [
            t
            for t in dir_trips
            if fallback_date in index["service_dates"].get(t["service_id"], ())
        ]

    seen = set()
    upcoming = []
    for t in sorted(active_trips, key=lambda x: x["dep_sec"]):
        key = (t["train_num"], t["dep_sec"])
        if key in seen:
            continue
        seen.add(key)
        if t["dep_sec"] >= query_sec - 120:
            upcoming.append(t)

    selected = upcoming[:count]
    platforms_map = _fetch_siri_platforms([t["train_num"] for t in selected[:5]], from_uic)
    journeys = []
    disruptions = []

    for idx, t in enumerate(selected):
        num = t["train_num"]
        plat_info = platforms_map.get(num, {})
        platform = plat_info.get("platform", "")
        hall = plat_info.get("hall", "")
        rt_info = rt["updates"].get(num, {})
        alerts = rt["alerts"].get(num, [])

        base_dep_dt = day_start + datetime.timedelta(seconds=t["dep_sec"])
        base_arr_dt = day_start + datetime.timedelta(seconds=t["arr_sec"])

        dep_delay_sec = rt_info.get("trip_delay") or 0
        for sid, d in rt_info.get("stop_delays", {}).items():
            if from_uic in sid:
                dep_delay_sec = d
                break

        if dep_delay_sec == 0:
            for sid, ep in rt_info.get("stop_times", {}).items():
                if from_uic in sid:
                    dep_delay_sec = max(0, ep - int(base_dep_dt.timestamp()))
                    break

        is_canceled = (
            bool(rt_info.get("canceled"))
            or any(from_uic in s for s in rt_info.get("skipped_stops", set()))
            or any(a.get("effect") == 1 for a in alerts)
        )

        dep_dt = base_dep_dt + datetime.timedelta(seconds=max(0, dep_delay_sec))
        arr_dt = base_arr_dt + datetime.timedelta(seconds=max(0, dep_delay_sec))

        links = []
        status = ""
        if is_canceled:
            status = "NO_SERVICE"
        elif dep_delay_sec >= 60:
            status = "SIGNIFICANT_DELAYS"

        if is_canceled or dep_delay_sec >= 60 or alerts:
            dis_id = f"dis_{num}_{idx}"
            links.append({"type": "disruption", "id": dis_id})
            effect = "NO_SERVICE" if is_canceled else "SIGNIFICANT_DELAYS"
            cause_text = (
                alerts[0]["text"]
                if alerts
                else (
                    "Train supprimé (SNCF temps réel)"
                    if is_canceled
                    else f"Retard estimé +{round(dep_delay_sec / 60)} min"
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

        stop_date_times = []
        for st in t["stops"]:
            st_dt = day_start + datetime.timedelta(seconds=st["dep_sec"] + max(0, dep_delay_sec))
            stop_date_times.append(
                {
                    "stop_point": {"name": st["name"]},
                    "departure_date_time": _fmt_navitia_dt(st_dt),
                    "arrival_date_time": _fmt_navitia_dt(st_dt),
                }
            )

        section = {
            "type": "public_transport",
            "departure_date_time": _fmt_navitia_dt(dep_dt),
            "arrival_date_time": _fmt_navitia_dt(arr_dt),
            "display_informations": {
                "commercial_mode": t.get("mode", "TER"),
                "headsign": num,
                "direction": t["terminus"],
                "platform": platform,
                "hall": hall,
            },
            "stop_date_times": stop_date_times,
            "links": links,
        }
        if dep_delay_sec >= 60:
            section["base_departure_date_time"] = _fmt_navitia_dt(base_dep_dt)
            section["base_arrival_date_time"] = _fmt_navitia_dt(base_arr_dt)

        journeys.append(
            {
                "departure_date_time": _fmt_navitia_dt(dep_dt),
                "arrival_date_time": _fmt_navitia_dt(arr_dt),
                "duration": int((arr_dt - dep_dt).total_seconds()),
                "status": status,
                "sections": [section],
            }
        )

    return {"journeys": journeys, "disruptions": disruptions}
