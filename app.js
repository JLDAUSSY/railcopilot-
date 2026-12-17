const DEFAULT_BY_NETWORK = {
  FR: {
    A: { id: "stop_area:SNCF:87755223", name: "Bandol", lat: 43.1394, lon: 5.7524 },
    B: { id: "stop_area:SNCF:87751008", name: "Marseille Saint-Charles", lat: 43.3027, lon: 5.3804 }
  },
  UK: {
    A: { id: "CLJ", name: "Clapham Junction (CLJ)", lat: 51.4644, lon: -0.1703 },
    B: { id: "WOK", name: "Woking (WOK)", lat: 51.3186, lon: -0.5567 }
  }
};

const STORAGE_KEYS = {
  NETWORK: "ter_bdl_mrs_network",
  LANG: "ter_bdl_mrs_lang",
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
  lang: localStorage.getItem(STORAGE_KEYS.LANG) === "en" ? "en" : "fr",
  stationA: loadSavedStation(initialKeys.a, DEFAULT_BY_NETWORK[initialNet].A),
  stationB: loadSavedStation(initialKeys.b, DEFAULT_BY_NETWORK[initialNet].B),
  direction: localStorage.getItem(STORAGE_KEYS.DIRECTION) || "BDL_MRS",
  geolocEnabled: localStorage.getItem(STORAGE_KEYS.GEOLOC) === "true",
  offsetMinutes: 0,
  customDatetime: null,
  trains: [],
  watchedTrain: null, // { id, label, status, delayMinutes, platform }
  sourceMode: "loading", // "live" | "demo" | "cache" | "error"
  lastUpdated: null,
  deferredPrompt: null,
  expandedIds: new Set(),
  stationLookup: new Map()
};

const els = {
  brandTitle: document.getElementById("brand-title"),
  statusLine: document.getElementById("status-line"),
  netLogoFr: document.getElementById("net-logo-fr"),
  netLogoUk: document.getElementById("net-logo-uk"),
  wakeBanner: document.getElementById("wake-banner"),
  wakeTitle: document.getElementById("wake-title"),
  wakeSubtitle: document.getElementById("wake-subtitle"),
  ledChrono: document.getElementById("led-chrono"),
  geolocBtn: document.getElementById("geoloc-btn"),
  geolocLabel: document.getElementById("geoloc-label"),
  refreshBtn: document.getElementById("refresh-btn"),
  settingsBtn: document.getElementById("settings-btn"),
  dirBdlMrs: document.getElementById("dir-bdl-mrs"),
  dirMrsBdl: document.getElementById("dir-mrs-bdl"),
  swapBtn: document.getElementById("swap-btn"),
  demoBanner: document.getElementById("demo-banner"),
  demoBannerText: document.getElementById("demo-banner-text"),
  openSettingsFromBanner: document.getElementById("open-settings-from-banner"),
  installBanner: document.getElementById("install-banner"),
  installBannerText: document.getElementById("install-banner-text"),
  installBtn: document.getElementById("install-btn"),
  dismissInstallBtn: document.getElementById("dismiss-install-btn"),
  chips: Array.from(document.querySelectorAll(".chip[data-offset]")),
  chipNow: document.getElementById("chip-now"),
  customTimeBtn: document.getElementById("custom-time-btn"),
  customTimeRow: document.getElementById("custom-time-row"),
  customDatetime: document.getElementById("custom-datetime"),
  applyCustomTime: document.getElementById("apply-custom-time"),
  heroSection: document.getElementById("hero-section"),
  listTitle: document.getElementById("list-title"),
  routeMeta: document.getElementById("route-meta"),
  trainsList: document.getElementById("trains-list"),
  settingsDialog: document.getElementById("settings-dialog"),
  settingsTitle: document.getElementById("settings-title"),
  settingsForm: document.getElementById("settings-form"),
  closeSettingsBtn: document.getElementById("close-settings-btn"),
  langLabel: document.getElementById("lang-label"),
  langBtnFr: document.getElementById("lang-btn-fr"),
  langBtnEn: document.getElementById("lang-btn-en"),
  labelNetwork: document.getElementById("label-network"),
  networkSelect: document.getElementById("network-select"),
  optNetFr: document.getElementById("opt-net-fr"),
  optNetUk: document.getElementById("opt-net-uk"),
  labelStationA: document.getElementById("label-station-a"),
  labelStationB: document.getElementById("label-station-b"),
  stationAInput: document.getElementById("station-a-input"),
  stationBInput: document.getElementById("station-b-input"),
  stationAList: document.getElementById("station-a-list"),
  stationBList: document.getElementById("station-b-list"),
  nearestStationBtn: document.getElementById("nearest-station-btn"),
  helpStations: document.getElementById("help-stations"),
  labelUkKey: document.getElementById("label-uk-key"),
  ukKeyInput: document.getElementById("uk-key-input"),
  helpUkKey: document.getElementById("help-uk-key"),
  labelSncfKey: document.getElementById("label-sncf-key"),
  sncfTokenInput: document.getElementById("sncf-token-input"),
  helpSncfKey: document.getElementById("help-sncf-key"),
  labelProxyUrl: document.getElementById("label-proxy-url"),
  proxyUrlInput: document.getElementById("proxy-url-input"),
  helpProxyUrl: document.getElementById("help-proxy-url"),
  labelTheme: document.getElementById("label-theme"),
  themeSelect: document.getElementById("theme-select"),
  optThemeAuto: document.getElementById("opt-theme-auto"),
  optThemeLight: document.getElementById("opt-theme-light"),
  optThemeDark: document.getElementById("opt-theme-dark"),
  testPushBtn: document.getElementById("test-push-btn"),
  pushTestStatus: document.getElementById("push-test-status"),
  clearCacheBtn: document.getElementById("clear-cache-btn"),
  saveSettingsBtn: document.getElementById("save-settings-btn"),
  stationMapBtn: document.getElementById("station-map-btn"),
  mapDialog: document.getElementById("map-dialog"),
  mapDialogTitle: document.getElementById("map-dialog-title"),
  closeMapBtn: document.getElementById("close-map-btn"),
  mapTabFrom: document.getElementById("map-tab-from"),
  mapTabTo: document.getElementById("map-tab-to"),
  mapPlatforms: document.getElementById("map-platforms"),
  stationMapFrame: document.getElementById("station-map-frame"),
  mapOfficialLink: document.getElementById("map-official-link"),
  mapOrmLink: document.getElementById("map-orm-link"),
  mapOsmLink: document.getElementById("map-osm-link")
};

