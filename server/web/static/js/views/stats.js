// Vue Statistiques : KPI, répartition Wi-Fi/BLE et activité, graphes accordés aux thèmes.
import { getStats } from "../api.js";
import { on, state } from "../store.js";
import { bars, timeSeries, kill } from "../ui/charts.js";
import { esc, num, mfgrName, debounce } from "../ui/dom.js";
import { toast } from "../ui/toast.js";

// Couleur d'un token du thème (relu à chaque rendu : bascule clair/sombre).
const token = (name, fallback) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
};

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="grid kpi" id="st-kpi"></div>

    <div class="section-head">
      <span class="section-title">Wi-Fi</span>
      <span class="spacer"></span>
      <span class="muted small">Répartition des réseaux observés</span>
    </div>
    <div class="grid st-grid">
      <div class="card">
        <div class="card-head"><h2>Bande et canal</h2><span class="spacer"></span><span class="muted small" id="st-ch-note"></span></div>
        <div class="card-body" id="st-channels"></div>
      </div>
      <div class="card">
        <div class="card-head"><h2>Sécurité</h2><span class="spacer"></span><span class="muted small" id="st-auth-note"></span></div>
        <div class="card-body" id="st-auth"></div>
      </div>
    </div>

    <div class="section-head">
      <span class="section-title">Bluetooth</span>
      <span class="spacer"></span>
      <span class="muted small" id="st-vendor-note"></span>
    </div>
    <div class="card">
      <div class="card-head"><h2>Fabricants les plus vus</h2><span class="spacer"></span><span class="muted small">top 12</span></div>
      <div class="card-body" id="st-vendors"></div>
    </div>

    <div class="section-head">
      <span class="section-title">Activité</span>
      <span class="spacer"></span>
      <span class="muted small">14 derniers jours</span>
    </div>
    <div class="card">
      <div class="card-head"><h2>Sessions reçues par jour</h2><span class="spacer"></span><span class="muted small" id="st-tl-note"></span></div>
      <div class="card-body stack">
        <div id="st-timeline" class="chart-box"></div>
        <div class="chart-stats" id="st-tl-stats"></div>
      </div>
    </div>`;

  async function load() {
    try {
      const s = await getStats();
      const channels = s.channels || [];
      const authRows = s.auth || [];
      const vendorRows = s.vendors || [];
      const timeline = s.timeline || [];

      const wifi24 = channels.filter((c) => c.type === "WIFI" && c.band === "2.4").reduce((a, c) => a + c.n, 0);
      const wifi5 = channels.filter((c) => c.type === "WIFI" && c.band === "5").reduce((a, c) => a + c.n, 0);
      const wifiTotal = wifi24 + wifi5;
      const share = (n) => (wifiTotal ? `${Math.round((n / wifiTotal) * 100)} % du Wi-Fi` : "aucun réseau");
      const ble = s.totals?.ble ?? 0;
      const totalSessions = timeline.reduce((a, d) => a + d.sessions, 0);
      const perDay = timeline.length ? Math.round(totalSessions / timeline.length) : 0;

      root.querySelector("#st-kpi").innerHTML = `
        <div class="kpi-tile">
          <div class="label">Wi-Fi 2,4 GHz</div>
          <div class="value">${num(wifi24)}</div>
          <div class="sub">${share(wifi24)}</div>
        </div>
        <div class="kpi-tile">
          <div class="label">Wi-Fi 5 GHz</div>
          <div class="value">${num(wifi5)}</div>
          <div class="sub">${share(wifi5)}</div>
        </div>
        <div class="kpi-tile">
          <div class="label">Appareils BLE</div>
          <div class="value">${num(ble)}</div>
          <div class="sub">${num(vendorRows.length)} fabricant(s) identifié(s)</div>
        </div>
        <div class="kpi-tile">
          <div class="label">Sessions (14 j)</div>
          <div class="value">${num(totalSessions)}</div>
          <div class="sub">${num(perDay)} par jour en moyenne</div>
        </div>`;

      const wifiCh = channels
        .filter((c) => c.type === "WIFI")
        .sort((a, b) => a.channel - b.channel)
        .map((c) => ({
          label: `${c.band} GHz · canal ${c.channel}`,
          value: c.n,
          color: c.band === "5" ? "var(--purple)" : "var(--acc)",
        }));
      bars(root.querySelector("#st-channels"), wifiCh, { emptyText: "Aucun réseau Wi-Fi observé." });
      root.querySelector("#st-ch-note").textContent = wifiCh.length ? `${wifiCh.length} canaux` : "";

      const clean = (a) => String(a || "(inconnu)").replace(/[[\]]/g, " ").replace(/\s+/g, " ").trim();
      const auth = authRows.map((a) => ({ label: clean(a.auth), value: a.n }));
      bars(root.querySelector("#st-auth"), auth, { emptyText: "Aucune donnée de sécurité." });
      root.querySelector("#st-auth-note").textContent = auth.length ? `${auth.length} familles` : "";

      const vendors = vendorRows.map((v) => ({ label: mfgrName(v.mfgr, state.companies), value: v.n }));
      bars(root.querySelector("#st-vendors"), vendors, {
        color: "var(--purple)", emptyText: "Aucun fabricant identifié.",
      });
      root.querySelector("#st-vendor-note").textContent = vendors.length
        ? `${vendors.length} fabricants · ${num(ble)} appareils`
        : "";

      const tl = timeline.map((d) => ({
        t: Math.round(Date.parse(`${d.d}T00:00:00Z`) / 1000),
        v: d.sessions,
      }));
      timeSeries(root.querySelector("#st-timeline"), tl, {
        height: 200,
        color: token("--acc", "#3b82f6"),
        label: "Aucune session sur la période.",
      });
      const peak = tl.length ? Math.max(...tl.map((p) => p.v)) : 0;
      const last = tl.length ? tl[tl.length - 1].v : 0;
      root.querySelector("#st-tl-stats").innerHTML = [
        ["Total 14 j", num(totalSessions)],
        ["Pic journalier", num(peak)],
        ["Dernier jour", num(last)],
      ].map(([k, v]) => `<div><span class="cs-k">${k}</span><span class="cs-v">${esc(v)}</span></div>`).join("");
      root.querySelector("#st-tl-note").textContent = timeline.length ? `${timeline.length} jours` : "";
    } catch (e) {
      toast({ title: "Statistiques indisponibles", sub: e.message, kind: "bad" });
    }
  }

  const reload = debounce(load, 500);
  const offSess = on("session", reload);
  const offNet = on("net", reload);
  const offSum = on("summary", reload);
  const offTheme = on("theme", load);          // axes et couleurs uPlot réaccordés au thème

  load();
  return {
    destroy() {
      offSess(); offNet(); offSum(); offTheme();
      kill(root.querySelector("#st-timeline"));
    },
    refresh: load,
  };
}
