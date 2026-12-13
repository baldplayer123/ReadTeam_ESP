// Vue Carte : points géolocalisés, contrôles en surimpression, popups vers la fiche réseau.
import { getNetworks, getSessions } from "../api.js";
import { on, state } from "../store.js";
import { showNetwork } from "../networkDetail.js";
import {
  esc, ago, mfgrName, band, secClass, secKind, rssiClass, rssiMeter, num,
  debounce, el, copyToClipboard,
} from "../ui/dom.js";
import { toast } from "../ui/toast.js";

const FILTERS_NET = [["all", "Tous"], ["WIFI", "Wi-Fi"], ["BLE", "BLE"]];
const FILTERS_SEC = [["all", "Tous"], ["wpa2", "WPA2"], ["wpa3", "WPA3"], ["open", "Ouvert"]];

const COPY_ICON = '<svg viewBox="0 0 14 14" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="5" width="7" height="7" rx="1.5"/><path d="M9 3.5V3a1.5 1.5 0 0 0-1.5-1.5H3A1.5 1.5 0 0 0 1.5 3v4.5A1.5 1.5 0 0 0 3 9h.5"/></svg>';

function cssColor(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="card">
      <div class="card-head">
        <h2>Couverture géographique</h2>
        <span class="badge" id="mp-count" aria-live="polite">—</span>
        <span class="spacer"></span>
        <span class="muted small" id="mp-fix-state">dernier fix inconnu</span>
      </div>
      <div class="map-shell">
        <div id="map" role="application" aria-label="Carte des réseaux observés"></div>
        <div class="map-controls" role="group" aria-label="Contrôles de la carte">
          <div class="mc-group">
            <span class="mc-label">Réseaux</span>
            <div class="seg" role="radiogroup" aria-label="Type de réseau">
              ${FILTERS_NET.map(([v, l], i) => `<button type="button" role="radio" data-net="${v}" aria-checked="${i === 0}" class="${i === 0 ? "active" : ""}">${l}</button>`).join("")}
            </div>
          </div>
          <div class="mc-group">
            <span class="mc-label">Sécurité</span>
            <div class="seg" role="radiogroup" aria-label="Niveau de sécurité">
              ${FILTERS_SEC.map(([v, l], i) => `<button type="button" role="radio" data-sec="${v}" aria-checked="${i === 0}" class="${i === 0 ? "active" : ""}">${l}</button>`).join("")}
            </div>
          </div>
          <button class="btn sm" id="mp-fit">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>
            Recentrer sur le dernier fix
          </button>
          <div class="mc-legend" aria-label="Légende">
            <span class="lg"><i style="background:var(--acc)"></i>WPA2</span>
            <span class="lg"><i style="background:var(--ok)"></i>WPA3</span>
            <span class="lg"><i style="background:var(--warn)"></i>ouvert / OWE</span>
            <span class="lg"><i style="background:var(--bad)"></i>WEP</span>
            <span class="lg"><i style="background:var(--purple)"></i>BLE</span>
          </div>
        </div>
        <div class="map-empty" id="mp-empty" hidden>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4 4 6v14l5-2 6 2 5-2V4l-5 2-6-2Z"/><path d="M9 4v14M15 6v14"/></svg>
          <div class="me-txt">
            <span class="me-title">Aucun point géolocalisé</span>
            <span class="me-sub">Élargissez les filtres ou lancez une session avec GPS.</span>
          </div>
          <button type="button" class="btn sm" id="mp-reset">Tout afficher</button>
        </div>
      </div>
    </div>`;

  const mapEl = root.querySelector("#map");
  const countEl = root.querySelector("#mp-count");
  const fixStateEl = root.querySelector("#mp-fix-state");
  const emptyEl = root.querySelector("#mp-empty");
  let map = null, cluster = null, fixLayer = null, tiles = null, fitted = false, tileWarned = false;
  let nets = [], points = [], fix = null, fixFetched = false;
  let loadSeq = 0;
  let focusRing = null;
  let pendingFocus = null;
  const markers = new Map();
  const filters = { net: "all", sec: "all" };

  function init() {
    if (map || typeof window.L === "undefined") return;
    map = window.L.map(mapEl, { zoomControl: true, preferCanvas: true }).setView([46.6, 2.4], 6);
    tiles = window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, subdomains: "abc",
      attribution: '&copy; contributeurs OpenStreetMap',
    }).addTo(map);
    tiles.on("tileerror", () => {
      if (tileWarned) return;
      tileWarned = true;
      toast({ title: "Fond de carte indisponible", sub: "Les tuiles OpenStreetMap ne répondent pas ; les points restent exploitables.", kind: "warn", ttl: 6000 });
    });
    cluster = window.L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 48 });
    fixLayer = window.L.layerGroup();
    map.addLayer(cluster);
    map.addLayer(fixLayer);
  }

  function palette() {
    return {
      wpa2: cssColor("--acc", "#3b82f6"),
      wpa3: cssColor("--ok", "#4caa7d"),
      open: cssColor("--warn", "#d3a24f"),
      wep: cssColor("--bad", "#e05252"),
      ble: cssColor("--purple", "#72a7a0"),
      other: cssColor("--dim", "#8f96a3"),
    };
  }

  function kindOf(n) {
    return n.type === "BLE" ? "ble" : secKind(n.auth);
  }

  function popupFor(n) {
    const wifi = n.type === "WIFI";
    const node = el(`<div class="nw-pop">
      <div class="pop-head">
        <span class="pop-ssid${n.ssid ? "" : " muted"}">${n.ssid ? esc(n.ssid) : "(sans nom)"}</span>
        <span class="badge tag-type ${n.type}">${wifi ? "Wi-Fi" : "BLE"}</span>
      </div>
      <button type="button" class="pop-copy mono" title="Copier l'adresse">
        <span>${esc(n.mac)}</span>${COPY_ICON}
      </button>
      <div class="pop-badges">
        ${wifi
          ? `<span class="badge ${secClass(n.auth)}">${esc(n.auth || "?")}</span>
             <span class="badge">${esc(band(n))}</span>
             <span class="badge">canal ${esc(n.channel ?? "—")}</span>`
          : `<span class="badge purple">BLE</span><span class="badge">${esc(mfgrName(n.mfgr, state.companies))}</span>`}
        <span class="rssi-cell ${rssiClass(n.best_rssi)}">
          ${rssiMeter(n.best_rssi)}<span>${esc(n.best_rssi ?? "—")}</span><span class="unit">dBm</span>
        </span>
      </div>
      <div class="pop-foot">
        <span class="muted">${esc(ago(n.updated_at))}</span>
        <button type="button" class="btn sm primary pop-open">Ouvrir la fiche</button>
      </div>
    </div>`);
    node.querySelector(".pop-copy").addEventListener("click", (e) => {
      copyToClipboard(n.mac, e.currentTarget);
    });
    node.querySelector(".pop-open").addEventListener("click", () => {
      map?.closePopup();
      showNetwork(n.mac, n.type, ctx);
    });
    return node;
  }

  function draw() {
    if (!map) return;
    const pal = palette();
    cluster.clearLayers();
    markers.clear();
    points = [];
    let shown = 0;
    for (const n of nets) {
      if (n.lat == null || n.lon == null) continue;
      if (filters.net !== "all" && n.type !== filters.net) continue;
      if (filters.sec !== "all" && kindOf(n) !== filters.sec) continue;
      const color = pal[kindOf(n)] || pal.other;
      const m = window.L.circleMarker([n.lat, n.lon], {
        radius: 5, color, fillColor: color, weight: 1, fillOpacity: .75,
      });
      m.bindPopup(() => popupFor(n), { className: "c2-popup", maxWidth: 300, minWidth: 240, closeButton: true });
      cluster.addLayer(m);
      markers.set(`${n.type}:${n.mac}`, m);
      points.push([n.lat, n.lon]);
      shown++;
    }
    countEl.textContent = `${num(shown)} point${shown > 1 ? "s" : ""}`;
    emptyEl.hidden = shown > 0;
    if (pendingFocus) {
      const target = markers.get(`WIFI:${pendingFocus}`) || markers.get(`BLE:${pendingFocus}`);
      pendingFocus = null;
      if (target) setTimeout(() => { if (map) target.openPopup(); }, 160);
    }
    if (points.length && !fitted) { map.fitBounds(points, { maxZoom: 17, padding: [24, 24] }); fitted = true; }
  }

  function clearFocusRing() {
    if (focusRing) { map?.removeLayer(focusRing); focusRing = null; }
  }

  /** Halo discret (anneau pointillé) sur la cible d'une fiche ou du dernier fix. */
  function markFocus(lat, lon) {
    if (!map) return;
    clearFocusRing();
    const acc = cssColor("--acc", "#3b82f6");
    focusRing = window.L.circleMarker([lat, lon], {
      radius: 13, color: acc, weight: 1.4, opacity: .85,
      fillColor: acc, fillOpacity: .06, dashArray: "3 4", interactive: false,
    }).addTo(map);
  }

  function resetFilters() {
    filters.net = "all";
    filters.sec = "all";
    root.querySelectorAll("[data-net]").forEach((x) => {
      const on2 = x.dataset.net === "all";
      x.classList.toggle("active", on2);
      x.setAttribute("aria-checked", String(on2));
    });
    root.querySelectorAll("[data-sec]").forEach((x) => {
      const on2 = x.dataset.sec === "all";
      x.classList.toggle("active", on2);
      x.setAttribute("aria-checked", String(on2));
    });
    draw();
  }

  async function loadFix() {
    try {
      const q = { limit: 1 };
      if (state.deviceId) q.device = state.deviceId;
      const [s] = await getSessions(q);
      const f = (s?.fix || []).slice().reverse().find((x) => x && x.valid && x.lat != null && x.lon != null);
      fix = f || null;
      fixFetched = true;
      fixStateEl.textContent = fix
        ? `dernier fix ${fix.lat.toFixed(4)}, ${fix.lon.toFixed(4)}`
        : "dernier fix inconnu";
      fixLayer?.clearLayers();
      if (fix && map) {
        window.L.circleMarker([fix.lat, fix.lon], {
          radius: 7, color: cssColor("--acc", "#3b82f6"), weight: 2,
          fillColor: cssColor("--bg-elev", "#0f1115"), fillOpacity: .9,
        }).bindTooltip("Dernier fix GPS", { direction: "top" }).addTo(fixLayer);
      }
    } catch {
      fixFetched = true;
    }
  }

  async function load() {
    init();
    if (!map) return;
    const seq = ++loadSeq;
    try {
      const rows = await getNetworks({ limit: 3000, sort: "last" });
      if (seq !== loadSeq) return;   // ne pas écraser un chargement plus récent
      nets = rows;
      draw();
      setTimeout(() => map.invalidateSize(), 50);
    } catch (e) {
      if (seq !== loadSeq) return;
      toast({ title: "Carte indisponible", sub: e.message, kind: "bad" });
    }
    if (!fixFetched) loadFix();
  }

  function bindSeg(selector, attr, key) {
    root.querySelectorAll(selector).forEach((b) => b.addEventListener("click", () => {
      filters[key] = b.dataset[attr];
      root.querySelectorAll(selector).forEach((x) => {
        const on2 = x === b;
        x.classList.toggle("active", on2);
        x.setAttribute("aria-checked", String(on2));
      });
      draw();
    }));
  }
  bindSeg("[data-net]", "net", "net");
  bindSeg("[data-sec]", "sec", "sec");

  root.querySelector("#mp-fit").addEventListener("click", async () => {
    if (!map) return;
    if (!fixFetched) await loadFix();
    if (fix) {
      map.setView([fix.lat, fix.lon], 17);
      markFocus(fix.lat, fix.lon);
      setTimeout(() => map.invalidateSize(), 60);
    } else if (points.length) {
      map.fitBounds(points, { maxZoom: 17, padding: [24, 24] });
    } else {
      toast({ title: "Aucun point à recentrer", kind: "warn" });
    }
  });

  root.querySelector("#mp-reset").addEventListener("click", resetFilters);

  const reload = debounce(load, 400);
  const refreshFix = debounce(loadFix, 400);
  const offNet = on("net", reload);
  const offSess = on("session", refreshFix);
  const offSum = on("summary", reload);
  const offDev = on("device", () => { fixFetched = false; load(); });
  const offTheme = on("theme", draw);

  load();

  return {
    destroy() {
      offNet(); offSess(); offSum(); offDev(); offTheme();
      if (map) { map.remove(); map = null; cluster = null; fixLayer = null; tiles = null; fitted = false; }
      focusRing = null;
      markers.clear();
    },
    refresh: load,
    focus(lat, lon, mac) {
      init();
      if (!map) return;
      fitted = true;   // le cadrage automatique ne doit pas écraser le focus demandé
      map.setView([lat, lon], 17);
      markFocus(lat, lon);
      pendingFocus = mac || null;
      const target = mac && (markers.get(`WIFI:${mac}`) || markers.get(`BLE:${mac}`));
      if (target) {
        pendingFocus = null;
        setTimeout(() => { if (map) target.openPopup(); }, 220);
      }
      setTimeout(() => map.invalidateSize(), 60);
    },
  };
}