const I18N = {
  fr: {
    liveSncf: "Temps réel SNCF",
    liveUk: "National Rail UK",
    updatedAt: "MàJ",
    offlineCache: "Hors ligne (cache",
    demoMode: "Mode démo",
    loading: "Chargement…",
    demoBannerHtml: "<strong>Mode démonstration</strong> — Horaires d'exemple. Ajoutez votre clé API dans les Réglages pour les données temps réel.",
    configure: "Configurer",
    installBannerHtml: "<strong>Installer l'app</strong> — Accès direct depuis l'écran d'accueil.",
    install: "Installer",
    now: "Maintenant",
    timeCustom: "Heure…",
    nextTrain: "Prochain train",
    departingNow: "Départ imminent",
    inTime: "Dans",
    trainCancelled: "Train supprimé",
    cancelled: "Supprimé",
    delayedPlus: "Retard +",
    delayed: "Retardé",
    onTime: "À l'heure",
    platform: "Voie",
    nextDepartures: "Prochains départs",
    noTrains: "Aucun train direct trouvé pour cet horaire. Essayez un autre créneau.",
    dirPrefix: "Dir.",
    noStationFound: "Aucune gare trouvée",
    geolocUnsupported: "Géolocalisation non supportée",
    settingsTitle: "Réglages & Affichage",
    langLabel: "Langue / Language",
    networkLabel: "Réseau ferroviaire",
    netFr: "🇫🇷 France (SNCF — sans clé)",
    netUk: "🇬🇧 Royaume-Uni (National Rail)",
    stationA: "Gare A (trajet aller)",
    stationB: "Gare B (trajet retour)",
    stationAPlaceholder: "Tapez les premières lettres (ex : Bandol)",
    stationBPlaceholder: "Tapez les premières lettres (ex : Marseille)",
    nearestBtn: "📍 Proche",
    helpStations: "Tapez les premières lettres d'une gare puis choisissez dans la liste.",
    ukKeyLabel: "Clé API UK (Rail Data Marketplace)",
    ukKeyPlaceholder: "Consumer Key National Rail",
    helpUkKeyHtml: "Nécessaire uniquement pour le réseau <strong>🇬🇧 Royaume-Uni</strong> (onglet <em>API access → Consumer key</em> sur raildata.org.uk).",
    sncfKeyLabel: "Clé API SNCF (optionnelle)",
    sncfKeyPlaceholder: "Laissez vide pour le mode Open Data sans clé",
    helpSncfKeyHtml: "Par défaut, l'application utilise gratuitement et <strong>sans clé</strong> les flux officiels SNCF Open Data (GTFS + GTFS-RT via <code>transport.data.gouv.fr</code>).",
    proxyLabel: "Point d'accès API",
    helpProxyHtml: "Par défaut <code>/api/sncf</code> (proxy local <code>server.py</code> ou serverless).",
    themeLabel: "Thème",
    themeAuto: "Automatique (système)",
    themeLight: "Clair (plein soleil)",
    themeDark: "Sombre",
    clearCache: "Vider le cache",
    save: "Enregistrer",
    refreshTitle: "Actualiser",
    settingsBtnTitle: "Réglages",
    swapTitle: "Inverser",
    watchBtn: "🔔 Suivre",
    watchingBtn: "🔔 Suivi actif",
    notifPlatformTitle: "Voie attribuée",
    notifDelayTitle: "Retard détecté",
    notifCancelTitle: "Train supprimé",
    wakeTitle: "Réveil du serveur en cours…",
    wakeSubtitle: "Dernier trajet affiché en attendant (~30 s max).",
    testPushBtn: "🔔 Tester Push",
    testPushOk: "✓ Bip, vibration et Push envoyés par le serveur !",
    testPushDenied: "Permission notifications refusée dans le navigateur.",
    testPushNoSw: "Web Push non disponible sur ce navigateur.",
    mapBtn: "🗺️ Plan",
    mapTitle: "Plan des quais",
    mapOfficial: "Plan officiel",
    mapOpenFull: "Ouvrir en grand",
    mapPlatformsLoading: "Recherche des quais OSM…",
    mapPlatformsFound: "Quais OSM :",
    mapPlatformsNone: "N° de quais non renseignés sur OSM pour cette gare (voir OpenRailwayMap / Plan officiel)."
  },
  en: {
    liveSncf: "Live SNCF",
    liveUk: "National Rail UK",
    updatedAt: "Updated",
    offlineCache: "Offline (cached",
    demoMode: "Demo mode",
    loading: "Loading…",
    demoBannerHtml: "<strong>Demo mode</strong> — Sample schedules. Add your API key in Settings for live real-time data.",
    configure: "Settings",
    installBannerHtml: "<strong>Install app</strong> — Quick access from your home screen.",
    install: "Install",
    now: "Now",
    timeCustom: "Time…",
    nextTrain: "Next train",
    departingNow: "Departing now",
    inTime: "In",
    trainCancelled: "Train cancelled",
    cancelled: "Cancelled",
    delayedPlus: "Delayed +",
    delayed: "Delayed",
    onTime: "On time",
    platform: "Platform",
    nextDepartures: "Next departures",
    noTrains: "No direct trains found for this time. Try another slot.",
    dirPrefix: "To",
    noStationFound: "No station found",
    geolocUnsupported: "Geolocation not supported",
    settingsTitle: "Settings & Display",
    langLabel: "Language / Langue",
    networkLabel: "Rail network",
    netFr: "🇫🇷 France (SNCF — keyless)",
    netUk: "🇬🇧 United Kingdom (National Rail)",
    stationA: "Station A (outbound)",
    stationB: "Station B (return)",
    stationAPlaceholder: "Type first letters (e.g. Clapham Junction)",
    stationBPlaceholder: "Type first letters (e.g. Woking)",
    nearestBtn: "📍 Nearest",
    helpStations: "Type the first letters of a station and pick from the list.",
    ukKeyLabel: "UK API Key (Rail Data Marketplace)",
    ukKeyPlaceholder: "National Rail Consumer Key",
    helpUkKeyHtml: "Required only for <strong>🇬🇧 United Kingdom</strong> (<em>API access → Consumer key</em> on raildata.org.uk).",
    sncfKeyLabel: "SNCF API Key (optional)",
    sncfKeyPlaceholder: "Leave empty for keyless Open Data mode",
    helpSncfKeyHtml: "By default, the app uses official SNCF Open Data feeds <strong>free and keyless</strong> (GTFS + GTFS-RT via <code>transport.data.gouv.fr</code>).",
    proxyLabel: "API endpoint",
    helpProxyHtml: "Default <code>/api/sncf</code> (local <code>server.py</code> proxy or serverless).",
    themeLabel: "Theme",
    themeAuto: "Auto (system)",
    themeLight: "Light (daylight)",
    themeDark: "Dark",
    clearCache: "Clear cache",
    save: "Save",
    refreshTitle: "Refresh",
    settingsBtnTitle: "Settings",
    swapTitle: "Swap",
    watchBtn: "🔔 Watch",
    watchingBtn: "🔔 Watching",
    notifPlatformTitle: "Platform assigned",
    notifDelayTitle: "Delay detected",
    notifCancelTitle: "Train cancelled",
    wakeTitle: "Waking up server…",
    wakeSubtitle: "Showing last trip while waiting (~30 s max).",
    testPushBtn: "🔔 Test Push",
    testPushOk: "✓ Beep, vibration and Push sent by server!",
    testPushDenied: "Notification permission denied in browser.",
    testPushNoSw: "Web Push not available in this browser.",
    mapBtn: "🗺️ Map",
    mapTitle: "Platform map",
    mapOfficial: "Official map",
    mapOpenFull: "Open full map",
    mapPlatformsLoading: "Looking up OSM platforms…",
    mapPlatformsFound: "OSM platforms:",
    mapPlatformsNone: "Platform numbers not mapped in OSM for this station (try OpenRailwayMap / Official map)."
  }
};

