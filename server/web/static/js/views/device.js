// Vue Module : fiches des modules, jauges d'état et métadonnées alignées.
import { on, state, setDevice } from "../store.js";
import { sendCommand } from "../api.js";
import { esc, ago, num, kb, emptyState } from "../ui/dom.js";
import { toast } from "../ui/toast.js";

// Signal 4G : -100 dBm (0 %) → -30 dBm (100 %).
const sigPct = (rssi) => rssi == null ? 0 : Math.max(0, Math.min(100, ((rssi + 100) / 70) * 100));
const sigKind = (p) => p > 66 ? "ok" : p > 33 ? "warn" : "bad";

function gauge({ label, value, pct, kind = "", ticks = [], note = "" }) {
  const w = Math.max(0, Math.min(100, pct || 0));
  return `<div class="gauge">
    <div class="g-label"><span>${esc(label)}</span><b>${esc(value)}</b></div>
    <div class="track">
      <div class="fill ${kind}" style="width:${w.toFixed(1)}%"></div>
      ${ticks.map((t) => `<i class="tick" style="left:${t}%"></i>`).join("")}
    </div>
    ${note ? `<div class="g-note">${esc(note)}</div>` : ""}
  </div>`;
}

// Métadonnée alignée : libellé à gauche, valeur en chasse fixe à droite.
const meta = (k, v, mono = true) =>
  `<div class="meta-row"><dt>${esc(k)}</dt><dd${mono ? ' class="mono"' : ""}>${esc(v)}</dd></div>`;

const fmtUp = (s) => {
  if (s == null) return "—";
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
};

