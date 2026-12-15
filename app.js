const DEFAULT_BY_NETWORK = {
  FR: {
    A: { id: "stop_area:SNCF:87755223", name: "Bandol", lat: 43.1394, lon: 5.7524 },
    B: { id: "stop_area:SNCF:87751008", name: "Marseille Saint-Charles", lat: 43.3027, lon: 5.3804 }
  },
  UK: {
    A: { id: "PAD", name: "London Paddington (PAD)", lat: 51.5154, lon: -0.1755 },
    B: { id: "RDG", name: "Reading (RDG)", lat: 51.4589, lon: -0.9718 }
  }
};

const STORAGE_KEYS = {
  NETWORK: "ter_bdl_mrs_network",
  DIRECTION: "ter_bdl_mrs_direction",
  STATION_A: "ter_bdl_mrs_station_a",
  STATION_B: "ter_bdl_mrs_station_b",
  UK_STATION_A: "ter_bdl_mrs_uk_station_a",
  UK_STATION_B: "ter_bdl_mrs_uk_station_b",
  GEOLOC: "ter_bdl_mrs_geoloc",
  TOKEN: "ter_bdl_mrs_sncf_token",
  UK_KEY: "ter_bdl_mrs_uk_key",
  PROXY: "ter_bdl_mrs_proxy_url",
  THEME: "ter_bdl_mrs_theme",
  CACHE_PREFIX: "ter_bdl_mrs_cache_"
};

function loadSavedStation(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (parsed?.id && parsed?.name) return parsed;
  } catch {
    // Ignore parse error
  }
  return fallback;
}

function getNetworkStationKeys(net) {
  return net === "UK"
    ? { a: STORAGE_KEYS.UK_STATION_A, b: STORAGE_KEYS.UK_STATION_B }
    : { a: STORAGE_KEYS.STATION_A, b: STORAGE_KEYS.STATION_B };
}

const initialNet = localStorage.getItem(STORAGE_KEYS.NETWORK) === "UK" ? "UK" : "FR";
const initialKeys = getNetworkStationKeys(initialNet);

const state = {
  network: initialNet,
  stationA: loadSavedStation(initialKeys.a, DEFAULT_BY_NETWORK[initialNet].A),
  stationB: loadSavedStation(initialKeys.b, DEFAULT_BY_NETWORK[initialNet].B),
  direction: localStorage.getItem(STORAGE_KEYS.DIRECTION) || "BDL_MRS",
  geolocEnabled: localStorage.getItem(STORAGE_KEYS.GEOLOC) === "true",
  offsetMinutes: 0,
  customDatetime: null,
  trains: [],
  sourceMode: "loading", // "live" | "demo" | "cache" | "error"
  lastUpdated: null,
  deferredPrompt: null,
  expandedIds: new Set(),
  stationLookup: new Map()
};

const els = {
  brandTitle: document.getElementById("brand-title"),
  statusLine: document.getElementById("status-line"),
  geolocBtn: document.getElementById("geoloc-btn"),
  geolocLabel: document.getElementById("geoloc-label"),
  refreshBtn: document.getElementById("refresh-btn"),
  settingsBtn: document.getElementById("settings-btn"),
  dirBdlMrs: document.getElementById("dir-bdl-mrs"),
  dirMrsBdl: document.getElementById("dir-mrs-bdl"),
  swapBtn: document.getElementById("swap-btn"),
  demoBanner: document.getElementById("demo-banner"),
  openSettingsFromBanner: document.getElementById("open-settings-from-banner"),
  installBanner: document.getElementById("install-banner"),
  installBtn: document.getElementById("install-btn"),
  dismissInstallBtn: document.getElementById("dismiss-install-btn"),
  chips: Array.from(document.querySelectorAll(".chip[data-offset]")),
  customTimeBtn: document.getElementById("custom-time-btn"),
  customTimeRow: document.getElementById("custom-time-row"),
  customDatetime: document.getElementById("custom-datetime"),
  applyCustomTime: document.getElementById("apply-custom-time"),
  heroSection: document.getElementById("hero-section"),
  listTitle: document.getElementById("list-title"),
  routeMeta: document.getElementById("route-meta"),
  trainsList: document.getElementById("trains-list"),
  settingsDialog: document.getElementById("settings-dialog"),
  settingsForm: document.getElementById("settings-form"),
  closeSettingsBtn: document.getElementById("close-settings-btn"),
  networkSelect: document.getElementById("network-select"),
  stationAInput: document.getElementById("station-a-input"),
  stationBInput: document.getElementById("station-b-input"),
  stationAList: document.getElementById("station-a-list"),
  stationBList: document.getElementById("station-b-list"),
  nearestStationBtn: document.getElementById("nearest-station-btn"),
  ukKeyInput: document.getElementById("uk-key-input"),
  sncfTokenInput: document.getElementById("sncf-token-input"),
  proxyUrlInput: document.getElementById("proxy-url-input"),
  themeSelect: document.getElementById("theme-select"),
  clearCacheBtn: document.getElementById("clear-cache-btn")
};

