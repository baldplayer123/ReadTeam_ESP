// Vue Module : fiches des modules et jauges d'état.
import { on, state, setDevice } from "../store.js";
import { sendCommand } from "../api.js";
import { esc, ago, num, kb, emptyState } from "../ui/dom.js";
import { toast } from "../ui/toast.js";

const sigPct = (rssi) => rssi == null ? 0 : Math.max(0, Math.min(100, ((rssi + 100) / 70) * 100));
const sigKind = (p) => p > 66 ? "ok" : p > 33 ? "warn" : "bad";

function gauge(label, value, pctVal, kind = "") {
  return `<div class="gauge">
    <div class="g-label"><span>${esc(label)}</span><b>${esc(value)}</b></div>
    <div class="track"><div class="fill ${kind}" style="width:${Math.max(0, Math.min(100, pctVal))}%"></div></div>
  </div>`;
}

export function mount(root, ctx) {
  root.innerHTML = `<div class="grid kpi" id="dv-kpi"></div><div class="stack" id="dv-cards"></div>`;

  function render() {
    const s = state.summary;
    const devices = s?.devices || [];
    const online = devices.filter((d) => d.status === "online").length;

    root.querySelector("#dv-kpi").innerHTML = `
      <div class="kpi-tile"><div class="label">Modules</div><div class="value">${devices.length}</div><div class="sub">${online} en ligne</div></div>
      <div class="kpi-tile"><div class="label">Broker MQTT</div><div class="value" style="font-size:17px">${s?.broker ? "connecté" : "hors ligne"}</div><div class="sub">${state.stream === "open" ? "flux temps réel actif" : "repli interrogation"}</div></div>
      <div class="kpi-tile"><div class="label">Sessions reçues</div><div class="value">${num(s?.counts?.sessions ?? 0)}</div></div>
      <div class="kpi-tile"><div class="label">Observations</div><div class="value">${num(s?.counts?.obs ?? 0)}</div><div class="sub">${num(s?.counts?.wifi ?? 0)} Wi-Fi · ${num(s?.counts?.ble ?? 0)} BLE</div></div>`;

    const host = root.querySelector("#dv-cards");
    if (!devices.length) { host.innerHTML = emptyState("Aucun module n'a encore publié.", "Allumez un module et vérifiez la connexion MQTT."); return; }

    host.innerHTML = devices.map((d) => {
      const st = d.state || {};
      const isSel = d.id === state.deviceId;
      const onlineNow = d.status === "online";
      const sig = st.rssi != null ? sigPct(st.rssi) : 0;
      const queue = Number(st.queue ?? 0);
      const queueMax = Number(st.queue_max ?? 30) || 30;
      const heap = st.heap;
      const heapMin = st.heap_min;
      const fix = st.fix_age_s;
      const fixTxt = fix == null ? "—" : fix < 0 ? "jamais" : `${fix} s`;

      return `<div class="card${isSel ? " selected" : ""}" data-id="${esc(d.id)}">
        <div class="card-head">
          <span class="dot ${onlineNow ? "ok" : "bad"}"></span>
          <h2>${esc(d.id)}</h2>
          <span class="badge ${onlineNow ? "ok" : "bad"}">${esc(d.status || "?")}</span>
          <span class="spacer"></span>
          <button class="btn sm" data-select="${esc(d.id)}" ${isSel ? "disabled" : ""}>${isSel ? "Sélectionné" : "Sélectionner"}</button>
          <button class="btn sm" data-status="${esc(d.id)}">Demander l'état</button>
        </div>
        <div class="card-body stack">
          <div class="grid cols-2" style="gap:14px">
            <dl class="kv">
              <dt>Dernier message</dt><dd>${esc(ago(d.last_msg_at))}</dd>
              <dt>Statut depuis</dt><dd>${esc(ago(d.status_at))}</dd>
              <dt>Dernière session</dt><dd>${d.last_session ? `#${esc(d.last_session.id)} · ${esc(ago(d.last_session.received_at))}` : "aucune"}</dd>
              <dt>Firmware</dt><dd>${st.fw ? esc(st.fw) : "—"}</dd>
              <dt>Démarrages</dt><dd>${st.boots != null ? `${esc(st.boots)} (${esc(st.reset || "?")})` : "—"}</dd>
              <dt>Uptime</dt><dd>${st.up_s != null ? `${Math.floor(st.up_s / 3600)} h ${Math.floor((st.up_s % 3600) / 60)} min` : "—"}</dd>
              <dt>Travail radio</dt><dd>${st.radio ? esc(st.radio) : "aucun"}</dd>
              <dt>Intervalle</dt><dd>${st.interval === 0 ? "continu" : st.interval != null ? `${esc(st.interval)} s` : "—"}</dd>
              <dt>Scan</dt><dd>${st.wifi_passes != null ? `${esc(st.wifi_passes)} passe(s) Wi-Fi` : "—"} · ${st.ble_ms ? `BLE ${esc(st.ble_ms)} ms` : "BLE off"}${st.passive_only ? " · passif" : ""}</dd>
              <dt>Session file</dt><dd>${st.queue != null ? `${esc(st.queue)} en attente · ${esc(st.sent ?? 0)} envoyées${st.dropped ? ` · ${esc(st.dropped)} perdues` : ""}` : "—"}</dd>
              <dt>GNSS</dt><dd>${fix == null ? "—" : fix < 0 ? "jamais de position" : `dernier fix ${esc(fixTxt)}`}</dd>
            </dl>
            <div class="stack" style="gap:11px">
              ${gauge("Signal 4G", st.rssi != null ? `${esc(st.rssi)} dBm` : "—", sig, sigKind(sig))}
              ${gauge("File d'envoi", `${queue} / ${queueMax}`, (queue / queueMax) * 100, queue / queueMax > .8 ? "warn" : "")}
              ${gauge("RAM interne libre", heap != null ? kb(heap) : "—", heap != null ? Math.min(100, (heap / 300_000) * 100) : 0, heap != null && heap < 60_000 ? "warn" : "ok")}
              <div class="kv"><dt>RAM min</dt><dd>${heapMin != null ? kb(heapMin) : "—"}</dd>
              <dt>Liaison</dt><dd>IP ${st.ip ? "✔" : "✘"} · MQTT ${st.mqtt ? "✔" : "✘"}</dd>
              <dt>État lu</dt><dd>${esc(ago(d.state_at))}</dd></div>
            </div>
          </div>
        </div>
      </div>`;
    }).join("");

    host.querySelectorAll("[data-select]").forEach((b) =>
      b.addEventListener("click", () => setDevice(b.dataset.select)));
    host.querySelectorAll("[data-status]").forEach((b) =>
      b.addEventListener("click", () => askStatus(b.dataset.status)));
  }

  async function askStatus(id) {
    try {
      await sendCommand(id, "status");
      toast({ title: "Demande d'état envoyée", sub: id, kind: "" });
    } catch (e) {
      toast({ title: "Échec de la demande", sub: e.message, kind: "bad" });
    }
  }

  const offSummary = on("summary", render);
  const offStream = on("stream", render);
  render();

  return { destroy() { offSummary(); offStream(); }, refresh: render };
}
