// Vue Sessions : tableau dense, filtre par module, export WiGLE et détail dans le drawer.
import { getSessions, exportUrl } from "../api.js";
import { on, state } from "../store.js";
import { createTable } from "../ui/table.js";
import {
  esc, utc, ago, dur, num, skeletonRow, debounce, emptyState, copyToClipboard,
} from "../ui/dom.js";
import { toast } from "../ui/toast.js";
import { openDrawer } from "../ui/drawer.js";

const CROSSHAIR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>';
const SCAN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 12 4.5 4.5"/><path d="M12 3a9 9 0 1 0 9 9"/><circle cx="12" cy="12" r="2"/></svg>';
const DOWNLOAD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 21h16"/></svg>';
const COPY_ICON = '<svg class="ic-copy" viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="5" width="7" height="7" rx="1.5"/><path d="M9 3.5V3a1.5 1.5 0 0 0-1.5-1.5H3A1.5 1.5 0 0 0 1.5 3v4.5A1.5 1.5 0 0 0 3 9h.5"/></svg>';
const DONE_ICON = '<svg class="ic-done" viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2.5 7.5 3 3 6-6.5"/></svg>';

const isValidFix = (f) => !!(f && f.valid && Number.isFinite(Number(f.lat)) && Number.isFinite(Number(f.lon)));
const validFixes = (r) => (Array.isArray(r?.fix) ? r.fix : []).filter(isValidFix);
const firstFix = (r) => validFixes(r)[0] || null;
const coordText = (f) => `${Number(f.lat).toFixed(6)}, ${Number(f.lon).toFixed(6)}`;
const countCell = (v, ignored) =>
  (v == null ? "—" : `${num(v)}${ignored ? ` <span class="muted">(+${num(ignored)})</span>` : ""}`);

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="grid kpi" id="ss-kpi"></div>
    <div class="card">
      <div class="nw-toolbar">
        <label class="sr-only" for="ss-device">Filtrer par module</label>
        <select id="ss-device" title="Filtrer par module"><option value="">Tous les modules</option></select>
        <span class="toolbar-count" id="ss-count" aria-live="polite">—</span>
        <span class="spacer"></span>
        <a class="btn ghost sm" id="ss-export" href="${exportUrl()}" title="Exporter les observations en CSV WiGLE">
          ${DOWNLOAD}<span class="btn-label">Export WiGLE</span>
        </a>
      </div>
      <div id="ss-table" class="card-body tight"></div>
    </div>`;

  const tableHost = root.querySelector("#ss-table");
  const select = root.querySelector("#ss-device");
  const countEl = root.querySelector("#ss-count");
  const exportEl = root.querySelector("#ss-export");
  const filters = { device: "" };
  const knownDevices = new Set();
  let loadSeq = 0;

  tableHost.innerHTML = `<div class="table-wrap"><table class="data"><tbody>${skeletonRow(8, 7)}</tbody></table></div>`;

  const table = createTable(tableHost, {
    pageSize: 40,
    sortKey: "received_at", dir: -1,
    rowKey: (r) => `${r.device}#${r.id}`,
    onRowClick: (r) => showSession(r, ctx),
    emptyText: "Aucune session reçue.",
    columns: [
      { key: "id", label: "#", align: "right", render: (r) => `<span class="mono">${esc(r.id)}</span>` },
      {
        key: "t", label: "Début (UTC)",
        render: (r) => r.t
          ? `<span class="cell-stack"><span class="mono">${esc(utc(r.t))}</span><span class="cell-sub">${esc(ago(r.t))}</span></span>`
          : '<span class="muted">heure inconnue</span>',
      },
      { key: "device", label: "Module", render: (r) => `<span class="mono">${esc(r.device)}</span>` },
      { key: "dur_ms", label: "Durée", align: "right", render: (r) => `<span class="mono">${esc(dur(r.dur_ms))}</span>` },
      { key: "wifi", label: "Wi-Fi", align: "right", render: (r) => countCell(r.wifi, r.wifi_ign) },
      { key: "ble", label: "BLE", align: "right", render: (r) => countCell(r.ble, r.ble_ign) },
      {
        key: "fix", label: "Position GPS",
        sortValue: (r) => validFixes(r).length,
        render: (r) => {
          const fixes = validFixes(r);
          if (!fixes.length) return '<span class="muted">aucun fix</span>';
          return `<span class="cell-stack"><span class="mono">${esc(coordText(fixes[0]))}</span><span class="cell-sub">${fixes.length}/3 fixes</span></span>`;
        },
      },
      {
        key: "map", label: "Carte", align: "right", sortable: false,
        render: (r) => {
          const f = firstFix(r);
          if (!f) return '<span class="muted">—</span>';
          return `<button type="button" class="btn ghost icon sm row-act" data-map data-lat="${f.lat}" data-lon="${f.lon}"
            title="Centrer la carte" aria-label="Centrer la carte sur la session ${esc(r.id)}">${CROSSHAIR}</button>`;
        },
      },
    ],
  });

  function syncDevices(rows = []) {
    (state.summary?.devices || []).forEach((d) => knownDevices.add(d.id));
    rows.forEach((r) => { if (r.device) knownDevices.add(r.device); });
    if (filters.device) knownDevices.add(filters.device);

    const ids = [...knownDevices].sort((a, b) => a.localeCompare(b, "fr", { numeric: true }));
    const sig = `${ids.join("|")}::${filters.device}`;
    if (select.dataset.sig !== sig) {
      select.dataset.sig = sig;
      select.innerHTML = `<option value="">Tous les modules</option>`
        + ids.map((id) => `<option value="${esc(id)}">${esc(id)}</option>`).join("");
    }
    select.value = filters.device;
    select.disabled = ids.length === 0;
  }

  function syncExport() {
    exportEl.href = exportUrl(filters.device ? { device: filters.device } : {});
    exportEl.title = filters.device
      ? `Exporter les observations de ${filters.device} en CSV WiGLE`
      : "Exporter toutes les observations en CSV WiGLE";
  }

  function renderCount(rows) {
    countEl.innerHTML = `<b>${num(rows.length)}</b> session${rows.length > 1 ? "s" : ""}`
      + (filters.device ? `<span class="muted"> · ${esc(filters.device)}</span>` : "");
  }

  function renderKpi(rows) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const todayTs = today.getTime() / 1000;
    const nToday = rows.filter((r) => (r.t || 0) >= todayTs).length;
    const avg = rows.length ? rows.reduce((a, r) => a + (r.dur_ms || 0), 0) / rows.length / 1000 : 0;
    const obs = rows.reduce((a, r) => a + (r.rows || 0), 0);
    const withFix = rows.filter((r) => validFixes(r).length).length;
    const gpsPct = rows.length ? Math.round((withFix / rows.length) * 100) : 0;
    root.querySelector("#ss-kpi").innerHTML = `
      <div class="kpi-tile">
        <div class="label">Sessions aujourd'hui</div>
        <div class="value">${num(nToday)}</div>
        <div class="sub">${num(rows.length)} sur la période chargée</div>
      </div>
      <div class="kpi-tile">
        <div class="label">Durée moyenne</div>
        <div class="value">${avg.toFixed(1)}<span class="sub" style="font-size:13px"> s</span></div>
        <div class="sub">par session de scan</div>
      </div>
      <div class="kpi-tile">
        <div class="label">Observations cumulées</div>
        <div class="value">${num(obs)}</div>
        <div class="sub">lignes WiGLE reçues</div>
      </div>
      <div class="kpi-tile">
        <div class="label">Couverture GPS</div>
        <div class="value">${gpsPct}<span class="sub" style="font-size:13px"> %</span></div>
        <div class="sub">${num(withFix)} session${withFix > 1 ? "s" : ""} avec position</div>
      </div>`;
  }

  function renderEmpty() {
    const filtered = !!filters.device;
    const text = filtered ? `Aucune session pour ${filters.device}.` : "Aucune session reçue.";
    const sub = filtered
      ? "Choisissez « Tous les modules » ou lancez un nouveau scan."
      : "Lancez un scan depuis le module sélectionné pour alimenter l'historique.";
    tableHost.innerHTML = `<div class="empty-block">
      ${emptyState(text, sub)}
      <button type="button" class="btn sm" data-ss-scan>${SCAN} Scanner maintenant</button>
    </div>`;
  }

  async function load() {
    const seq = ++loadSeq;
    tableHost.setAttribute("aria-busy", "true");
    try {
      const q = { limit: 500 };
      if (filters.device) q.device = filters.device;
      const rows = await getSessions(q);
      if (seq !== loadSeq) return;
      syncDevices(rows);
      syncExport();
      table.setRows(rows);
      renderKpi(rows);
      renderCount(rows);
      if (!rows.length) renderEmpty();
    } catch (e) {
      if (seq !== loadSeq) return;
      toast({ title: "Chargement des sessions impossible", sub: e.message, kind: "bad" });
    } finally {
      if (seq === loadSeq) tableHost.removeAttribute("aria-busy");
    }
  }

  select.addEventListener("change", () => {
    filters.device = select.value;
    load();
  });

  const onClick = (e) => {
    const mapBtn = e.target.closest("[data-map]");
    if (mapBtn) {
      e.preventDefault();
      e.stopPropagation();
      ctx.focusOnMap(Number(mapBtn.dataset.lat), Number(mapBtn.dataset.lon));
      return;
    }
    if (e.target.closest("[data-ss-scan]")) ctx.scanNow();
  };
  root.addEventListener("click", onClick);

  const reload = debounce(load, 300);
  const offSess = on("session", reload);
  const offSum = on("summary", () => { syncDevices(); reload(); });
  const offDev = on("device", () => { syncDevices(); reload(); });

  syncDevices();
  syncExport();
  load();

  return {
    destroy() {
      offSess(); offSum(); offDev();
      root.removeEventListener("click", onClick);
    },
    refresh: load,
  };
}

