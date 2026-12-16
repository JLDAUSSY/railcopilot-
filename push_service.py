"""
Service Web Push pour RailCoPilot :
Surveille en arrière-plan les trains suivis (France SNCF et UK National Rail)
et envoie une notification Push (VAPID) dès qu'une voie est attribuée, qu'un
retard apparaît ou qu'un train est supprimé — même téléphone en veille.
"""

import base64
import json
import os
import threading
import time
from pathlib import Path

import gtfs_service
import uk_rail_service

try:
    from cryptography.hazmat.primitives import serialization
    from py_vapid import Vapid
    from pywebpush import WebPushException, webpush

    HAS_WEBPUSH = True
except ImportError:
    HAS_WEBPUSH = False

CACHE_DIR = Path(__file__).resolve().parent / ".cache"
VAPID_FILE = CACHE_DIR / "vapid.json"
VAPID_PEM_FILE = CACHE_DIR / "vapid_private.pem"
SUBS_FILE = CACHE_DIR / "push_subs.json"

_LOCK = threading.Lock()
_SUBS: dict[str, dict] = {}
_WATCHER_STARTED = False
_VAPID_KEYS: dict[str, str] | None = None


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def get_vapid_keys() -> dict[str, str] | None:
    global _VAPID_KEYS
    if not HAS_WEBPUSH:
        return None
    if _VAPID_KEYS is not None:
        return _VAPID_KEYS

    pub_env = os.environ.get("VAPID_PUBLIC_KEY", "").strip()
    priv_env = os.environ.get("VAPID_PRIVATE_KEY", "").strip()
    if pub_env and priv_env:
        _VAPID_KEYS = {"public": pub_env, "private": priv_env}
        return _VAPID_KEYS

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    if VAPID_FILE.is_file():
        try:
            saved = json.loads(VAPID_FILE.read_text(encoding="utf-8"))
            if saved.get("public") and saved.get("private"):
                _VAPID_KEYS = saved
                return _VAPID_KEYS
        except Exception:
            pass

    vapid = Vapid()
    vapid.generate_keys()
    raw_pub = vapid.public_key.public_bytes(
        encoding=serialization.Encoding.X962,
        format=serialization.PublicFormat.UncompressedPoint,
    )
    raw_priv = vapid.private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    _VAPID_KEYS = {
        "public": _b64url(raw_pub),
        "private": raw_priv.decode("ascii"),
    }
    try:
        VAPID_FILE.write_text(json.dumps(_VAPID_KEYS), encoding="utf-8")
    except Exception:
        pass
    return _VAPID_KEYS


def _save_subs():
    try:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        SUBS_FILE.write_text(json.dumps(_SUBS), encoding="utf-8")
    except Exception:
        pass