function getSettings() {
  return {
    token: (localStorage.getItem(STORAGE_KEYS.TOKEN) || "").trim(),
    ukKey: (localStorage.getItem(STORAGE_KEYS.UK_KEY) || "").trim(),
    proxyUrl: (localStorage.getItem(STORAGE_KEYS.PROXY) || "/api/sncf").trim().replace(/\/$/, ""),
    theme: localStorage.getItem(STORAGE_KEYS.THEME) || "auto"
  };
}

function applyTheme(theme) {
  if (theme === "light" || theme === "dark") {
    document.documentElement.setAttribute("data-theme", theme);
  } else {
    document.documentElement.removeAttribute("data-theme");
  }
}

function formatNavitiaDatetime(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    date.getFullYear() +
    pad(date.getMonth() + 1) +
    pad(date.getDate()) +
    "T" +
    pad(date.getHours()) +
    pad(date.getMinutes()) +
    pad(date.getSeconds())
  );
}

function parseNavitiaDatetime(str) {
  if (!str || str.length < 15) return null;
  const y = Number(str.slice(0, 4));
  const m = Number(str.slice(4, 6)) - 1;
  const d = Number(str.slice(6, 8));
  const hh = Number(str.slice(9, 11));
  const mm = Number(str.slice(11, 13));
  const ss = Number(str.slice(13, 15));
  return new Date(y, m, d, hh, mm, ss);
}

const timeFmt = new Intl.DateTimeFormat("fr-FR", {
  hour: "2-digit",
  minute: "2-digit"
});

function formatTime(date) {
  return date ? timeFmt.format(date) : "--:--";
}