/** Détail d'une session dans le drawer : horodatage, compteurs et positions GPS. */
function showSession(r, ctx) {
  const fixes = Array.isArray(r.fix) ? r.fix : [];
  const labels = ["Début", "Milieu", "Fin"];
  const valid = validFixes(r);
  const first = valid[0] || null;

  const fixRows = fixes.length ? fixes.map((f, i) => {
    const ok = isValidFix(f);
    const off = Number(f?.t_off);
    const offTxt = Number.isFinite(off) ? `+${off} s` : "—";
    const coord = ok ? coordText(f) : "pas de position";
    return `<div class="ss-fix${ok ? "" : " muted"}">
      <span class="ss-fix-k">${labels[i] || `Fix ${i + 1}`}<span class="ss-fix-t">${esc(offTxt)}</span></span>
      <span class="mono ss-fix-v">${esc(coord)}</span>
      ${ok ? `<span class="ss-fix-acts">
        <button type="button" class="copy-btn" data-copy="${esc(coord)}" title="Copier les coordonnées" aria-label="Copier les coordonnées">${COPY_ICON}${DONE_ICON}</button>
        <button type="button" class="btn ghost sm" data-fix-lat="${f.lat}" data-fix-lon="${f.lon}" title="Centrer la carte sur cette position">${CROSSHAIR}<span class="btn-label">Centrer</span></button>
      </span>` : ""}
    </div>`;
  }).join("") : '<div class="empty">Aucune position enregistrée pour cette session.</div>';

  const html = `
    <div class="ss-session-head">
      <div class="ss-session-id"><span class="ss-k">Session</span><span class="mono">#${esc(r.id)}</span></div>
      <span class="badge mono">${esc(r.device)}</span>
      ${valid.length ? `<span class="badge ok">${valid.length}/3 fixes</span>` : '<span class="badge warn">sans GPS</span>'}
    </div>

    <div class="grid kpi ss-detail-kpis">
      <div class="kpi-tile"><div class="label">Wi-Fi</div><div class="value">${num(r.wifi)}</div><div class="sub">${num(r.wifi_ign)} ignorés</div></div>
      <div class="kpi-tile"><div class="label">BLE</div><div class="value">${num(r.ble)}</div><div class="sub">${num(r.ble_ign)} ignorés</div></div>
      <div class="kpi-tile"><div class="label">Lignes</div><div class="value">${num(r.rows)}</div><div class="sub">${num(r.nofix)} sans GPS</div></div>
      <div class="kpi-tile"><div class="label">Durée</div><div class="value">${esc(dur(r.dur_ms))}</div><div class="sub">${num(r.parts)} partie${r.parts > 1 ? "s" : ""}</div></div>
    </div>

    <div class="section-title">Horodatage</div>
    <dl class="kv">
      <dt>Début (UTC)</dt><dd class="mono">${esc(r.t ? utc(r.t) : "inconnu")}</dd>
      <dt>Reçue</dt><dd>${esc(ago(r.received_at))}</dd>
      <dt>Module</dt><dd class="mono">${esc(r.device)}</dd>
    </dl>

    <div class="section-title">Positions GPS <span class="muted">· ${valid.length}/3 valides</span></div>
    <div class="ss-fixes">${fixRows}</div>

    <div class="ss-detail-actions">
      <button type="button" class="btn sm primary" id="ss-detail-map"${first ? "" : " disabled"}>
        ${CROSSHAIR}<span class="btn-label">Centrer la carte</span>
      </button>
      <a class="btn ghost sm" href="${exportUrl({ device: r.device })}" title="Exporter les observations en CSV WiGLE">
        ${DOWNLOAD}<span class="btn-label">Export WiGLE</span>
      </a>
    </div>`;

  openDrawer(`Session #${r.id} · ${r.device}`, html);

  const body = document.getElementById("drawer-body");
  if (!body) return;
  if (first) {
    body.querySelector("#ss-detail-map")?.addEventListener("click", () => {
      ctx.focusOnMap(Number(first.lat), Number(first.lon));
    });
  }
  body.querySelectorAll("[data-fix-lat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ctx.focusOnMap(Number(btn.dataset.fixLat), Number(btn.dataset.fixLon));
    });
  });
  body.querySelectorAll(".copy-btn[data-copy]").forEach((btn) => {
    btn.addEventListener("click", () => { copyToClipboard(btn.dataset.copy, btn); });
  });
}
