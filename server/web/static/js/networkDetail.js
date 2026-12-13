// Fiche détaillée d'un réseau (drawer) + historique RSSI. Partagé par les vues Réseaux et Carte.
import { getNetwork, getHistory, sendCommand } from "./api.js";
import { esc, ago, num, mfgrName, band, secClass, rssiClass, rssiBars } from "./ui/dom.js";
import { openDrawer, closeDrawer } from "./ui/drawer.js";
import { timeSeries } from "./ui/charts.js";
import { state } from "./store.js";
import { toast } from "./ui/toast.js";
import { openJobConsole } from "./ui/jobConsole.js";

const toEpoch = (s) => {
  if (!s) return null;
  const d = Date.parse(String(s).replace(" ", "T") + "Z");
  return Number.isFinite(d) ? Math.round(d / 1000) : null;
};

export async function showNetwork(mac, type, ctx) {
  try {
    const [net, history] = await Promise.all([
      getNetwork(mac, type),
      getHistory(mac, type, 500).catch(() => []),
    ]);
    const isWifi = net.type === "WIFI";
    const pts = history
      .map((h) => ({ t: toEpoch(h.first_seen), v: h.rssi }))
      .filter((p) => p.t && p.v != null)
      .sort((a, b) => a.t - b.t);
    const last = history.slice(-15).reverse();

    const rows = [
      ["Type", `<span class="badge tag-type ${net.type}">${isWifi ? "Wi-Fi" : "BLE"}</span>`],
      ["BSSID / adresse", `<span class="mono">${esc(net.mac)}</span>`],
      ["SSID / nom", net.ssid ? esc(net.ssid) : '<span class="muted">(masqué)</span>'],
      isWifi
        ? ["Sécurité", `<span class="badge ${secClass(net.auth)}">${esc(net.auth || "?")}</span>`]
        : ["Fabricant", esc(mfgrName(net.mfgr, state.companies))],
      ["Bande · canal", `${esc(band(net))} · ${esc(net.channel ?? "—")}${net.freq ? ` (${num(net.freq)} MHz)` : ""}`],
      ["Meilleur RSSI", `<span class="${rssiClass(net.best_rssi)}">${esc(net.best_rssi)} dBm (${rssiBars(net.best_rssi)}/4)</span>`],
      ["Observations", num(net.seen)],
      ["Première vue", esc(net.first_seen || "—")],
      ["Dernière vue", `${esc(net.last_seen || "—")} · ${ago(net.updated_at)}`],
      ["Module", esc(net.last_device || "—")],
      ["Position", net.lat != null ? `${net.lat.toFixed(6)}, ${net.lon.toFixed(6)}` : "<span class=\"muted\">inconnue</span>"],
    ];

    const html = `
      <div class="section-title">Identification</div>
      <dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>
      <div class="row">
        ${net.lat != null ? `<button class="btn sm" id="focus-map">Centrer sur la carte</button>` : ""}
        ${isWifi ? `<button class="btn danger sm" id="deauth-target">Deauth (lab)</button>` : ""}
        ${isWifi ? `<button class="btn danger sm" id="pmkid-target">PMKID (lab)</button>` : ""}
        ${isWifi && net.ssid ? `<button class="btn danger sm" id="handshake-target">Handshake (lab)</button>` : ""}
      </div>
      <div class="hr"></div>
      <div class="section-title">Signal dans le temps (${pts.length} mesures)</div>
      <div id="hist-chart" class="chart-box"></div>
      <div class="section-title">Dernières observations</div>
      ${last.length ? `<div class="table-wrap" style="max-height:260px"><table class="data">
        <thead><tr><th>Horodatage (UTC)</th><th class="num">RSSI</th><th>Bande</th><th class="num">Canal</th><th>Module</th></tr></thead>
        <tbody>${last.map((h) => `<tr>
          <td class="mono">${esc(h.first_seen)}</td>
          <td class="num ${rssiClass(h.rssi)}">${esc(h.rssi)}</td>
          <td>${esc(band(h))}</td><td class="num">${esc(h.channel ?? "—")}</td>
          <td>${esc(h.device)}</td></tr>`).join("")}</tbody></table></div>`
        : `<div class="empty">Aucune observation détaillée.</div>`}
    `;

    openDrawer(`${net.ssid || "(sans nom)"} · ${isWifi ? "Wi-Fi" : "BLE"}`, html);
    timeSeries(document.getElementById("hist-chart"), pts, { height: 170, label: "RSSI (dBm)" });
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
    toast({ title: "Détail indisponible", sub: e.message, kind: "bad" });
  }
}