const fmtBle = (ms) => (!ms ? "BLE off" : ms % 1000 === 0 ? `BLE ${ms / 1000} s` : `BLE ${ms} ms`);

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="grid kpi" id="dv-kpi"></div>
    <div class="section-head">
      <span class="section-title">Modules</span>
      <span class="spacer"></span>
      <span class="muted small" id="dv-note"></span>
    </div>
    <div class="stack" id="dv-cards"></div>`;

  function render() {
    const s = state.summary;
    const devices = s?.devices || [];
    const online = devices.filter((d) => d.status === "online").length;

    root.querySelector("#dv-kpi").innerHTML = `
      <div class="kpi-tile">
        <div class="label">Modules</div>
        <div class="value">${num(devices.length)}</div>
        <div class="sub">${num(online)} en ligne · ${num(devices.length - online)} hors ligne</div>
      </div>
      <div class="kpi-tile">
        <div class="label">Broker MQTT</div>
        <div class="value text">${s?.broker ? "Connecté" : "Hors ligne"}</div>
        <div class="sub">${state.stream === "open" ? "flux temps réel actif" : "repli interrogation 6 s"}</div>
      </div>
      <div class="kpi-tile">
        <div class="label">Sessions reçues</div>
        <div class="value">${num(s?.counts?.sessions ?? 0)}</div>
        <div class="sub">${num(s?.counts?.wifi ?? 0)} réseaux Wi-Fi · ${num(s?.counts?.ble ?? 0)} BLE</div>
      </div>
      <div class="kpi-tile">
        <div class="label">Observations</div>
        <div class="value">${num(s?.counts?.obs ?? 0)}</div>
        <div class="sub">mesures cumulées en base</div>
      </div>`;

    root.querySelector("#dv-note").textContent = devices.length
      ? `${num(devices.length)} module(s) connu(s) · état rafraîchi en continu`
      : "";

    const host = root.querySelector("#dv-cards");
    if (!devices.length) {
      host.innerHTML = `<div class="card"><div class="card-body">${
        emptyState("Aucun module n'a encore publié.", "Allumez un module et vérifiez la connexion MQTT.")
      }</div></div>`;
      return;
    }

    host.innerHTML = devices.map((d) => {
      const st = d.state || {};
      const isSel = d.id === state.deviceId;
      const onlineNow = d.status === "online";
      const sig = st.rssi != null ? sigPct(st.rssi) : 0;
      const queue = Number(st.queue ?? 0);
      const queueMax = Number(st.queue_max ?? 30) || 30;
      const queuePct = queueMax ? (queue / queueMax) * 100 : 0;
      const heap = st.heap;
      const heapMin = st.heap_min;
      const heapPct = heap != null ? Math.min(100, (heap / 300_000) * 100) : 0;
      const fix = st.fix_age_s;
      const radio = st.radio && st.radio !== "aucun" ? st.radio : null;

      return `<div class="card mod-card${isSel ? " selected" : ""}" data-id="${esc(d.id)}">
        <div class="card-head">
          <span class="dot ${onlineNow ? "ok" : "bad"}"></span>
          <h2>${esc(d.id)}</h2>
          <span class="badge ${onlineNow ? "ok" : "bad"}">${esc(d.status || "?")}</span>
          ${radio ? `<span class="badge acc">radio ${esc(radio)}</span>` : ""}
          <span class="spacer"></span>
          <span class="muted small">vu ${esc(ago(d.last_msg_at))}</span>
          <button class="btn sm" data-select="${esc(d.id)}" ${isSel ? "disabled" : ""}>${isSel ? "Sélectionné" : "Sélectionner"}</button>
          <button class="btn sm" data-status="${esc(d.id)}">Demander l'état</button>
        </div>
        <div class="card-body">
          <div class="mod-grid">
            <section class="mod-block">
              <div class="block-title">Télémétrie radio</div>
              ${gauge({
                label: "Signal 4G",
                value: st.rssi != null ? `${st.rssi} dBm` : "—",
                pct: sig, kind: sigKind(sig), ticks: [33, 66],
                note: "bon ≥ −67 dBm · faible < −77 dBm",
              })}
              ${gauge({
                label: "File MQTT",
                value: `${queue} / ${queueMax}`,
                pct: queuePct, kind: queuePct > 80 ? "warn" : queuePct > 40 ? "" : "ok",
                ticks: [80],
                note: st.sent != null ? `${st.sent} envoyées${st.dropped ? ` · ${st.dropped} perdues` : ""}` : "sessions en attente d'envoi",
              })}
              ${gauge({
                label: "RAM interne",
                value: heap != null ? kb(heap) : "—",
                pct: heapPct, kind: heap != null && heap < 60_000 ? "bad" : heap != null && heap < 120_000 ? "warn" : "ok",
                ticks: [20, 40],
                note: `minimum ${heapMin != null ? kb(heapMin) : "—"} · alerte < 60 Ko`,
              })}
              <dl class="meta">
                ${meta("Uptime", fmtUp(st.up_s))}
                ${meta("Démarrages", st.boots != null ? `${st.boots} (${st.reset || "?"})` : "—")}
                ${meta("GNSS", fix == null ? "—" : fix < 0 ? "jamais de position" : `dernier fix il y a ${fix} s`)}
              </dl>
            </section>
            <section class="mod-block">
              <div class="block-title">Métadonnées</div>
              <dl class="meta">
                ${meta("Firmware", st.fw || "—")}
                ${meta("Scan", st.wifi_passes != null
                  ? `${st.wifi_passes} passe(s) Wi-Fi · ${fmtBle(st.ble_ms)}${st.passive_only ? " · passif" : ""}`
                  : "—")}
                ${meta("Intervalle", st.interval === 0 ? "continu" : st.interval != null ? `${st.interval} s` : "—")}
                ${meta("Liaison", `IP ${st.ip ? "oui" : "non"} · MQTT ${st.mqtt ? "oui" : "non"}`)}
                ${meta("Travail radio", st.radio || "aucun")}
                ${meta("Dernière session", d.last_session ? `#${d.last_session.id} · ${ago(d.last_session.received_at)}` : "aucune")}
                ${meta("En ligne depuis", ago(d.status_at))}
                ${meta("État lu", ago(d.state_at))}
              </dl>
            </section>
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