function formatDuration(seconds) {
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h${String(m).padStart(2, "0")}`;
}

function formatCountdown(depDate) {
  const diffMin = Math.round((depDate.getTime() - Date.now()) / 60000);
  if (diffMin <= 0) return "Départ imminent";
  if (diffMin < 60) return `Dans ${diffMin} min`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return `Dans ${h}h${String(m).padStart(2, "0")}`;
}

function shortStationName(name) {
  return (name || "")
    .replace(/\s+\([A-Z]{3}\)$/i, "")
    .replace(/\s+Saint-Charles$/i, "")
    .replace(/\s+Centre$/i, "")
    .trim();
}

function getRouteEndpoints() {
  return state.direction === "BDL_MRS"
    ? { from: state.stationA, to: state.stationB }
    : { from: state.stationB, to: state.stationA };
}

function getQueryDate() {
  if (state.customDatetime) {
    return new Date(state.customDatetime);
  }
  return new Date(Date.now() + state.offsetMinutes * 60000);
}

function parseSncfJourneys(data) {
  const disruptionsMap = new Map();
  if (Array.isArray(data.disruptions)) {
    for (const d of data.disruptions) {
      if (d?.id) disruptionsMap.set(d.id, d);
    }
  }

  const journeys = Array.isArray(data.journeys) ? data.journeys : [];
  const results = [];

  for (let idx = 0; idx < journeys.length; idx++) {
    const j = journeys[idx];
    const sections = Array.isArray(j.sections) ? j.sections : [];
    const pt = sections.find((s) => s.type === "public_transport");
    if (!pt) continue;

    const info = pt.display_informations || {};
    const trainNumber = info.headsign || info.trip_short_name || info.name || "TER";
    const mode = info.commercial_mode || "TER";
    const direction = info.direction || "";

    const dep = parseNavitiaDatetime(pt.departure_date_time || j.departure_date_time);
    const arr = parseNavitiaDatetime(pt.arrival_date_time || j.arrival_date_time);
    const baseDep = parseNavitiaDatetime(pt.base_departure_date_time);
    const baseArr = parseNavitiaDatetime(pt.base_arrival_date_time);

    let delayMinutes = 0;
    if (baseDep && dep) {
      delayMinutes = Math.max(0, Math.round((dep.getTime() - baseDep.getTime()) / 60000));
    }

    const linkedDisruptions = (pt.links || [])
      .filter((l) => l.type === "disruption" && disruptionsMap.has(l.id))
      .map((l) => disruptionsMap.get(l.id));

    const isCancelled =
      j.status === "NO_SERVICE" ||
      linkedDisruptions.some((d) => d.severity?.effect === "NO_SERVICE");

    const hasDelayStatus =
      delayMinutes > 0 ||
      j.status === "SIGNIFICANT_DELAYS" ||
      linkedDisruptions.some((d) => d.severity?.effect === "SIGNIFICANT_DELAYS");

    let cause = "";
    for (const d of linkedDisruptions) {
      if (d.cause) {
        cause = d.cause;
        break;
      }
      const msg = d.messages?.[0]?.text;
      if (msg) {
        cause = msg;
        break;
      }
    }

    const stops = Array.isArray(pt.stop_date_times)
      ? pt.stop_date_times.map((st) => ({
          name: st.stop_point?.name || "Gare",
          time: parseNavitiaDatetime(st.departure_date_time || st.arrival_date_time)
        }))
      : [];

    results.push({
      id: `${trainNumber}_${pt.departure_date_time || idx}`,
      mode,
      trainNumber,
      direction,
      platform: info.platform || "",
      dep,
      arr,
      baseDep,
      baseArr,
      duration: j.duration || (dep && arr ? Math.round((arr - dep) / 1000) : 2520),
      delayMinutes,
      status: isCancelled ? "cancelled" : hasDelayStatus ? "delayed" : "ontime",
      cause,
      stops
    });
  }

  return results;
}

function buildDemoTrains() {
  const base = getQueryDate();
  const isBdlToMrs = state.direction === "BDL_MRS";
  const stopsBdlMrs = [
    "Bandol",
    "Saint-Cyr-Les Lecques - La Ciotat",
    "La Ciotat - Ceyreste",
    "Cassis",
    "Aubagne",
    "La Penne-sur-Huveaune",
    "Marseille-Blancarde",
    "Marseille-St-Charles"
  ];
  const stops = isBdlToMrs ? stopsBdlMrs : [...stopsBdlMrs].reverse();
  const templates = [
    { offset: 11, dur: 43, num: "881412", status: "ontime", delay: 0, cause: "" },
    { offset: 34, dur: 45, num: "881416", status: "delayed", delay: 10, cause: "Difficultés de gestion du trafic" },
    { offset: 64, dur: 42, num: "881420", status: "ontime", delay: 0, cause: "" },
    { offset: 95, dur: 44, num: "881424", status: "cancelled", delay: 0, cause: "Panne matérielle — train supprimé" },
    { offset: 126, dur: 43, num: "881428", status: "ontime", delay: 0, cause: "" },
    { offset: 158, dur: 45, num: "881432", status: "ontime", delay: 0, cause: "" }
  ];

  return templates.map((t, i) => {
    const baseDep = new Date(base.getTime() + t.offset * 60000);
    const dep = new Date(baseDep.getTime() + t.delay * 60000);
    const arr = new Date(dep.getTime() + t.dur * 60000);
    const baseArr = new Date(baseDep.getTime() + t.dur * 60000);
    const stopTimes = stops.map((name, sIdx) => ({
      name,
      time: new Date(dep.getTime() + Math.round((t.dur * 60000 * sIdx) / (stops.length - 1)))
    }));

    return {
      id: `demo_${i}_${t.num}`,
      mode: "TER",
      trainNumber: t.num,
      direction: isBdlToMrs ? "Marseille-St-Charles" : "Toulon",
      dep,
      arr,
      baseDep: t.delay > 0 ? baseDep : null,
      baseArr: t.delay > 0 ? baseArr : null,
      duration: t.dur * 60,
      delayMinutes: t.delay,
      status: t.status,
      cause: t.cause,
      stops: stopTimes
    };
  });
}

function serializeTrainsForCache(trains) {
  return trains.map((t) => ({
    ...t,
    dep: t.dep ? t.dep.toISOString() : null,
    arr: t.arr ? t.arr.toISOString() : null,
    baseDep: t.baseDep ? t.baseDep.toISOString() : null,
    baseArr: t.baseArr ? t.baseArr.toISOString() : null,
    stops: t.stops.map((s) => ({ name: s.name, time: s.time ? s.time.toISOString() : null }))
  }));
}

function hydrateCachedTrains(raw) {
  return raw.map((t) => ({
    ...t,
    dep: t.dep ? new Date(t.dep) : null,
    arr: t.arr ? new Date(t.arr) : null,
    baseDep: t.baseDep ? new Date(t.baseDep) : null,
    baseArr: t.baseArr ? new Date(t.baseArr) : null,
    stops: (t.stops || []).map((s) => ({ name: s.name, time: s.time ? new Date(s.time) : null }))
  }));
}

function saveCache(trains) {
  try {
    const payload = {
      savedAt: new Date().toISOString(),
      trains: serializeTrainsForCache(trains)
    };
    localStorage.setItem(STORAGE_KEYS.CACHE_PREFIX + state.direction, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function loadCache() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CACHE_PREFIX + state.direction);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return {
      savedAt: new Date(parsed.savedAt),
      trains: hydrateCachedTrains(parsed.trains || [])
    };
  } catch {
    return null;
  }
}

async function fetchTrains() {
  els.refreshBtn.classList.add("is-spinning");
  const { from, to } = getRouteEndpoints();
  const queryDate = getQueryDate();
  const { token, ukKey, proxyUrl } = getSettings();

  let url = "";
  const headers = {};
  if (state.network === "UK") {
    const offsetMin = state.customDatetime
      ? Math.round((queryDate.getTime() - Date.now()) / 60000)
      : state.offsetMinutes;
    const params = new URLSearchParams({
      from: from.id,
      to: to.id,
      offset: String(offsetMin),
      count: "12"
    });
    url = `/api/uk/journeys?${params.toString()}`;
    if (ukKey) {
      headers["X-Uk-Rail-Key"] = ukKey;
    }
  } else {
    const params = new URLSearchParams({
      from: from.id,
      to: to.id,
      datetime: formatNavitiaDatetime(queryDate),
      datetime_represents: "departure",
      data_freshness: "realtime",
      max_nb_transfers: "0",
      count: "12",
      min_nb_journeys: "8"
    });
    url = `${proxyUrl}/journeys?${params.toString()}`;
    if (token) {
      headers["X-Sncf-Token"] = token;
    }
  }

  try {
    const res = await fetch(url, { headers });
    if (res.status === 401 || res.status === 403 || res.status === 501) {
      // Missing token on both client and proxy -> show Demo mode
      state.trains = buildDemoTrains();
      state.sourceMode = "demo";
      state.lastUpdated = new Date();
      render();
      return;
    }

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const data = await res.json();
    if (data.demo === true) {
      state.trains = buildDemoTrains();
      state.sourceMode = "demo";
    } else {
      state.trains = parseSncfJourneys(data);
      state.sourceMode = "live";
      saveCache(state.trains);
    }
    state.lastUpdated = new Date();
  } catch (err) {
    const cached = loadCache();
    if (cached && cached.trains.length > 0) {
      state.trains = cached.trains;
      state.sourceMode = "cache";
      state.lastUpdated = cached.savedAt;
    } else {
      state.trains = buildDemoTrains();
      state.sourceMode = "demo";
      state.lastUpdated = new Date();
    }
  } finally {
    els.refreshBtn.classList.remove("is-spinning");
    render();
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function createStatusBadge(train) {
  const badge = el("span", "status-badge");
  if (train.status === "cancelled") {
    badge.classList.add("status-badge--cancelled");
    badge.textContent = "Supprimé";
  } else if (train.status === "delayed") {
    badge.classList.add("status-badge--delay");
    badge.textContent = train.delayMinutes > 0 ? `Retard +${train.delayMinutes} min` : "Retardé";
  } else {
    badge.classList.add("status-badge--ok");
    badge.textContent = "À l'heure";
  }
  return badge;
}

function renderHero(trains) {
  els.heroSection.replaceChildren();
  const nextTrain = trains.find((t) => t.status !== "cancelled") || trains[0];
  if (!nextTrain) return;

  const card = el("article", "hero-card");

  const top = el("div", "hero-card__top");
  top.append(
    el("span", "hero-card__label", "Prochain train"),
    el(
      "span",
      "countdown",
      nextTrain.status === "cancelled" ? "Train supprimé" : formatCountdown(nextTrain.dep)
    )
  );

  const timesRow = el("div", "hero-card__times");
  const pair = el("div", "time-pair");

  if (nextTrain.baseDep && nextTrain.delayMinutes > 0) {
    pair.append(el("span", "time-strike", formatTime(nextTrain.baseDep)));
  }
  const depEl = el("span", "time-main", formatTime(nextTrain.dep));
  if (nextTrain.status === "cancelled") {
    depEl.style.textDecoration = "line-through";
  }
  pair.append(depEl, el("span", "time-arrow", "→"), el("span", "time-arrival", formatTime(nextTrain.arr)));
  timesRow.append(pair, el("span", "duration-pill", formatDuration(nextTrain.duration)));

  const meta = el("div", "hero-card__meta");
  const metaLeft = el("div", "hero-card__meta-left");
  metaLeft.style.display = "flex";
  metaLeft.style.alignItems = "center";
  metaLeft.style.gap = "0.45rem";
  metaLeft.append(el("span", "train-num", `${nextTrain.mode} ${nextTrain.trainNumber}`));
  if (nextTrain.platform) {
    const platPrefix = state.network === "UK" ? "Platform" : "Voie";
    metaLeft.append(el("span", "platform-badge", `${platPrefix} ${nextTrain.platform}`));
  }
  meta.append(metaLeft, createStatusBadge(nextTrain));

  card.append(top, timesRow, meta);

  if (nextTrain.cause) {
    const note = el(
      "p",
      nextTrain.status === "cancelled" ? "disruption-note" : "disruption-note disruption-note--warn",
      nextTrain.cause
    );
    card.append(note);
  }

  els.heroSection.append(card);
}

function renderList(trains) {
  els.trainsList.replaceChildren();
  const { from, to } = getRouteEndpoints();
  els.routeMeta.textContent = `${from.name} → ${to.name}`;

  if (!trains.length) {
    els.trainsList.append(
      el("div", "empty-state", "Aucun TER direct trouvé pour cet horaire. Essayez un autre créneau.")
    );
    return;
  }

  for (const train of trains) {
    const isExpanded = state.expandedIds.has(train.id);
    const card = el("article", "train-card");
    if (train.status === "cancelled") card.classList.add("train-card--cancelled");
    card.dataset.expanded = String(isExpanded);

    const summary = el("button", "train-card__summary");
    summary.type = "button";
    summary.setAttribute("aria-expanded", String(isExpanded));

    const left = el("div", "train-card__left");
    const times = el("div", "train-card__times");
    if (train.baseDep && train.delayMinutes > 0) {
      times.append(el("span", "time-strike", formatTime(train.baseDep)));
    }
    const dep = el("span", "train-card__dep", formatTime(train.dep));
    if (train.status === "cancelled") dep.style.textDecoration = "line-through";
    times.append(
      dep,
      el("span", "train-card__arr", `→ ${formatTime(train.arr)}`),
      el("span", "train-card__dur", `(${formatDuration(train.duration)})`)
    );

    const sub = el("div", "train-card__sub");
    sub.append(el("span", "train-num", `${train.mode} ${train.trainNumber}`));
    if (train.direction) {
      sub.append(el("span", "", `Dir. ${train.direction.split(" (")[0]}`));
    }
    left.append(times, sub);

    const right = el("div", "train-card__right");
    right.append(createStatusBadge(train), el("span", "train-card__chevron", "▼"));

    summary.append(left, right);
    summary.addEventListener("click", () => {
      if (state.expandedIds.has(train.id)) {
        state.expandedIds.delete(train.id);
      } else {
        state.expandedIds.add(train.id);
      }
      renderList(state.trains);
    });

    card.append(summary);

    if (isExpanded) {
      const details = el("div", "train-card__details");
      if (train.cause) {
        details.append(
          el(
            "p",
            train.status === "cancelled" ? "disruption-note" : "disruption-note disruption-note--warn",
            train.cause
          )
        );
      }
      if (train.stops.length) {
        const ul = el("ul", "stops-list");
        for (const s of train.stops) {
          const li = el("li", "stops-list__item");
          li.append(el("span", "", s.name), el("strong", "", formatTime(s.time)));
          ul.append(li);
        }
        details.append(ul);
      }
      card.append(details);
    }

    els.trainsList.append(card);
  }
}

function renderStatus() {
  const shortA = shortStationName(state.stationA.name);
  const shortB = shortStationName(state.stationB.name);
  els.brandTitle.textContent = "RailCoPilot";
  document.title = `RailCoPilot • ${shortA} ↔ ${shortB}`;

  els.dirBdlMrs.querySelector(".direction-tab__from").textContent = shortA;
  els.dirBdlMrs.querySelector(".direction-tab__to").textContent = shortB;
  els.dirMrsBdl.querySelector(".direction-tab__from").textContent = shortB;
  els.dirMrsBdl.querySelector(".direction-tab__to").textContent = shortA;

  const timeStr = state.lastUpdated ? formatTime(state.lastUpdated) : "";
  const liveLabel = state.network === "UK" ? "National Rail UK" : "Temps réel SNCF";
  if (state.sourceMode === "live") {
    els.statusLine.textContent = `${liveLabel} • MàJ ${timeStr}`;
    els.demoBanner.hidden = true;
  } else if (state.sourceMode === "cache") {
    els.statusLine.textContent = `Hors ligne (cache ${timeStr})`;
    els.demoBanner.hidden = true;
  } else if (state.sourceMode === "demo") {
    els.statusLine.textContent = `Mode démo • ${timeStr}`;
    els.demoBanner.hidden = false;
  } else {
    els.statusLine.textContent = "Chargement…";
  }

  const isBdlMrs = state.direction === "BDL_MRS";
  els.dirBdlMrs.setAttribute("aria-selected", String(isBdlMrs));
  els.dirMrsBdl.setAttribute("aria-selected", String(!isBdlMrs));
  els.geolocBtn.setAttribute("aria-pressed", String(state.geolocEnabled));
  els.geolocLabel.textContent = state.geolocEnabled ? "GPS ON" : "GPS OFF";
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

function applyGeolocDirection() {
  if (!state.geolocEnabled || !navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const { latitude, longitude } = pos.coords;
      const a = state.stationA;
      const b = state.stationB;
      if (a.lat && a.lon && b.lat && b.lon) {
        const dA = haversineKm(latitude, longitude, a.lat, a.lon);
        const dB = haversineKm(latitude, longitude, b.lat, b.lon);
        const bestDir = dA <= dB ? "BDL_MRS" : "MRS_BDL";
        if (bestDir !== state.direction) {
          setDirection(bestDir);
        }
      }
    },
    () => {
      state.geolocEnabled = false;
      localStorage.setItem(STORAGE_KEYS.GEOLOC, "false");
      renderStatus();
    },
    { enableHighAccuracy: false, timeout: 6000, maximumAge: 120000 }
  );
}

function render() {
  renderStatus();
  renderHero(state.trains);
  renderList(state.trains);
}

function setDirection(dir) {
  if (state.direction === dir) return;
  state.direction = dir;
  localStorage.setItem(STORAGE_KEYS.DIRECTION, dir);
  state.expandedIds.clear();
  fetchTrains();
}

function initEvents() {
  els.geolocBtn.addEventListener("click", () => {
    if (!navigator.geolocation) {
      els.statusLine.textContent = "Géolocalisation non supportée";
      return;
    }
    state.geolocEnabled = !state.geolocEnabled;
    localStorage.setItem(STORAGE_KEYS.GEOLOC, String(state.geolocEnabled));
    renderStatus();
    if (state.geolocEnabled) {
      applyGeolocDirection();
    }
  });

  function getStationsApiBase(net) {
    return net === "UK" ? "/api/uk" : getSettings().proxyUrl;
  }

  els.nearestStationBtn.addEventListener("click", () => {
    if (!navigator.geolocation) return;
    els.nearestStationBtn.disabled = true;
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const base = getStationsApiBase(els.networkSelect.value);
          const { latitude, longitude } = pos.coords;
          const res = await fetch(`${base}/stations?lat=${latitude}&lon=${longitude}&limit=1`);
          if (res.ok) {
            const data = await res.json();
            const st = data.stations?.[0];
            if (st) {
              state.stationLookup.set(st.name.toLowerCase(), st);
              els.stationAInput.value = st.name;
            }
          }
        } finally {
          els.nearestStationBtn.disabled = false;
        }
      },
      () => {
        els.nearestStationBtn.disabled = false;
      },
      { enableHighAccuracy: false, timeout: 6000 }
    );
  });

  els.dirBdlMrs.addEventListener("click", () => setDirection("BDL_MRS"));
  els.dirMrsBdl.addEventListener("click", () => setDirection("MRS_BDL"));
  els.swapBtn.addEventListener("click", () =>
    setDirection(state.direction === "BDL_MRS" ? "MRS_BDL" : "BDL_MRS")
  );
  els.refreshBtn.addEventListener("click", () => fetchTrains());

  for (const chip of els.chips) {
    chip.addEventListener("click", () => {
      for (const c of els.chips) c.classList.remove("is-active");
      els.customTimeBtn.classList.remove("is-active");
      chip.classList.add("is-active");
      els.customTimeRow.hidden = true;
      state.customDatetime = null;
      state.offsetMinutes = Number(chip.dataset.offset || 0);
      fetchTrains();
    });
  }

  els.customTimeBtn.addEventListener("click", () => {
    for (const c of els.chips) c.classList.remove("is-active");
    els.customTimeBtn.classList.add("is-active");
    els.customTimeRow.hidden = false;
    if (!els.customDatetime.value) {
      const now = new Date();
      now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
      els.customDatetime.value = now.toISOString().slice(0, 16);
    }
  });

  els.applyCustomTime.addEventListener("click", () => {
    if (els.customDatetime.value) {
      state.customDatetime = els.customDatetime.value;
      fetchTrains();
    }
  });

  async function queryStations(q, netOverride) {
    const net = netOverride || els.networkSelect.value || state.network;
    const base = getStationsApiBase(net);
    try {
      const res = await fetch(`${base}/stations?q=${encodeURIComponent(q)}&limit=12`);
      if (!res.ok) return [];
      const data = await res.json();
      const list = Array.isArray(data.stations) ? data.stations : [];
      for (const st of list) {
        state.stationLookup.set(st.name.toLowerCase(), st);
      }
      return list;
    } catch {
      return [];
    }
  }

  function setupStationAutocomplete(inputEl, listEl) {
    let debounceTimer = null;
    let currentItems = [];
    let activeIdx = -1;

    const closeList = () => {
      listEl.hidden = true;
      inputEl.setAttribute("aria-expanded", "false");
      activeIdx = -1;
    };

    const selectItem = (st) => {
      state.stationLookup.set(st.name.toLowerCase(), st);
      inputEl.value = st.name;
      closeList();
    };

    const renderSuggestions = (items, query) => {
      currentItems = items;
      activeIdx = -1;
      listEl.replaceChildren();

      if (!items.length) {
        if (query.length >= 2) {
          listEl.append(el("li", "autocomplete__empty", "Aucune gare trouvée"));
          listEl.hidden = false;
          inputEl.setAttribute("aria-expanded", "true");
        } else {
          closeList();
        }
        return;
      }

      items.forEach((st, idx) => {
        const li = document.createElement("li");
        const btn = el("button", "autocomplete__item", st.name);
        btn.type = "button";
        btn.setAttribute("role", "option");
        btn.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          selectItem(st);
        });
        li.append(btn);
        listEl.append(li);
      });

      listEl.hidden = false;
      inputEl.setAttribute("aria-expanded", "true");
    };

    const updateHighlight = () => {
      const btns = listEl.querySelectorAll(".autocomplete__item");
      btns.forEach((b, i) => b.classList.toggle("is-active", i === activeIdx));
      if (activeIdx >= 0 && btns[activeIdx]) {
        btns[activeIdx].scrollIntoView({ block: "nearest" });
      }
    };

    inputEl.addEventListener("input", () => {
      const val = inputEl.value.trim();
      clearTimeout(debounceTimer);
      if (!val) {
        closeList();
        return;
      }
      debounceTimer = setTimeout(async () => {
        const items = await queryStations(val);
        renderSuggestions(items, val);
      }, 130);
    });

    inputEl.addEventListener("focus", async () => {
      const val = inputEl.value.trim();
      if (val.length >= 1) {
        const items = await queryStations(val);
        renderSuggestions(items, val);
      }
    });

    inputEl.addEventListener("keydown", (e) => {
      if (listEl.hidden || !currentItems.length) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        activeIdx = (activeIdx + 1) % currentItems.length;
        updateHighlight();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        activeIdx = (activeIdx - 1 + currentItems.length) % currentItems.length;
        updateHighlight();
      } else if (e.key === "Enter" && activeIdx >= 0) {
        e.preventDefault();
        selectItem(currentItems[activeIdx]);
      } else if (e.key === "Escape") {
        closeList();
      }
    });

    inputEl.addEventListener("blur", () => {
      setTimeout(closeList, 120);
    });
  }

  setupStationAutocomplete(els.stationAInput, els.stationAList);
  setupStationAutocomplete(els.stationBInput, els.stationBList);

  els.networkSelect.addEventListener("change", () => {
    const net = els.networkSelect.value;
    const keys = getNetworkStationKeys(net);
    const stA = loadSavedStation(keys.a, DEFAULT_BY_NETWORK[net].A);
    const stB = loadSavedStation(keys.b, DEFAULT_BY_NETWORK[net].B);
    els.stationAInput.value = stA.name;
    els.stationBInput.value = stB.name;
    state.stationLookup.set(stA.name.toLowerCase(), stA);
    state.stationLookup.set(stB.name.toLowerCase(), stB);
    els.stationAList.hidden = true;
    els.stationBList.hidden = true;
  });

  const openSettings = () => {
    const s = getSettings();
    els.networkSelect.value = state.network;
    els.stationAInput.value = state.stationA.name;
    els.stationBInput.value = state.stationB.name;
    state.stationLookup.set(state.stationA.name.toLowerCase(), state.stationA);
    state.stationLookup.set(state.stationB.name.toLowerCase(), state.stationB);
    els.ukKeyInput.value = s.ukKey;
    els.sncfTokenInput.value = s.token;
    els.proxyUrlInput.value = s.proxyUrl;
    els.themeSelect.value = s.theme;
    els.settingsDialog.showModal();
  };

  els.settingsBtn.addEventListener("click", openSettings);
  els.openSettingsFromBanner.addEventListener("click", openSettings);
  els.closeSettingsBtn.addEventListener("click", () => els.settingsDialog.close());

  async function resolveStationInput(inputVal, fallback, net) {
    const clean = inputVal.trim();
    if (!clean) return fallback;
    const hit = state.stationLookup.get(clean.toLowerCase());
    if (hit) return hit;
    const found = await queryStations(clean, net);
    return found[0] || fallback;
  }

  els.settingsForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const nextNet = els.networkSelect.value === "UK" ? "UK" : "FR";
    const keys = getNetworkStationKeys(nextNet);
    const defaults = DEFAULT_BY_NETWORK[nextNet];

    const [nextA, nextB] = await Promise.all([
      resolveStationInput(els.stationAInput.value, defaults.A, nextNet),
      resolveStationInput(els.stationBInput.value, defaults.B, nextNet)
    ]);

    const routeChanged =
      nextNet !== state.network ||
      nextA.id !== state.stationA.id ||
      nextB.id !== state.stationB.id;

    state.network = nextNet;
    state.stationA = nextA;
    state.stationB = nextB;
    localStorage.setItem(STORAGE_KEYS.NETWORK, nextNet);
    localStorage.setItem(keys.a, JSON.stringify(nextA));
    localStorage.setItem(keys.b, JSON.stringify(nextB));

    if (routeChanged) {
      localStorage.removeItem(STORAGE_KEYS.CACHE_PREFIX + "BDL_MRS");
      localStorage.removeItem(STORAGE_KEYS.CACHE_PREFIX + "MRS_BDL");
      state.expandedIds.clear();
    }

    localStorage.setItem(STORAGE_KEYS.UK_KEY, els.ukKeyInput.value.trim());
    localStorage.setItem(STORAGE_KEYS.TOKEN, els.sncfTokenInput.value.trim());
    localStorage.setItem(
      STORAGE_KEYS.PROXY,
      els.proxyUrlInput.value.trim() || "/api/sncf"
    );
    const theme = els.themeSelect.value;
    localStorage.setItem(STORAGE_KEYS.THEME, theme);
    applyTheme(theme);
    els.settingsDialog.close();
    fetchTrains();
  });

  els.clearCacheBtn.addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEYS.CACHE_PREFIX + "BDL_MRS");
    localStorage.removeItem(STORAGE_KEYS.CACHE_PREFIX + "MRS_BDL");
    els.settingsDialog.close();
    fetchTrains();
  });

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    state.deferredPrompt = e;
    els.installBanner.hidden = false;
  });

  els.installBtn.addEventListener("click", async () => {
    if (!state.deferredPrompt) return;
    state.deferredPrompt.prompt();
    await state.deferredPrompt.userChoice;
    state.deferredPrompt = null;
    els.installBanner.hidden = true;
  });

  els.dismissInstallBtn.addEventListener("click", () => {
    els.installBanner.hidden = true;
  });

  // Update countdown every 15s and auto-refresh every 60s when visible
  setInterval(() => {
    if (state.trains.length && document.visibilityState === "visible") {
      renderHero(state.trains);
    }
  }, 15000);

  setInterval(() => {
    if (document.visibilityState === "visible" && !state.customDatetime && state.offsetMinutes === 0) {
      fetchTrains();
    }
  }, 60000);
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

applyTheme(getSettings().theme);
initEvents();
registerServiceWorker();
fetchTrains();
applyGeolocDirection();
