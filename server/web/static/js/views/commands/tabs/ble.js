// Onglet BLE : résumés de détection passive publiés par les modules sur ecole/<id>/ext.
// Un skimmer n'est qu'une hypothèse : le module publie certain:false, l'onglet ne conclut pas.
import { api, openStream } from "../../../api.js";
import {
  emptyState, esc, clock, ago, num, rssiMeter, copyToClipboard,
} from "../../../ui/dom.js";

export const meta = {
  id: "ble",
  label: "BLE",
  order: 70,
  hint: "Alertes et appareils Bluetooth repérés",
};

const KEEP = 50;                      // même plafond que la mémoire bornée du serveur
const KIND = { skimmer: "Skimmer", airtag: "AirTag", tag: "Tag connu", hid: "HID" };

const COPY_ICON = '<svg class="ic-copy" viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="5" width="7" height="7" rx="1.5"/><path d="M9 3.5V3a1.5 1.5 0 0 0-1.5-1.5H3A1.5 1.5 0 0 0 1.5 3v4.5A1.5 1.5 0 0 0 3 9h.5"/></svg>';
const DONE_ICON = '<svg class="ic-done" viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m2.5 7.5 3 3 6-6.5"/></svg>';

const CAUTION = "Un skimmer est une hypothèse, jamais une certitude : le module publie certain:false, "
  + "et ni un nom d'annonce ni un profil ne prouvent un skimmer. Aucun score n'est calculé ici, "
  + "seuls les champs reçus sont affichés.";

const count = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? "—" : num(Number(v)));
const rssiOf = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));

// Libellé d'une classe d'appareil, limité aux valeurs reçues (le skimmer reste une hypothèse).
function kindLabel(k) {
  const s = String(k ?? "");
  if (!s) return "—";
  return s === "skimmer" ? `${KIND[s]} (hypothèse)` : KIND[s] || s;
}

// Une entrée est exploitable seulement si elle vient d'un résumé « ble_alerts » daté.
function normalize(raw) {
  if (!raw || typeof raw !== "object") return null;
  const p = raw.payload;
  if (!p || typeof p !== "object" || p.cmd !== "ble_alerts") return null;
  const t = Number(raw.received_at);
  if (!Number.isFinite(t)) return null;
  return { device: String(raw.device ?? ""), payload: p, received_at: t };
}