function t(key) {
  return (I18N[state.lang] && I18N[state.lang][key]) || I18N.fr[key] || key;
}

function applyLanguage(lang) {
  state.lang = lang === "en" ? "en" : "fr";
  document.documentElement.lang = state.lang;
  els.langBtnFr.setAttribute("aria-pressed", String(state.lang === "fr"));
  els.langBtnEn.setAttribute("aria-pressed", String(state.lang === "en"));

  els.demoBannerText.innerHTML = t("demoBannerHtml");
  els.openSettingsFromBanner.textContent = t("configure");
  els.installBannerText.innerHTML = t("installBannerHtml");
  els.installBtn.textContent = t("install");
  els.chipNow.textContent = t("now");
  els.customTimeBtn.textContent = t("timeCustom");
  els.listTitle.textContent = t("nextDepartures");
  els.refreshBtn.title = t("refreshTitle");
  els.settingsBtn.title = t("settingsBtnTitle");
  els.swapBtn.title = t("swapTitle");

  els.settingsTitle.textContent = t("settingsTitle");
  els.langLabel.textContent = t("langLabel");
  els.labelNetwork.textContent = t("networkLabel");
  els.optNetFr.textContent = t("netFr");
  els.optNetUk.textContent = t("netUk");
  els.labelStationA.textContent = t("stationA");
  els.labelStationB.textContent = t("stationB");
  els.stationAInput.placeholder = t("stationAPlaceholder");
  els.stationBInput.placeholder = t("stationBPlaceholder");
  els.nearestStationBtn.textContent = t("nearestBtn");
  els.helpStations.textContent = t("helpStations");
  els.labelUkKey.textContent = t("ukKeyLabel");
  els.ukKeyInput.placeholder = t("ukKeyPlaceholder");
  els.helpUkKey.innerHTML = t("helpUkKeyHtml");
  els.labelSncfKey.textContent = t("sncfKeyLabel");
  els.sncfTokenInput.placeholder = t("sncfKeyPlaceholder");
  els.helpSncfKey.innerHTML = t("helpSncfKeyHtml");
  els.labelProxyUrl.textContent = t("proxyLabel");
  els.helpProxyUrl.innerHTML = t("helpProxyHtml");
  els.labelTheme.textContent = t("themeLabel");
  els.optThemeAuto.textContent = t("themeAuto");
  els.optThemeLight.textContent = t("themeLight");
  els.optThemeDark.textContent = t("themeDark");
  els.clearCacheBtn.textContent = t("clearCache");
  els.saveSettingsBtn.textContent = t("save");
  els.testPushBtn.textContent = t("testPushBtn");
  els.stationMapBtn.textContent = t("mapBtn");
  els.mapDialogTitle.textContent = t("mapTitle");
  els.mapOfficialLink.textContent = t("mapOfficial");
  els.mapOsmLink.textContent = t("mapOpenFull");
  els.wakeTitle.textContent = t("wakeTitle");
  els.wakeSubtitle.textContent = t("wakeSubtitle");
}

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
  if (diffMin <= 0) return t("departingNow");
  if (diffMin < 60) return `${t("inTime")} ${diffMin} min`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return `${t("inTime")} ${h}h${String(m).padStart(2, "0")}`;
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
      hall: info.hall || "",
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

