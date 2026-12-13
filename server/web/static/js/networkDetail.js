// Fiche détaillée d'un réseau (drawer) + historique RSSI. Partagé par les vues Réseaux et Carte.
import { getNetwork, getHistory, sendCommand } from "./api.js";
import {
  esc, ago, num, mfgrName, band, secClass, rssiClass, rssiBars, rssiMeter, copyToClipboard,
} from "./ui/dom.js";
import { openDrawer, closeDrawer } from "./ui/drawer.js";
import { timeSeries } from "./ui/charts.js";
import { state, on } from "./store.js";
import { toast } from "./ui/toast.js";
import { openJobConsole } from "./ui/jobConsole.js";

const COPY_ICON = '<svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="5" width="7" height="7" rx="1.5"/><path d="M9 3.5V3a1.5 1.5 0 0 0-1.5-1.5H3A1.5 1.5 0 0 0 1.5 3v4.5A1.5 1.5 0 0 0 3 9h.5"/></svg>';

const toEpoch = (s) => {
  if (!s) return null;
  const d = Date.parse(String(s).replace(" ", "T") + "Z");
  return Number.isFinite(d) ? Math.round(d / 1000) : null;
};

const cssColor = (name, fallback) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
};

let offTheme = null;
let openSeq = 0;

export async function showNetwork(mac, type, ctx) {
  const seq = ++openSeq;
  try {
    const [net, history] = await Promise.all([
      getNetwork(mac, type),
      getHistory(mac, type, 500).catch(() => []),
    ]);
    if (seq !== openSeq) return;   // une fiche plus récente a pris la main
    const isWifi = net.type === "WIFI";
    const pts = history
      .map((h) => ({ t: toEpoch(h.first_seen), v: h.rssi }))
      .filter((p) => p.t && p.v != null)
      .sort((a, b) => a.t - b.t);
    const last = history.slice(0, 15);
    const values = pts.map((p) => p.v).sort((a, b) => a - b);
    const vMin = values.length ? values[0] : null;
    const vMax = values.length ? values[values.length - 1] : null;
    const vMed = values.length ? values[Math.floor(values.length / 2)] : null;

    const hasDev = !!state.deviceId;
    const hasChan = net.channel != null;
    const hasSsid = !!net.ssid;
    const deauthOn = isWifi && hasDev && hasChan;
    const pmkidOn = isWifi && hasDev && hasChan && hasSsid;
    const handshakeOn = isWifi && hasDev && hasChan && hasSsid;
    const blockReason = !hasDev ? "aucun module sélectionné" : !hasChan ? "canal inconnu" : !hasSsid ? "SSID masqué" : "";

    const detailRows = [
      ["Observations", num(net.seen)],
      ["Meilleur RSSI", `<span class="rssi-cell ${rssiClass(net.best_rssi)}">${rssiMeter(net.best_rssi)}<span>${esc(net.best_rssi ?? "—")}</span><span class="unit">dBm</span>${net.best_rssi == null ? "" : `<span class="muted">${rssiBars(net.best_rssi)}/4</span>`}</span>`],
      ["Fabricant", !isWifi ? esc(mfgrName(net.mfgr, state.companies)) : '<span class="muted">—</span>'],
      ["Première vue", esc(net.first_seen || "—")],
      ["Dernière vue", `${esc(net.last_seen || "—")} <span class="muted">· ${esc(ago(net.updated_at))}</span>`],
      ["Module", `<span class="mono">${esc(net.last_device || "—")}</span>`],
      ["Position", net.lat != null
        ? `<span class="mono">${net.lat.toFixed(6)}, ${net.lon.toFixed(6)}</span>`
        : '<span class="muted">inconnue</span>'],
    ];

    const header = `
      <div class="nw-head">
        <div class="nw-head-top">
          <h3 class="nw-ssid${net.ssid ? "" : " muted"}">${net.ssid ? esc(net.ssid) : "(sans nom)"}</h3>
          <span class="badge tag-type ${net.type}">${isWifi ? "Wi-Fi" : "BLE"}</span>
        </div>
        <button type="button" class="copy-line" id="copy-bssid" title="Copier ${isWifi ? "le BSSID" : "l'adresse MAC"}">
          <span class="copy-k">${isWifi ? "BSSID" : "MAC"}</span>
          <span class="mono">${esc(net.mac)}</span>${COPY_ICON}<span class="copy-label">Copier</span>
        </button>
        <div class="nw-badges">
          ${isWifi
            ? `<span class="badge ${secClass(net.auth)}">${esc(net.auth || "?")}</span>`
            : `<span class="badge purple">${esc(mfgrName(net.mfgr, state.companies))}</span>`}
          <span class="badge">${esc(band(net))}</span>
          ${isWifi ? `<span class="badge">canal ${esc(net.channel ?? "—")}</span>` : ""}
          ${net.freq ? `<span class="badge">${num(net.freq)} MHz</span>` : ""}
          ${net.lat != null ? '<span class="badge ok">géolocalisé</span>' : ""}
        </div>
      </div>`;

    const labo = isWifi ? `
      <section class="labo" aria-label="Actions de laboratoire">
        <div class="labo-head">
          <h3>Actions labo</h3>
          <span class="badge warn">restreint</span>
          <span class="spacer"></span>
          <span class="muted small mono">${esc(state.deviceId || "aucun module")}</span>
        </div>
        <div class="labo-grid">
          <button type="button" class="labo-act" id="deauth-target" ${deauthOn ? "" : "disabled"} title="${esc(deauthOn ? "Désauthentification 802.11 ciblée" : blockReason)}">
            <span class="la-title">Deauth</span>
            <span class="la-sub">${esc(deauthOn ? `15 s · canal ${net.channel}` : blockReason)}</span>
          </button>
          <button type="button" class="labo-act" id="pmkid-target" ${pmkidOn ? "" : "disabled"} title="${esc(pmkidOn ? "Capture PMKID (EAPOL M1)" : blockReason)}">
            <span class="la-title">PMKID</span>
            <span class="la-sub">${esc(pmkidOn ? "capture M1 · 15 s" : blockReason)}</span>
          </button>
          <button type="button" class="labo-act" id="handshake-target" ${handshakeOn ? "" : "disabled"} title="${esc(handshakeOn ? "Capture WPA2 M1+M2 (Hashcat 22000)" : blockReason)}">
            <span class="la-title">Handshake</span>
            <span class="la-sub">${esc(handshakeOn ? "M1+M2 · 20 s" : blockReason)}</span>
          </button>
        </div>
        <p class="labo-note">Émission 802.11 encadrée : cible unique, durée courte, journal dans Commandes.</p>
      </section>` : "";

    const html = `
      ${header}
      <div class="nw-quick-actions">
        ${net.lat != null
          ? `<button type="button" class="btn sm" id="focus-map" title="Ouvrir la carte centrée sur ce réseau">
               <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>
               Centrer sur la carte
             </button>`
          : ""}
      </div>
      <div class="section-title">Détails</div>
      <dl class="kv">${detailRows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>
      ${labo}
      <div class="section-title">Signal dans le temps <span class="muted">· ${num(pts.length)} mesures</span></div>
      <div class="chart-stats">
        <div><span class="cs-k">min</span><span class="cs-v ${rssiClass(vMin)}">${esc(vMin ?? "—")} <span class="unit">dBm</span></span></div>
        <div><span class="cs-k">médiane</span><span class="cs-v ${rssiClass(vMed)}">${esc(vMed ?? "—")} <span class="unit">dBm</span></span></div>
        <div><span class="cs-k">max</span><span class="cs-v ${rssiClass(vMax)}">${esc(vMax ?? "—")} <span class="unit">dBm</span></span></div>
      </div>
      <div id="hist-chart" class="chart-box" role="img" aria-label="Courbe du RSSI au fil du temps"></div>
      <div class="section-title">Dernières observations</div>
      ${last.length ? `<div class="table-wrap obs-wrap"><table class="data" aria-label="Dernières observations">
        <thead><tr><th>Horodatage (UTC)</th><th class="num">RSSI</th><th>Bande</th><th class="num">Canal</th><th>Module</th></tr></thead>
        <tbody>${last.map((h) => `<tr>
          <td class="mono">${esc(h.first_seen)}</td>
          <td class="num"><span class="rssi-cell ${rssiClass(h.rssi)}">${rssiMeter(h.rssi)}<span>${esc(h.rssi ?? "—")}</span></span></td>
          <td>${esc(band(h))}</td><td class="num">${esc(h.channel ?? "—")}</td>
          <td class="mono">${esc(h.device)}</td></tr>`).join("")}</tbody></table></div>`
        : `<div class="empty">Aucune observation détaillée.</div>`}
    `;

    openDrawer(`${net.ssid || "(sans nom)"} · ${isWifi ? "Wi-Fi" : "BLE"}`, html);
    const drawerBody = document.getElementById("drawer-body");
    drawerBody.scrollTop = 0;

    const renderChart = () => {
      const host = document.getElementById("hist-chart");
      if (!host || !host.isConnected) return;
      timeSeries(host, pts, { height: 180, label: "RSSI (dBm)", color: cssColor("--acc", "#3b82f6") });
    };
    renderChart();
    offTheme?.();
    offTheme = on("theme", renderChart);

    document.getElementById("copy-bssid")?.addEventListener("click", (e) => {
      copyToClipboard(net.mac, e.currentTarget);
    });
    document.getElementById("focus-map")?.addEventListener("click", () => {
      ctx.focusOnMap(net.lat, net.lon, net.mac);
    });
    document.getElementById("deauth-target")?.addEventListener("click", async () => {
      if (!state.deviceId) return toast({ title: "Aucun module sélectionné", kind: "warn" });
      if (net.channel == null) return toast({ title: "Canal inconnu pour ce réseau", kind: "warn" });
      if (!confirm(`Lancer un deauth sur « ${net.ssid || net.mac} » (canal ${net.channel}) ? (lab uniquement)`)) return;
      try {
        const { rid } = await sendCommand(state.deviceId, "deauth", { bssid: net.mac, ch: net.channel, dur: 15 });
        closeDrawer();
        openJobConsole({
          job: "deauth",
          title: `Deauth — ${net.ssid || net.mac}`,
          subtitle: "Désauthentification 802.11 · usage laboratoire",
          device: state.deviceId,
          rid,
          fields: [["BSSID", net.mac], ["Canal", String(net.channel)], ["Durée", "15 s"], ["Module", state.deviceId]],
        });
      } catch (e) {
        toast({ title: "Deauth refusé", sub: e.message, kind: "bad" });
      }
    });
    document.getElementById("pmkid-target")?.addEventListener("click", async () => {
      if (!state.deviceId) return toast({ title: "Aucun module sélectionné", kind: "warn" });
      if (net.channel == null) return toast({ title: "Canal inconnu pour ce réseau", kind: "warn" });
      if (!net.ssid) return toast({ title: "SSID masqué", sub: "La capture PMKID exige le SSID en clair.", kind: "warn" });
      if (!confirm(`Tenter une capture PMKID sur « ${net.ssid} » (canal ${net.channel}) ? (lab uniquement)`)) return;
      try {
        const { rid } = await sendCommand(state.deviceId, "pmkid", {
          bssid: net.mac, ssid: net.ssid, ch: net.channel, dur: 15,
        });
        closeDrawer();
        openJobConsole({
          job: "pmkid",
          title: `PMKID — ${net.ssid}`,
          subtitle: "Capture PMKID (EAPOL M1) · usage laboratoire",
          device: state.deviceId,
          rid,
          fields: [
            ["BSSID", net.mac], ["SSID", net.ssid], ["Canal", String(net.channel)],
            ["Écoute", "15 s"], ["Module", state.deviceId],
          ],
        });
      } catch (e) {
        toast({ title: "PMKID refusé", sub: e.message, kind: "bad" });
      }
    });
    document.getElementById("handshake-target")?.addEventListener("click", async () => {
      if (!state.deviceId) return toast({ title: "Aucun module sélectionné", kind: "warn" });
      if (net.channel == null) return toast({ title: "Canal inconnu pour ce réseau", kind: "warn" });
      if (!confirm(`Capturer un handshake WPA2 sur « ${net.ssid} » (canal ${net.channel}) ? (lab uniquement)`)) return;
      const dur = 20;
      try {
        const { rid } = await sendCommand(state.deviceId, "handshake", {
          bssid: net.mac, ssid: net.ssid, ch: net.channel, dur,
        });
        closeDrawer();
        openJobConsole({
          job: "handshake",
          title: `Handshake — ${net.ssid}`,
          subtitle: "Capture WPA2 M1+M2 (Hashcat 22000) · usage laboratoire",
          device: state.deviceId,
          rid,
          fields: [
            ["BSSID", net.mac],
            ["SSID", net.ssid],
            ["Canal", String(net.channel)],
            ["Écoute", `${dur} s`],
            ["Module", state.deviceId],
          ],
        });
      } catch (e) {
        toast({ title: "Handshake refusé", sub: e.message, kind: "bad" });
      }
    });
  } catch (e) {
    if (seq !== openSeq) return;
    toast({ title: "Détail indisponible", sub: e.message, kind: "bad" });
  }
}