const keyOf = (a) => `${a.device}|${a.received_at}`;

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="section-head">
      <span class="section-title">BLE</span>
      <span class="muted small" id="ble-count"></span>
      <span class="spacer"></span>
      <span class="muted small">${KEEP} dernières alertes par module</span>
    </div>
    <div class="grid cols-2">
      <div class="card">
        <div class="card-head">
          <h2>Dernières alertes</h2>
          <span class="spacer"></span>
          <span class="muted small" id="ble-state">flux en attente</span>
        </div>
        <div class="card-body tight" id="ble-list"></div>
      </div>
      <div class="card">
        <div class="card-head">
          <h2>Synthèse</h2>
          <span class="spacer"></span>
          <span class="badge warn" title="Le module publie certain:false : un skimmer reste une hypothèse">hypothèse</span>
          <span class="badge" id="ble-mode">—</span>
        </div>
        <div class="card-body stack">
          <div class="grid kpi" id="ble-kpi"></div>
          <p class="note">${esc(CAUTION)}</p>
        </div>
      </div>
    </div>
    <div class="card">
      <div class="card-head">
        <h2>Exemples d'appareils</h2>
        <span class="spacer"></span>
        <span class="muted small" id="ble-ex-src"></span>
      </div>
      <div class="card-body tight" id="ble-examples"></div>
    </div>`;

  const listHost = root.querySelector("#ble-list");
  const countEl = root.querySelector("#ble-count");
  const stateEl = root.querySelector("#ble-state");
  const kpiHost = root.querySelector("#ble-kpi");
  const modeEl = root.querySelector("#ble-mode");
  const exHost = root.querySelector("#ble-examples");
  const exSrc = root.querySelector("#ble-ex-src");

  let alerts = [];        // du plus récent au plus ancien
  let selected = null;    // clé de l'alerte détaillée
  let opened = false;     // le flux a déjà été ouvert une fois
  let streamState = "idle"; // idle | open | error
  let truncated = false;  // l'historique serveur dépasse ce qui est conservé

  const current = () => alerts.find((a) => keyOf(a) === selected) || alerts[0] || null;

  function syncState() {
    stateEl.textContent = streamState === "open"
      ? (truncated ? "flux connecté · historique borné" : "flux connecté")
      : streamState === "error" ? "flux interrompu" : "flux en attente";
  }

  function renderList() {
    if (!alerts.length) {
      listHost.innerHTML = emptyState("Aucune alerte BLE",
        "Un résumé n'est publié qu'en fin de scan, et seulement si un appareil a été classé.");
      return;
    }
    const rows = alerts.map((a) => {
      const p = a.payload;
      const on = a === current();
      return `<tr class="clickable${on ? " selected" : ""}" data-key="${esc(keyOf(a))}">
        <td class="mono" title="${esc(ago(a.received_at))}">${esc(clock(a.received_at))}</td>
        <td class="mono">${esc(a.device || "—")}</td>
        <td>${esc(p.mode || "—")}</td>
        <td class="num">${count(p.suspects)}</td>
        <td class="num">${count(p.skimmer)}</td>
        <td class="num">${count(p.airtag)}</td>
        <td class="num">${count(p.tag)}</td>
        <td class="num">${count(p.hid)}</td>
      </tr>`;
    }).join("");
    listHost.innerHTML = `<div class="table-wrap">
      <table class="data">
        <thead><tr><th>Heure</th><th>Module</th><th>Mode</th>
          <th class="num">Suspects</th><th class="num">Skimmer</th><th class="num">AirTag</th>
          <th class="num">Tag</th><th class="num">HID</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  }

  function renderSummary() {
    const a = current();
    const p = a?.payload || null;
    modeEl.textContent = p?.mode ? String(p.mode) : "—";
    const tiles = [
      ["Suspects", p ? count(p.suspects) : "—", p ? `mode ${p.mode || "?"}` : "aucune alerte"],
      ["Skimmer", p ? count(p.skimmer) : "—", "hypothèse, jamais certain"],
      ["AirTag", p ? count(p.airtag) : "—", "accessoire Find My"],
      ["Tags", p ? count(p.tag) : "—", "trackers connus"],
      ["HID", p ? count(p.hid) : "—", "clavier, souris, manette"],
    ];
    kpiHost.innerHTML = tiles.map(([label, value, sub]) =>
      `<div class="kpi-tile"><div class="label">${esc(label)}</div>
        <div class="value">${value}</div><div class="sub">${esc(sub)}</div></div>`).join("");
  }

  function renderExamples() {
    const a = current();
    if (!a) {
      exSrc.textContent = "";
      exHost.innerHTML = emptyState("Aucun exemple",
        "Les exemples arrivent avec le premier résumé d'alerte.");
      return;
    }
    exSrc.textContent = `${a.device || "module inconnu"} · ${clock(a.received_at)}`;
    const ex = Array.isArray(a.payload.ex) ? a.payload.ex : [];
    if (!ex.length) {
      exHost.innerHTML = emptyState("Aucun exemple dans ce résumé",
        "Le module n'a cité aucun appareil pour cette alerte.");
      return;
    }
    const rows = ex.map((e) => {
      const addr = typeof e?.addr === "string" ? e.addr : "";
      const rssi = rssiOf(e?.rssi);
      const copy = addr
        ? `<button type="button" class="copy-btn" data-copy="${esc(addr)}" title="Copier l'adresse" aria-label="Copier l'adresse ${esc(addr)}">${COPY_ICON}${DONE_ICON}</button>`
        : "";
      return `<tr>
        <td>${esc(kindLabel(e?.k))}</td>
        <td><span class="copy-cell"><span class="mono">${esc(addr || "—")}</span>${copy}</span></td>
        <td class="num"><span class="rssi-cell">${rssiMeter(rssi)}<span class="mono">${esc(rssi == null ? "—" : `${rssi} dBm`)}</span></span></td>
      </tr>`;
    }).join("");
    exHost.innerHTML = `<div class="table-wrap">
      <table class="data">
        <thead><tr><th>Type</th><th>Adresse</th><th class="num">RSSI</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  }

  function render() {
    if (selected && !alerts.some((a) => keyOf(a) === selected)) selected = null;
    if (!selected && alerts.length) selected = keyOf(alerts[0]);
    countEl.textContent = alerts.length ? `${alerts.length} alerte(s) en mémoire` : "";
    renderList();
    renderSummary();
    renderExamples();
  }

  // Ajout d'une alerte reçue sur le flux : dédoublonnage par module + horodatage.
  function addAlert(raw) {
    const a = normalize(raw);
    if (!a) return;
    if (ctx.state.deviceId && a.device !== ctx.state.deviceId) return;
    const k = keyOf(a);
    if (alerts.some((x) => keyOf(x) === k)) return;
    alerts = [a, ...alerts].slice(0, KEEP);
    render();
  }

  // Historique : le serveur ne garde que les dernières alertes, en mémoire.
  async function load({ silent = false } = {}) {
    const q = new URLSearchParams({ limit: String(KEEP) });
    if (ctx.state.deviceId) q.set("device", ctx.state.deviceId);
    try {
      const res = await api("/api/ext?" + q.toString());
      const list = Array.isArray(res?.events) ? res.events : [];
      const dev = ctx.state.deviceId;
      // Fusion avec ce que le flux a déjà livré : une alerte reçue pendant la requête n'est pas perdue.
      const merged = new Map(alerts.filter((a) => !dev || a.device === dev).map((a) => [keyOf(a), a]));
      for (const a of list.map(normalize)) {
        if (a && (!dev || a.device === dev)) merged.set(keyOf(a), a);
      }
      alerts = [...merged.values()].sort((x, y) => y.received_at - x.received_at).slice(0, KEEP);
      truncated = !!res?.truncated;
      syncState();
      render();
    } catch (e) {
      if (silent) return;
      listHost.innerHTML = `<div class="card-body"><span class="badge bad">historique indisponible</span>
        <span class="muted small"> ${esc(e.message)}</span></div>`;
    }
  }

  listHost.addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-key]");
    if (!tr) return;
    selected = tr.dataset.key;
    render();
  });

  exHost.addEventListener("click", (e) => {
    const btn = e.target.closest(".copy-btn");
    if (!btn) return;
    e.preventDefault();
    copyToClipboard(btn.dataset.copy, btn);
  });

  const offDevice = ctx.on("device", () => load());
  const stream = openStream((ev) => {
    if (ev?.type === "ext") addAlert(ev);
  }, (st) => {
    streamState = st === "open" ? "open" : "error";
    syncState();
    if (st === "open") {
      if (opened) load({ silent: true });   // reconnexion : rattrapage des alertes manquées
      opened = true;
    }
  });

  load();

  return () => {
    offDevice();
    stream.close();
  };
}
