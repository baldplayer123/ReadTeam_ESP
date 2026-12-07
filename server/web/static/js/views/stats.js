// Vue Statistiques : blocs Wi-Fi, BLE et activité.
import { getStats } from "../api.js";
import { on, state } from "../store.js";
import { bars, timeSeries, kill } from "../ui/charts.js";
import { esc, num, mfgrName, debounce } from "../ui/dom.js";
import { toast } from "../ui/toast.js";

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="grid kpi" id="st-kpi"></div>

    <div class="section-title">Wi-Fi</div>
    <div class="grid cols-2">
      <div class="card"><div class="card-head"><h2>Réseaux par bande et canal</h2></div><div class="card-body" id="st-channels"></div></div>
      <div class="card"><div class="card-head"><h2>Sécurité</h2></div><div class="card-body" id="st-auth"></div></div>
    </div>

    <div class="section-title">BLE</div>
    <div class="card"><div class="card-head"><h2>Fabricants (top 12)</h2></div><div class="card-body" id="st-vendors"></div></div>

    <div class="section-title">Activité</div>
    <div class="card"><div class="card-head"><h2>Sessions par jour (14 derniers jours)</h2></div><div class="card-body" id="st-timeline"></div></div>`;

  async function load() {
    try {
      const s = await getStats();
      const wifi24 = s.channels.filter((c) => c.type === "WIFI" && c.band === "2.4").reduce((a, c) => a + c.n, 0);
      const wifi5 = s.channels.filter((c) => c.type === "WIFI" && c.band === "5").reduce((a, c) => a + c.n, 0);
      const ble = s.totals?.ble ?? 0;
      const totalSessions = (s.timeline || []).reduce((a, d) => a + d.sessions, 0);

      root.querySelector("#st-kpi").innerHTML = `
        <div class="kpi-tile"><div class="label">Wi-Fi 2,4 GHz</div><div class="value">${num(wifi24)}</div></div>
        <div class="kpi-tile"><div class="label">Wi-Fi 5 GHz</div><div class="value">${num(wifi5)}</div></div>
        <div class="kpi-tile"><div class="label">Appareils BLE</div><div class="value">${num(ble)}</div></div>
        <div class="kpi-tile"><div class="label">Sessions (14 j)</div><div class="value">${num(totalSessions)}</div></div>`;

      const wifiCh = s.channels
        .filter((c) => c.type === "WIFI")
        .sort((a, b) => a.channel - b.channel)
        .map((c) => ({
          label: `${c.band} GHz · canal ${c.channel}`,
          value: c.n,
          color: c.band === "5" ? "var(--purple)" : "var(--acc)",
        }));
      bars(root.querySelector("#st-channels"), wifiCh, { emptyText: "Aucun réseau Wi-Fi." });

      const clean = (a) => String(a || "(inconnu)").replace(/[[\]]/g, " ").replace(/\s+/g, " ").trim();
      const auth = s.auth.map((a) => ({ label: clean(a.auth), value: a.n }));
      bars(root.querySelector("#st-auth"), auth, { emptyText: "Aucune donnée de sécurité." });

      const vendors = s.vendors.map((v) => ({ label: mfgrName(v.mfgr, state.companies), value: v.n }));
      bars(root.querySelector("#st-vendors"), vendors, { color: "var(--purple)", emptyText: "Aucun fabricant identifié." });

      const tl = (s.timeline || []).map((d) => ({
        t: Math.round(Date.parse(d.d + "T00:00:00Z") / 1000),
        v: d.sessions,
      }));
      timeSeries(root.querySelector("#st-timeline"), tl, { height: 200, label: "Aucune session." });
    } catch (e) {
      toast({ title: "Statistiques indisponibles", sub: e.message, kind: "bad" });
    }
  }

  const reload = debounce(load, 500);
  const offSess = on("session", reload);
  const offNet = on("net", reload);
  const offSum = on("summary", reload);

  load();
  return {
    destroy() { offSess(); offNet(); offSum(); kill(root.querySelector("#st-timeline")); },
    refresh: load,
  };
}
