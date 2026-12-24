#!/usr/bin/env python3
"""
Serveur local + proxy API SNCF pour la PWA TER Bandol <-> Marseille.
Usage:
  SNCF_API_TOKEN=votre_cle python server.py
ou placez SNCF_API_TOKEN=... dans un fichier .env à côté de server.py,
ou saisissez votre clé directement dans les Réglages de la PWA.
"""

import base64
import json
import mimetypes
import os
import sys
import urllib.error
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import ais_service
import gtfs_service
import push_service
import uk_rail_service

ROOT_DIR = Path(__file__).resolve().parent
SNCF_BASE_URL = os.environ.get("SNCF_BASE_URL", "https://api.sncf.com/v1/coverage/sncf")
NAVITIA_FALLBACK_URL = "https://api.navitia.io/v1/coverage/sncf"

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("image/svg+xml", ".svg")


def load_env_value(var_name: str) -> str:
    env_val = os.environ.get(var_name, "").strip()
    if env_val:
        return env_val
    env_file = ROOT_DIR / ".env"
    if env_file.is_file():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            if key.strip() == var_name:
                return val.strip().strip('"').strip("'")
    return ""


def load_env_token() -> str:
    return load_env_value("SNCF_API_TOKEN")


class PwaProxyHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_HEAD(self):
        parsed = urlparse(self.path)
        if parsed.path in ("/healthz", "/health"):
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        super().do_HEAD()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Uk-Rail-Key")
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/healthz":
            self.send_json(200, {"ok": True})
            return
        if parsed.path == "/ais/ntfy":
            qs = parse_qs(parsed.query)
            topic = qs.get("topic", [""])[0]
            message = qs.get("message", [""])[0]
            self.send_json(200, ais_service.send_ntfy_notification(topic, message))
            return
        if parsed.path == "/ais/photo":
            qs = parse_qs(parsed.query)
            imo = qs.get("imo", [""])[0]
            mmsi = qs.get("mmsi", [""])[0]
            name = qs.get("name", [""])[0]
            ship_type = qs.get("type", [""])[0]
            self.send_json(
                200,
                ais_service.ais_cache.query_photo(
                    imo=imo,
                    mmsi=mmsi,
                    name=name,
                    ship_type=ship_type,
                ),
            )
            return
        if parsed.path == "/ais/vessel":
            qs = parse_qs(parsed.query)
            mmsi = qs.get("mmsi", [""])[0]
            self.send_json(200, ais_service.ais_cache.query_vessel(mmsi))
            return
        if parsed.path == "/ais/track":
            qs = parse_qs(parsed.query)
            mmsi = qs.get("mmsi", [""])[0]
            self.send_json(200, ais_service.ais_cache.query_track(mmsi))
            return
        if parsed.path == "/ais":
            qs = parse_qs(parsed.query)
            try:
                lat = float(qs.get("lat", ["43.1175"])[0])
                lon = float(qs.get("lon", ["5.7985"])[0])
                radius_nm = float(qs.get("radius_nm", ["15.0"])[0])
                radius_nm = max(1.0, min(radius_nm, 100.0))
            except ValueError:
                self.send_json(400, {"ok": False, "error": "Paramètres lat/lon/radius_nm invalides", "vessels": []})
                return
            for env_name in ("OPENWATERS_API_KEY", "AISSTREAM_API_KEY", "AIS_WS_URL"):
                if not os.environ.get(env_name):
                    env_val = load_env_value(env_name)
                    if env_val:
                        os.environ[env_name] = env_val
            self.send_json(200, ais_service.ais_cache.query(lat, lon, radius_nm))
            return
        if parsed.path == "/api/push/vapid-public-key":
            keys = push_service.get_vapid_keys()
            if not keys:
                self.send_json(200, {"available": False, "publicKey": ""})
            else:
                self.send_json(200, {"available": True, "publicKey": keys["public"]})
            return
        if parsed.path.startswith("/api/sncf/"):
            self.handle_sncf_proxy(parsed)
            return
        if parsed.path.startswith("/api/uk/"):
            self.handle_uk_proxy(parsed)
            return
        super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path not in ("/api/push/subscribe", "/api/push/unsubscribe", "/api/push/test"):
            self.send_json(404, {"error": "Endpoint inconnu"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(min(length, 65536))
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            self.send_json(400, {"error": "JSON invalide"})
            return

        if parsed.path == "/api/push/test":
            ok, msg = push_service.send_test_push(data.get("subscription"), data.get("lang", "fr"))
            self.send_json(200, {"ok": ok, "message": msg})
            return

        if parsed.path == "/api/push/subscribe":
            uk_key = self.headers.get("X-Uk-Rail-Key", "").strip()
            payload = data.get("watches") if "watches" in data else (data.get("watch") or {})
            ok = push_service.subscribe(data.get("subscription"), payload, uk_key)
            self.send_json(200, {"ok": ok})
            return

        if parsed.path == "/api/push/unsubscribe":
            push_service.unsubscribe(data.get("endpoint", ""))
            self.send_json(200, {"ok": True})
            return

    def handle_uk_proxy(self, parsed):
        subpath = parsed.path[len("/api/uk/"):].lstrip("/")
        qs = parse_qs(parsed.query)
        if subpath == "stations":
            q = qs.get("q", [""])[0]
            limit = int(qs.get("limit", ["20"])[0])
            lat_s = qs.get("lat", [""])[0]
            lon_s = qs.get("lon", [""])[0]
            try:
                if lat_s and lon_s:
                    res = uk_rail_service.nearest_stations(float(lat_s), float(lon_s), limit)
                else:
                    res = uk_rail_service.search_stations(q, limit)
                self.send_json(200, {"stations": res})
            except Exception as exc:
                self.send_json(500, {"error": str(exc)})
            return

        if subpath == "journeys":
            client_key = self.headers.get("X-Uk-Rail-Key", "").strip()
            env_key = load_env_value("UK_RAIL_API_KEY")
            api_key = client_key or env_key
            if not api_key:
                self.send_json(200, {"demo": True, "message": "Aucune clé API UK configurée."})
                return
            from_id = qs.get("from", ["CLJ"])[0]
            to_id = qs.get("to", ["WOK"])[0]
            offset = int(qs.get("offset", ["0"])[0])
            count = int(qs.get("count", ["12"])[0])
            try:
                try:
                    payload = uk_rail_service.get_journeys(from_id, to_id, api_key, offset, count)
                except urllib.error.HTTPError as exc:
                    if exc.code in (401, 403) and client_key and env_key and client_key != env_key:
                        payload = uk_rail_service.get_journeys(from_id, to_id, env_key, offset, count)
                    else:
                        raise
                self.send_json(200, payload)
            except urllib.error.HTTPError as exc:
                err_body = exc.read() or json.dumps({"error": str(exc)}).encode("utf-8")
                self.send_response(exc.code)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(err_body)))
                self.end_headers()
                self.wfile.write(err_body)
            except Exception as exc:
                self.send_json(502, {"error": f"Erreur réseau National Rail: {exc}"})
            return

        self.send_json(404, {"error": "Endpoint UK inconnu"})

    def handle_sncf_proxy(self, parsed):
        token = self.headers.get("X-Sncf-Token", "").strip() or load_env_token()
        subpath = parsed.path[len("/api/sncf/"):].lstrip("/")
        if not token:
            # Mode sans clé API : utilisation directe des flux officiels Open Data SNCF (GTFS + GTFS-RT)
            if subpath == "stations":
                qs = parse_qs(parsed.query)
                q = qs.get("q", [""])[0]
                limit = int(qs.get("limit", ["25"])[0])
                lat_s = qs.get("lat", [""])[0]
                lon_s = qs.get("lon", [""])[0]
                try:
                    if lat_s and lon_s:
                        result = gtfs_service.nearest_stations(float(lat_s), float(lon_s), limit)
                    else:
                        result = gtfs_service.search_stations(q, limit)
                    self.send_json(200, {"stations": result})
                except Exception as exc:
                    self.send_json(500, {"error": str(exc)})
                return
            if subpath == "journeys":
                qs = parse_qs(parsed.query)
                from_id = qs.get("from", ["stop_area:SNCF:87755223"])[0]
                to_id = qs.get("to", ["stop_area:SNCF:87751008"])[0]
                dt_str = qs.get("datetime", [""])[0]
                count = int(qs.get("count", ["12"])[0])
                try:
                    payload = gtfs_service.get_journeys(from_id, to_id, dt_str, count)
                    self.send_json(200, payload)
                except Exception as exc:
                    self.send_json(200, {"demo": True, "message": f"Fallback démo ({exc})"})
                return
            self.send_json(200, {"demo": True, "message": "Endpoint non supporté sans clé."})
            return

        if not subpath:
            self.send_json(400, {"error": "Endpoint SNCF manquant"})
            return

        target_url = f"{SNCF_BASE_URL}/{subpath}"
        if parsed.query:
            target_url = f"{target_url}?{parsed.query}"

        auth_raw = f"{token}:".encode("utf-8")
        auth_b64 = base64.b64encode(auth_raw).decode("ascii")

        def fetch_upstream(url: str):
            req = urllib.request.Request(
                url,
                headers={
                    "Authorization": f"Basic {auth_b64}",
                    "Accept": "application/json",
                    "User-Agent": "TER-Bandol-Marseille-PWA/1.0",
                },
            )
            return urllib.request.urlopen(req, timeout=12)

        try:
            try:
                resp_ctx = fetch_upstream(target_url)
            except urllib.error.HTTPError as exc:
                if exc.code == 401 and SNCF_BASE_URL != NAVITIA_FALLBACK_URL:
                    fallback_url = f"{NAVITIA_FALLBACK_URL}/{subpath}"
                    if parsed.query:
                        fallback_url = f"{fallback_url}?{parsed.query}"
                    resp_ctx = fetch_upstream(fallback_url)
                else:
                    raise

            with resp_ctx as resp:
                body = resp.read()
                self.send_response(resp.status)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
        except urllib.error.HTTPError as exc:
            err_body = exc.read() or json.dumps({"error": str(exc)}).encode("utf-8")
            self.send_response(exc.code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(err_body)))
            self.end_headers()
            self.wfile.write(err_body)
        except Exception as exc:
            self.send_json(502, {"error": f"Erreur réseau vers api.sncf.com: {exc}"})

    def send_json(self, status_code: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def main():
    push_service.ensure_watcher_started()
    port = int(os.environ.get("PORT", sys.argv[1] if len(sys.argv) > 1 else 8080))
    server = ThreadingHTTPServer(("0.0.0.0", port), PwaProxyHandler)
    print(f"PWA TER Bandol <-> Marseille disponible sur http://localhost:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nArrêt du serveur.")
        server.server_close()


if __name__ == "__main__":
    main()
