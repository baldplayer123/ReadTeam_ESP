// Vue Carte : tous les points géolocalisés, clusters, lien avec la fiche réseau.
import { getNetworks } from "../api.js";
import { on } from "../store.js";
import { showNetwork } from "../networkDetail.js";
import { esc, mfgrName, band, rssiClass, debounce } from "../ui/dom.js";
import { toast } from "../ui/toast.js";

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="card">
      <div class="card-head">
        <h2>Couverture géographique</h2>
        <span class="spacer"></span>
        <div class="map-filters" role="group" aria-label="Filtres de la carte">
          <label class="check pill"><input type="checkbox" id="mp-wifi" checked> Wi-Fi</label>
          <label class="check pill"><input type="checkbox" id="mp-ble" checked> BLE</label>
        </div>
        <button class="btn" id="mp-fit" aria-label="Recentrer la carte sur les points observés">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>
          Recentrer
        </button>
      </div>
      <div class="card-body">
        <div class="map-legend">
          <span><span class="legend-swatch" style="background:var(--acc)"></span>WPA2</span>
          <span><span class="legend-swatch" style="background:var(--ok)"></span>WPA3</span>
          <span><span class="legend-swatch" style="background:var(--warn)"></span>ouvert / OWE</span>
          <span><span class="legend-swatch" style="background:var(--purple)"></span>BLE</span>
        </div>
      </div>
      <div id="map" role="application" aria-label="Carte des réseaux observés"></div>
    </div>`;

  const mapEl = root.querySelector("#map");
  let map = null, cluster = null, tiles = null, fitted = false, lastPoints = [], tileWarned = false;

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
    map.addLayer(cluster);
  }

  function styleFor(n) {
    if (n.type === "BLE") return { color: "#a78bfa", fillColor: "#a78bfa" };
    const a = (n.auth || "").toUpperCase();
    if (a.includes("WPA3")) return { color: "#37b26b", fillColor: "#37b26b" };
    if (a.includes("WPA2") || a.includes("WPA") || a.includes("EAP")) return { color: "#4ea1ff", fillColor: "#4ea1ff" };
    if (a.includes("WEP")) return { color: "#ef5350", fillColor: "#ef5350" };
    // [ESS] est présent sur toutes les chaînes WiGLE : jaune uniquement pour les réseaux réellement ouverts.
    const open = a === "[ESS]" || a.includes("OPEN") || a.includes("OWE");
    if (open && !/WPA|WEP|EAP/.test(a)) return { color: "#d9a032", fillColor: "#d9a032" };
    return { color: "#4ea1ff", fillColor: "#4ea1ff" };
  }

  async function load() {
    init();
    if (!map) return;
    try {
      const nets = await getNetworks({ limit: 3000, sort: "last" });
      const showWifi = root.querySelector("#mp-wifi").checked;
      const showBle = root.querySelector("#mp-ble").checked;
      cluster.clearLayers();
      const pts = [];
      for (const n of nets) {
        if (n.lat == null || n.lon == null) continue;
        if (n.type === "WIFI" && !showWifi) continue;
        if (n.type === "BLE" && !showBle) continue;
        const st = styleFor(n);
        const m = window.L.circleMarker([n.lat, n.lon], {
          radius: 5, color: st.color, fillColor: st.fillColor, weight: 1, fillOpacity: .75,
        });
        m.bindPopup(`<b>${esc(n.ssid || "(sans nom)")}</b><br><span class="mono">${esc(n.mac)}</span><br>
          ${n.type === "WIFI" ? esc(n.auth || "?") + " · voie " + esc(n.channel ?? "—") : esc(mfgrName(n.mfgr, ctx.state.companies))}<br>
          ${esc(band(n))} · <span class="${rssiClass(n.best_rssi)}">${esc(n.best_rssi)} dBm</span>`);
        m.on("click", () => showNetwork(n.mac, n.type, ctx));
        cluster.addLayer(m);
        pts.push([n.lat, n.lon]);
      }
      lastPoints = pts;
      if (pts.length && !fitted) { map.fitBounds(pts, { maxZoom: 17, padding: [24, 24] }); fitted = true; }
      setTimeout(() => map.invalidateSize(), 50);
    } catch (e) {
      toast({ title: "Carte indisponible", sub: e.message, kind: "bad" });
    }
  }

  const reload = debounce(load, 400);
  root.querySelector("#mp-wifi").addEventListener("change", load);
  root.querySelector("#mp-ble").addEventListener("change", load);
  root.querySelector("#mp-fit").addEventListener("click", () => { fitted = false; load(); });

  const offNet = on("net", reload);
  const offSess = on("session", reload);
  const offSum = on("summary", reload);
  const offDev = on("device", reload);

  load();

  return {
    destroy() {
      offNet(); offSess(); offSum(); offDev();
      if (map) { map.remove(); map = null; cluster = null; tiles = null; fitted = false; }
    },
    refresh: load,
    focus(lat, lon) {
      init();
      if (!map) return;
      map.setView([lat, lon], 17);
      setTimeout(() => map.invalidateSize(), 60);
    },
  };
}