const SEG_MAP = {
  "0": [1, 1, 1, 1, 1, 1, 0],
  "1": [0, 1, 1, 0, 0, 0, 0],
  "2": [1, 1, 0, 1, 1, 0, 1],
  "3": [1, 1, 1, 1, 0, 0, 1],
  "4": [0, 1, 1, 0, 0, 1, 1],
  "5": [1, 0, 1, 1, 0, 1, 1],
  "6": [1, 0, 1, 1, 1, 1, 1],
  "7": [1, 1, 1, 0, 0, 0, 0],
  "8": [1, 1, 1, 1, 1, 1, 1],
  "9": [1, 1, 1, 1, 0, 1, 1]
};

function renderLedDigit(char, withDot) {
  const segs = SEG_MAP[char] || SEG_MAP["0"];
  const paths = [
    "M5,3 L17,3 L15,6 L7,6 Z",
    "M18,4 L20,6 L20,17 L18,19 L16,17 L16,6 Z",
    "M18,21 L20,23 L20,34 L18,36 L16,34 L16,23 Z",
    "M5,37 L17,37 L15,34 L7,34 Z",
    "M4,21 L6,23 L6,34 L4,36 L2,34 L2,23 Z",
    "M4,4 L6,6 L6,17 L4,19 L2,17 L2,6 Z",
    "M5,20 L7,18 L15,18 L17,20 L15,22 L7,22 Z"
  ];
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 40");
  svg.classList.add("led-digit");
  paths.forEach((d, i) => {
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", d);
    p.classList.add("led-seg");
    if (segs[i]) p.classList.add("on");
    svg.appendChild(p);
  });
  const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  dot.setAttribute("cx", "22");
  dot.setAttribute("cy", "36");
  dot.setAttribute("r", "1.8");
  dot.classList.add("led-seg");
  if (withDot) dot.classList.add("on");
  svg.appendChild(dot);
  return svg;
}

