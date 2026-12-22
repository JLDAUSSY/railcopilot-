import asyncio
import json
import math
import os
import threading
import time

try:
    import websockets
except ImportError:
    websockets = None

OPENWATERS_V1_WS_URL = "wss://ais.openwaters.io/v1/stream"
USER_AGENT = "NavCoPilot/1.2 (https://navcopilot-jldapps.vercel.app)"
VESSEL_TTL_SECONDS = 900  # 15 minutes en mémoire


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


class AisStreamCache:
    def __init__(self):
        self._lock = threading.Lock()
        self._vessels: dict[str, dict] = {}
        self._center: tuple[float, float] | None = None
        self._last_error: str | None = None
        self._thread: threading.Thread | None = None
        self._stop_event = threading.Event()
        self._resubscribe_event = threading.Event()

    def _ensure_worker(self, lat: float, lon: float) -> None:
        with self._lock:
            need_resub = False
            if self._center is None:
                self._center = (lat, lon)
                need_resub = True
            else:
                d_lat = abs(self._center[0] - lat)
                d_lon = abs(self._center[1] - lon)
                if d_lat > 0.35 or d_lon > 0.35:
                    self._center = (lat, lon)
                    need_resub = True

            if self._thread is None or not self._thread.is_alive():
                self._stop_event.clear()
                self._thread = threading.Thread(
                    target=self._run_loop, name="aisstream-worker", daemon=True
                )
                self._thread.start()
            elif need_resub:
                self._resubscribe_event.set()

    def _run_loop(self) -> None:
        asyncio.run(self._ws_main())

    async def _ws_main(self) -> None:
        if websockets is None:
            return
        while not self._stop_event.is_set():
            with self._lock:
                center = self._center or (43.1175, 5.7985)
            lat, lon = center
            ws_url = os.environ.get("AIS_WS_URL", "").strip() or OPENWATERS_V1_WS_URL
            token = os.environ.get("OPENWATERS_API_KEY", "").strip()

            sub_payload: dict = {
                "type": "subscribe",
                "bbox": [[lat - 0.8, lon - 1.0, lat + 0.8, lon + 1.0]],
            }
            if token:
                sub_payload["token"] = token
            sub_msg = json.dumps(sub_payload)

            self._resubscribe_event.clear()
            try:
                async with websockets.connect(
                    ws_url,
                    additional_headers={"User-Agent": USER_AGENT},
                    ping_interval=20,
                    ping_timeout=20,
                ) as ws:
                    await ws.send(sub_msg)
                    while not self._stop_event.is_set():
                        if self._resubscribe_event.is_set():
                            break
                        try:
                            raw = await asyncio.wait_for(ws.recv(), timeout=2.0)
                        except asyncio.TimeoutError:
                            continue
                        self._handle_message(raw)
            except Exception as exc:
                with self._lock:
                    self._last_error = str(exc)
                await asyncio.sleep(3)

    def _handle_message(self, raw: str) -> None:
        try:
            msg = json.loads(raw)
        except Exception:
            return

        mtype = msg.get("type", "")
        if mtype == "error":
            with self._lock:
                self._last_error = str(msg.get("error") or msg)
            return
        if mtype != "event":
            return

        mmsi = str(msg.get("mmsi") or "").strip()
        if not mmsi:
            return

        now = time.time()
        inner = msg.get("message") or {}
        lat = msg.get("lat") if msg.get("lat") is not None else inner.get("Latitude")
        lon = msg.get("lon") if msg.get("lon") is not None else inner.get("Longitude")
        ship_name = (msg.get("name") or inner.get("Name") or "").strip()
        sog = inner.get("Sog")
        cog = inner.get("Cog")
        ship_type_code = inner.get("Type")

        with self._lock:
            self._last_error = None
            entry = self._vessels.get(
                mmsi,
                {
                    "mmsi": mmsi,
                    "name": f"MMSI {mmsi}",
                    "type": "Navire AIS",
                    "lat": None,
                    "lon": None,
                    "sog": 0.0,
                    "cog": 0.0,
                    "updated_at": now,
                },
            )
            if ship_name:
                entry["name"] = ship_name
            if lat is not None and lon is not None:
                entry["lat"] = float(lat)
                entry["lon"] = float(lon)
            if sog is not None:
                entry["sog"] = float(sog)
            if cog is not None and float(cog) < 360.0:
                entry["cog"] = float(cog)
            if ship_type_code is not None:
                entry["type"] = _map_ship_type(int(ship_type_code))
            entry["updated_at"] = now
            self._vessels[mmsi] = entry

    def query(self, lat: float, lon: float, radius_nm: float = 15.0) -> dict:
        if websockets is None:
            return {
                "ok": False,
                "error": "Module Python 'websockets' non installé.",
                "vessels": [],
            }

        self._ensure_worker(lat, lon)
        now = time.time()
        results = []
        with self._lock:
            stale = [
                k
                for k, v in self._vessels.items()
                if now - v["updated_at"] > VESSEL_TTL_SECONDS
            ]
            for k in stale:
                del self._vessels[k]

            for v in self._vessels.values():
                if v["lat"] is None or v["lon"] is None:
                    continue
                dist = _haversine_nm(lat, lon, v["lat"], v["lon"])
                if dist <= radius_nm:
                    results.append(
                        {
                            "mmsi": v["mmsi"],
                            "name": v["name"],
                            "type": v["type"],
                            "lat": v["lat"],
                            "lon": v["lon"],
                            "sog": round(v["sog"], 1),
                            "cog": round(v["cog"], 1),
                            "dist_nm": round(dist, 2),
                        }
                    )
            err = self._last_error

        results.sort(key=lambda x: x["dist_nm"])
        return {
            "ok": err is None or len(results) > 0,
            "error": err if (err and not results) else None,
            "count": len(results),
            "radius_nm": radius_nm,
            "vessels": results[:150],
        }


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


ais_cache = AisStreamCache()