def _load_subs():
    if SUBS_FILE.is_file():
        try:
            data = json.loads(SUBS_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                _SUBS.update(data)
        except Exception:
            pass


def subscribe(subscription: dict, watch: dict, uk_key: str = "") -> bool:
    if not HAS_WEBPUSH:
        return False
    endpoint = (subscription or {}).get("endpoint", "").strip()
    if not endpoint:
        return False

    ensure_watcher_started()
    with _LOCK:
        _SUBS[endpoint] = {
            "subscription": subscription,
            "watch": watch,
            "uk_key": uk_key,
            "created_at": time.time(),
        }
        _save_subs()
    return True


def unsubscribe(endpoint: str) -> None:
    if not endpoint:
        return
    with _LOCK:
        if endpoint in _SUBS:
            del _SUBS[endpoint]
            _save_subs()


def _get_vapid_pem_path() -> str | None:
    keys = get_vapid_keys()
    if not keys:
        return None
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    if not VAPID_PEM_FILE.is_file():
        VAPID_PEM_FILE.write_text(keys["private"], encoding="utf-8")
    return str(VAPID_PEM_FILE)


def _send_push(subscription: dict, title: str, body: str) -> bool:
    pem_path = _get_vapid_pem_path()
    if not pem_path:
        return False
    try:
        webpush(
            subscription_info=subscription,
            data=json.dumps({"title": title, "body": body}, ensure_ascii=False),
            vapid_private_key=pem_path,
            vapid_claims={"sub": "mailto:contact@jldapps.local"},
            ttl=300,
        )
        return True
    except WebPushException as exc:
        status = getattr(getattr(exc, "response", None), "status_code", None)
        if status in (404, 410):
            return False
        return True
    except Exception:
        return True


def send_test_push(subscription: dict, lang: str = "fr") -> tuple[bool, str]:
    if not HAS_WEBPUSH:
        return False, "pywebpush non installé sur le serveur"
    endpoint = (subscription or {}).get("endpoint", "").strip()
    if not endpoint:
        return False, "Abonnement Push vide"
    pem_path = _get_vapid_pem_path()
    if not pem_path:
        return False, "Clés VAPID indisponibles"
    title = "RailCoPilot • Test Push"
    body = (
        "Alert, vibration and Push notifications work!"
        if lang == "en"
        else "Alerte, vibration et notification Push opérationnelles !"
    )
    try:
        webpush(
            subscription_info=subscription,
            data=json.dumps({"title": title, "body": body}, ensure_ascii=False),
            vapid_private_key=pem_path,
            vapid_claims={"sub": "mailto:contact@jldapps.local"},
            ttl=60,
        )
        return True, "OK"
    except Exception as exc:
        return False, str(exc)


def _extract_train_state(journey: dict) -> dict:
    sec = (journey.get("sections") or [{}])[0]
    info = sec.get("display_informations") or {}
    dep_str = sec.get("departure_date_time") or journey.get("departure_date_time") or ""
    base_str = sec.get("base_departure_date_time") or ""
    delay_min = 0
    if dep_str and base_str and len(dep_str) >= 13 and len(base_str) >= 13:
        try:
            dh, dm = int(dep_str[9:11]), int(dep_str[11:13])
            bh, bm = int(base_str[9:11]), int(base_str[11:13])
            delay_min = max(0, (dh * 60 + dm) - (bh * 60 + bm))
        except ValueError:
            pass
    status = "ontime"
    if journey.get("status") == "NO_SERVICE":
        status = "cancelled"
    elif delay_min > 0 or journey.get("status") == "SIGNIFICANT_DELAYS":
        status = "delayed"
    return {
        "train_num": info.get("headsign") or "",
        "mode": info.get("commercial_mode") or "",
        "platform": info.get("platform") or "",
        "status": status,
        "delay_minutes": delay_min,
    }


def _check_all_subscriptions():
    with _LOCK:
        items = list(_SUBS.items())
    if not items:
        return

    now = time.time()
    route_cache: dict[tuple, list[dict]] = {}
    to_remove = []

    for endpoint, entry in items:
        # Expire automatiquement après 3 heures
        if now - entry.get("created_at", now) > 3 * 3600:
            to_remove.append(endpoint)
            continue

        watch = entry.get("watch") or {}
        net = watch.get("network", "FR")
        from_id = watch.get("from_id", "")
        to_id = watch.get("to_id", "")
        if not from_id or not to_id:
            continue

        uk_key = entry.get("uk_key") or os.environ.get("UK_RAIL_API_KEY", "").strip()
        cache_key = (net, from_id, to_id, uk_key if net == "UK" else "")
        if cache_key not in route_cache:
            try:
                if net == "UK":
                    if not uk_key:
                        continue
                    data = uk_rail_service.get_journeys(from_id, to_id, uk_key, 0, 12)
                else:
                    data = gtfs_service.get_journeys(from_id, to_id, "", 12)
                route_cache[cache_key] = data.get("journeys") or []
            except Exception:
                route_cache[cache_key] = []

        journeys = route_cache[cache_key]
        target_num = watch.get("train_num", "")
        matched = None
        for j in journeys:
            st = _extract_train_state(j)
            if st["train_num"] == target_num:
                matched = st
                break
        if not matched:
            continue

        lang = watch.get("lang", "fr")
        label = watch.get("train_label") or f"{matched['mode']} {matched['train_num']}".strip()
        prev_plat = watch.get("platform", "")
        prev_status = watch.get("status", "ontime")
        prev_delay = int(watch.get("delay_minutes", 0))

        alerts = []
        if matched["platform"] and matched["platform"] != prev_plat:
            title = "Platform assigned" if lang == "en" else "Voie attribuée"
            word = "Platform" if lang == "en" else "Voie"
            alerts.append((title, f"{label} → {word} {matched['platform']}"))

        if matched["status"] == "cancelled" and prev_status != "cancelled":
            title = "Train cancelled" if lang == "en" else "Train supprimé"
            alerts.append((title, label))
        elif matched["status"] == "delayed" and (
            prev_status != "delayed" or matched["delay_minutes"] > prev_delay
        ):
            title = "Delay detected" if lang == "en" else "Retard détecté"
            body = (
                f"{label} (+{matched['delay_minutes']} min)"
                if matched["delay_minutes"] > 0
                else label
            )
            alerts.append((title, body))

        for title, body in alerts:
            ok = _send_push(entry["subscription"], title, body)
            if not ok:
                to_remove.append(endpoint)
                break

        with _LOCK:
            if endpoint in _SUBS:
                _SUBS[endpoint]["watch"]["platform"] = matched["platform"]
                _SUBS[endpoint]["watch"]["status"] = matched["status"]
                _SUBS[endpoint]["watch"]["delay_minutes"] = matched["delay_minutes"]
                _save_subs()

    if to_remove:
        with _LOCK:
            for ep in to_remove:
                _SUBS.pop(ep, None)
            _save_subs()


def _watch_loop():
    while True:
        time.sleep(30)
        try:
            _check_all_subscriptions()
        except Exception:
            pass


def ensure_watcher_started():
    global _WATCHER_STARTED
    if not HAS_WEBPUSH:
        return
    with _LOCK:
        if _WATCHER_STARTED:
            return
        _load_subs()
        _WATCHER_STARTED = True
    t = threading.Thread(target=_watch_loop, daemon=True)
    t.start()