function updateLedChrono(elapsedMs) {
  const totalCs = Math.min(9999, Math.floor(elapsedMs / 10));
  const sec = String(Math.floor(totalCs / 100)).padStart(2, "0");
  const cs = String(totalCs % 100).padStart(2, "0");
  els.ledChrono.replaceChildren(
    renderLedDigit(sec[0], false),
    renderLedDigit(sec[1], true),
    renderLedDigit(cs[0], false),
    renderLedDigit(cs[1], false)
  );
}

async function fetchTrains() {
  els.refreshBtn.classList.add("is-spinning");
  const { from, to } = getRouteEndpoints();
  const queryDate = getQueryDate();
  const { token, ukKey, proxyUrl } = getSettings();

  const startedAt = performance.now();
  let wakeInterval = null;
  const wakeDelayTimer = setTimeout(() => {
    els.wakeBanner.hidden = false;
    updateLedChrono(performance.now() - startedAt);
    wakeInterval = setInterval(() => {
      updateLedChrono(performance.now() - startedAt);
    }, 50);
  }, 1500);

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
    clearTimeout(wakeDelayTimer);
    if (wakeInterval) clearInterval(wakeInterval);
    els.wakeBanner.hidden = true;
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
    badge.textContent = t("cancelled");
  } else if (train.status === "delayed") {
    badge.classList.add("status-badge--delay");
    badge.textContent = train.delayMinutes > 0 ? `${t("delayedPlus")}${train.delayMinutes} min` : t("delayed");
  } else {
    badge.classList.add("status-badge--ok");
    badge.textContent = t("onTime");
  }
  return badge;
}

function triggerTrainAlert(title, body) {
  if (navigator.vibrate) {
    navigator.vibrate([250, 100, 250, 100, 300]);
  }
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      [
        { freq: 880, start: 0, dur: 0.18 },
        { freq: 1175, start: 0.22, dur: 0.26 }
      ].forEach(({ freq, start, dur }) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.35, ctx.currentTime + start);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + start);
        osc.stop(ctx.currentTime + start + dur);
      });
    }
  } catch {
    // Ignore audio context restriction
  }
  if ("Notification" in window && Notification.permission === "granted") {
    try {
      new Notification(title, {
        body,
        icon: "./icons/icon-192.png",
        tag: "railcopilot-watch",
        renotify: true
      });
    } catch {
      // Ignore if SW notification required
    }
  }
  els.statusLine.textContent = `${title} • ${body}`;
}

function checkWatchedTrainChanges() {
  if (!state.watchedTrain) return;
  const current = state.trains.find((tr) => tr.id === state.watchedTrain.id);
  if (!current) return;

  const prev = state.watchedTrain;
  const trainLabel = `${current.mode} ${current.trainNumber}`;

  if (current.platform && current.platform !== prev.platform) {
    triggerTrainAlert(
      t("notifPlatformTitle"),
      `${trainLabel} → ${t("platform")} ${current.platform}`
    );
  }
  if (current.status === "cancelled" && prev.status !== "cancelled") {
    triggerTrainAlert(t("notifCancelTitle"), trainLabel);
  } else if (
    current.status === "delayed" &&
    (prev.status !== "delayed" || current.delayMinutes > prev.delayMinutes)
  ) {
    const msg =
      current.delayMinutes > 0
        ? `${trainLabel} (+${current.delayMinutes} min)`
        : trainLabel;
    triggerTrainAlert(t("notifDelayTitle"), msg);
  }

  state.watchedTrain = {
    id: current.id,
    label: trainLabel,
    status: current.status,
    delayMinutes: current.delayMinutes,
    platform: current.platform
  };
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

async function ensureFreshPushSubscription(publicKey) {
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  const savedKey = localStorage.getItem("railcopilot_vapid_pub") || "";
  if (sub && savedKey !== publicKey) {
    try {
      await sub.unsubscribe();
    } catch {
      // Ignore
    }
    sub = null;
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey)
    });
    localStorage.setItem("railcopilot_vapid_pub", publicKey);
  }
  return sub;
}

async function subscribeServerPush(train) {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
  try {
    const res = await fetch("/api/push/vapid-public-key");
    if (!res.ok) return;
    const { available, publicKey } = await res.json();
    if (!available || !publicKey) return;

    const sub = await ensureFreshPushSubscription(publicKey);

    const { from, to } = getRouteEndpoints();
    const { ukKey } = getSettings();
    const headers = { "Content-Type": "application/json" };
    if (ukKey) headers["X-Uk-Rail-Key"] = ukKey;

    await fetch("/api/push/subscribe", {
      method: "POST",
      headers,
      body: JSON.stringify({
        subscription: sub.toJSON(),
        watch: {
          network: state.network,
          from_id: from.id,
          to_id: to.id,
          train_id: train.id,
          train_num: train.trainNumber,
          train_label: `${train.mode} ${train.trainNumber}`.trim(),
          status: train.status,
          delay_minutes: train.delayMinutes,
          platform: train.platform,
          lang: state.lang
        }
      })
    });
  } catch {
    // Fallback sur le suivi in-page si Push indisponible
  }
}

async function unsubscribeServerPush() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    await fetch("/api/push/unsubscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: sub.endpoint })
    });
  } catch {
    // Ignore
  }
}

function renderHero(trains) {
  els.heroSection.replaceChildren();
  const nextTrain = trains.find((t) => t.status !== "cancelled") || trains[0];
  if (!nextTrain) return;

  const card = el("article", "hero-card");

  const isWatching = state.watchedTrain?.id === nextTrain.id;
  const watchBtn = el("button", "watch-btn", isWatching ? t("watchingBtn") : t("watchBtn"));
  watchBtn.type = "button";
  watchBtn.setAttribute("aria-pressed", String(isWatching));
  watchBtn.addEventListener("click", async () => {
    if (isWatching) {
      state.watchedTrain = null;
      unsubscribeServerPush();
      renderHero(state.trains);
      return;
    }
    if ("Notification" in window && Notification.permission === "default") {
      try {
        await Notification.requestPermission();
      } catch {
        // Ignore
      }
    }
    state.watchedTrain = {
      id: nextTrain.id,
      label: `${nextTrain.mode} ${nextTrain.trainNumber}`,
      status: nextTrain.status,
      delayMinutes: nextTrain.delayMinutes,
      platform: nextTrain.platform
    };
    subscribeServerPush(nextTrain);
    renderHero(state.trains);
  });

  const top = el("div", "hero-card__top");
  const topRight = el("div", "hero-card__top-right");
  topRight.append(
    el(
      "span",
      "countdown",
      nextTrain.status === "cancelled" ? t("trainCancelled") : formatCountdown(nextTrain.dep)
    ),
    watchBtn
  );
  top.append(el("span", "hero-card__label", t("nextTrain")), topRight);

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
  metaLeft.append(el("span", "train-num", `${nextTrain.mode} ${nextTrain.trainNumber}`));
  const platText =
    nextTrain.hall && nextTrain.platform
      ? `Hall ${nextTrain.hall} • ${t("platform")} ${nextTrain.platform}`
      : nextTrain.hall
        ? `Hall ${nextTrain.hall} • ${t("platform")} —`
        : nextTrain.platform
          ? `${t("platform")} ${nextTrain.platform}`
          : "";
  if (platText) {
    metaLeft.append(el("span", "platform-badge", platText));
  }

  const midVis = el("div", "hero-card__train-mid");
  midVis.setAttribute("aria-hidden", "true");
  const visImg = document.createElement("img");
  visImg.className = "hero-card__train-vis";
  const modeStr = `${nextTrain.mode || ""} ${nextTrain.trainNumber || ""}`.toLowerCase();
  visImg.src =
    modeStr.includes("tgv") || modeStr.includes("inoui") || modeStr.includes("ouigo")
      ? "./icons/vis-tgv.png"
      : state.network === "UK"
        ? "./icons/vis-swr.png"
        : "./icons/vis-ter.png";
  visImg.alt = "";
  midVis.append(visImg);

  meta.append(metaLeft, midVis, createStatusBadge(nextTrain));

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
      el("div", "empty-state", t("noTrains"))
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
      sub.append(el("span", "", `${t("dirPrefix")} ${train.direction.split(" (")[0]}`));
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
  const liveLabel = state.network === "UK" ? t("liveUk") : t("liveSncf");
  if (state.sourceMode === "live") {
    els.statusLine.textContent = `${liveLabel} • ${t("updatedAt")} ${timeStr}`;
    els.demoBanner.hidden = true;
  } else if (state.sourceMode === "cache") {
    els.statusLine.textContent = `${t("offlineCache")} ${timeStr})`;
    els.demoBanner.hidden = true;
  } else if (state.sourceMode === "demo") {
    els.statusLine.textContent = `${t("demoMode")} • ${timeStr}`;
    els.demoBanner.hidden = false;
  } else {
    els.statusLine.textContent = t("loading");
  }

  els.netLogoFr.classList.toggle("is-active", state.network === "FR");
  els.netLogoUk.classList.toggle("is-active", state.network === "UK");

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
  checkWatchedTrainChanges();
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

function switchNetwork(net) {
  if (state.network === net) return;
  const keys = getNetworkStationKeys(net);
  state.network = net;
  state.stationA = loadSavedStation(keys.a, DEFAULT_BY_NETWORK[net].A);
  state.stationB = loadSavedStation(keys.b, DEFAULT_BY_NETWORK[net].B);
  state.expandedIds.clear();
  localStorage.setItem(STORAGE_KEYS.NETWORK, net);
  fetchTrains();
}

function initEvents() {
  els.netLogoFr.addEventListener("click", () => switchNetwork("FR"));
  els.netLogoUk.addEventListener("click", () => switchNetwork("UK"));

  els.langBtnFr.addEventListener("click", () => {
    localStorage.setItem(STORAGE_KEYS.LANG, "fr");
    applyLanguage("fr");
    render();
  });
  els.langBtnEn.addEventListener("click", () => {
    localStorage.setItem(STORAGE_KEYS.LANG, "en");
    applyLanguage("en");
    render();
  });

  els.geolocBtn.addEventListener("click", () => {
    if (!navigator.geolocation) {
      els.statusLine.textContent = t("geolocUnsupported");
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
          listEl.append(el("li", "autocomplete__empty", t("noStationFound")));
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

  els.closeMapBtn.addEventListener("click", () => els.mapDialog.close());

  function toSncfStationSlug(name) {
    return String(name || "")
      .replace(/\s*\([^)]*\)\s*$/i, "")
      .replace(/^gare\s+(de\s+|d['’])/i, "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/['’]/g, "-")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  const stationPlatformsCache = new Map();
  let latestMapReqId = 0;

  async function fetchStationPlatforms(lat, lon) {
    const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
    if (stationPlatformsCache.has(key)) return stationPlatformsCache.get(key);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    try {
      const q = `[out:json][timeout:6];(node(around:220,${lat},${lon})["railway"="platform"];way(around:220,${lat},${lon})["railway"="platform"];way(around:220,${lat},${lon})["public_transport"="platform"];relation(around:220,${lat},${lon})["public_transport"="platform"];);out tags;`;
      const res = await fetch(
        `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(q)}`,
        { signal: ctrl.signal }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const set = new Set();
      for (const el of data.elements || []) {
        const raw = el.tags?.ref || el.tags?.local_ref || "";
        for (const part of String(raw).split(/[;,/]+/)) {
          const clean = part.trim();
          if (clean) set.add(clean);
        }
      }
      const list = Array.from(set).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })
      );
      stationPlatformsCache.set(key, list);
      return list;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function renderPlatformsStrip(platforms) {
    if (!els.mapPlatforms) return;
    if (!platforms || platforms.length === 0) {
      els.mapPlatforms.textContent = t("mapPlatformsNone");
      return;
    }
    els.mapPlatforms.innerHTML = "";
    const label = document.createElement("span");
    label.textContent = t("mapPlatformsFound");
    els.mapPlatforms.appendChild(label);
    for (const ref of platforms) {
      const chip = document.createElement("span");
      chip.className = "map-platform-chip";
      chip.textContent = state.lang === "en" ? `Plat. ${ref}` : `Quai ${ref}`;
      els.mapPlatforms.appendChild(chip);
    }
  }

  async function renderStationMap(station) {
    const reqId = ++latestMapReqId;
    if (els.mapPlatforms) els.mapPlatforms.textContent = t("mapPlatformsLoading");

    let target = station;
    if (!target.lat || !target.lon) {
      const found = await queryStations(shortStationName(target.name), state.network);
      if (found[0]?.lat) {
        target = { ...target, lat: found[0].lat, lon: found[0].lon };
      }
    }
    if (reqId !== latestMapReqId) return;

    const lat = Number(target.lat || 43.3027);
    const lon = Number(target.lon || 5.3804);
    const dLon = 0.0024;
    const dLat = 0.0014;
    const bbox = `${lon - dLon},${lat - dLat},${lon + dLon},${lat + dLat}`;
    els.stationMapFrame.src = `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(bbox)}&layer=transportmap&marker=${lat},${lon}`;
    els.mapOsmLink.href = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=18/${lat}/${lon}`;
    if (els.mapOrmLink) {
      const ormLang = state.lang === "en" ? "en" : "fr";
      els.mapOrmLink.href = `https://www.openrailwaymap.org/?lang=${ormLang}&lat=${lat}&lon=${lon}&zoom=18&style=standard`;
    }

    if (state.network === "UK") {
      const crs = (target.id || "").toLowerCase();
      els.mapOfficialLink.href = `https://www.nationalrail.co.uk/stations/${encodeURIComponent(crs)}/`;
    } else {
      const slug = toSncfStationSlug(target.name);
      els.mapOfficialLink.href = slug
        ? `https://www.garesetconnexions.sncf/fr/gares-services/${encodeURIComponent(slug)}`
        : "https://www.garesetconnexions.sncf/fr/gares-services";
    }

    const platforms = await fetchStationPlatforms(lat, lon);
    if (reqId !== latestMapReqId) return;
    renderPlatformsStrip(platforms);
  }

  els.stationMapBtn.addEventListener("click", () => {
    const { from, to } = getRouteEndpoints();
    els.mapTabFrom.textContent = shortStationName(from.name);
    els.mapTabTo.textContent = shortStationName(to.name);
    els.mapTabFrom.setAttribute("aria-selected", "true");
    els.mapTabTo.setAttribute("aria-selected", "false");
    renderStationMap(from);
    els.mapDialog.showModal();
  });

  els.mapTabFrom.addEventListener("click", () => {
    const { from } = getRouteEndpoints();
    els.mapTabFrom.setAttribute("aria-selected", "true");
    els.mapTabTo.setAttribute("aria-selected", "false");
    renderStationMap(from);
  });

  els.mapTabTo.addEventListener("click", () => {
    const { to } = getRouteEndpoints();
    els.mapTabFrom.setAttribute("aria-selected", "false");
    els.mapTabTo.setAttribute("aria-selected", "true");
    renderStationMap(to);
  });

  els.testPushBtn.addEventListener("click", async () => {
    els.pushTestStatus.hidden = false;
    els.pushTestStatus.textContent = "…";
    triggerTrainAlert("RailCoPilot", "Test bip & vibration");

    if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      els.pushTestStatus.textContent = t("testPushNoSw");
      return;
    }

    if (Notification.permission === "default") {
      try {
        await Notification.requestPermission();
      } catch {
        // Ignore
      }
    }
    if (Notification.permission !== "granted") {
      els.pushTestStatus.textContent = t("testPushDenied");
      return;
    }

    try {
      const keyRes = await fetch("/api/push/vapid-public-key");
      const { available, publicKey } = await keyRes.json();
      if (!available || !publicKey) {
        els.pushTestStatus.textContent = "Serveur Push non disponible (pywebpush).";
        return;
      }
      const sub = await ensureFreshPushSubscription(publicKey);
      const testRes = await fetch("/api/push/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription: sub.toJSON(), lang: state.lang })
      });
      const result = await testRes.json();
      els.pushTestStatus.textContent = result.ok ? t("testPushOk") : `Erreur Push : ${result.message}`;
    } catch (err) {
      els.pushTestStatus.textContent = `Erreur Push : ${err.message}`;
    }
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

  let refreshTick = 0;
  setInterval(() => {
    if (document.visibilityState !== "visible" || state.customDatetime || state.offsetMinutes !== 0) {
      return;
    }
    refreshTick += 1;
    // Rafraîchit toutes les 30s si un train est suivi, sinon toutes les 60s
    if (state.watchedTrain || refreshTick % 2 === 0) {
      fetchTrains();
    }
  }, 30000);
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

applyTheme(getSettings().theme);
applyLanguage(state.lang);
initEvents();
registerServiceWorker();
const initialCached = loadCache();
if (initialCached && initialCached.trains.length > 0) {
  state.trains = initialCached.trains;
  state.sourceMode = "cache";
  state.lastUpdated = initialCached.savedAt;
  render();
}
fetchTrains();
applyGeolocDirection();
