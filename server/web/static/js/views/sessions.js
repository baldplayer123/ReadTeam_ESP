// Vue Sessions : tableau compact + résumé.
import { getSessions } from "../api.js";
import { on, state } from "../store.js";
import { createTable } from "../ui/table.js";
import { esc, utc, ago, dur, num, skeletonRow, debounce } from "../ui/dom.js";
import { toast } from "../ui/toast.js";

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="grid cols-3" id="ss-kpi"></div>
    <div class="card">
      <div class="card-head">
        <h2>Sessions reçues</h2>
        <span class="spacer"></span>
        <label class="check"><input type="checkbox" id="ss-only" checked> module sélectionné</label>
      </div>
      <div id="ss-table" class="card-body tight"></div>
    </div>`;

  const tableHost = root.querySelector("#ss-table");
  tableHost.innerHTML = `<div class="table-wrap"><table class="data"><tbody>${skeletonRow(9, 6)}</tbody></table></div>`;

  const table = createTable(tableHost, {
    pageSize: 40,
    sortKey: "received_at", dir: -1,
    rowKey: (r) => `${r.device}#${r.id}`,
    emptyText: "Aucune session reçue.",
    columns: [
      { key: "device", label: "Module", render: (r) => `<span class="mono">${esc(r.device)}</span>` },
      { key: "id", label: "#", align: "right", render: (r) => esc(r.id) },
      { key: "t", label: "Début (UTC)", render: (r) => `<span class="mono">${esc(utc(r.t))}</span>` },
      { key: "dur_ms", label: "Durée", align: "right", render: (r) => esc(dur(r.dur_ms)) },
      {
        key: "fix", label: "Fix", align: "right",
        sortValue: (r) => (r.fix || []).filter((f) => f && f.valid).length,
        render: (r) => {
          const n = (r.fix || []).filter((f) => f && f.valid).length;
          return `<span class="badge ${n ? "ok" : "warn"}">${n}/3</span>`;
        },
      },
      {
        key: "wifi", label: "Wi-Fi", align: "right",
        render: (r) => `${num(r.wifi)}${r.wifi_ign ? ` <span class="muted">(+${num(r.wifi_ign)})</span>` : ""}`,
      },
      {
        key: "ble", label: "BLE", align: "right",
        render: (r) => `${num(r.ble)}${r.ble_ign ? ` <span class="muted">(+${num(r.ble_ign)})</span>` : ""}`,
      },
      { key: "rows", label: "Lignes", align: "right", render: (r) => num(r.rows) },
      { key: "received_at", label: "Reçue", align: "right", render: (r) => esc(ago(r.received_at)) },
    ],
  });

  async function load() {
    try {
      const onlyDev = root.querySelector("#ss-only").checked;
      const q = { limit: 500 };
      if (onlyDev && state.deviceId) q.device = state.deviceId;
      const rows = await getSessions(q);
      table.setRows(rows);
      renderKpi(rows);
    } catch (e) {
      toast({ title: "Chargement des sessions impossible", sub: e.message, kind: "bad" });
    }
  }

  function renderKpi(rows) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const todayTs = today.getTime() / 1000;
    const nToday = rows.filter((r) => (r.t || 0) >= todayTs).length;
    const avg = rows.length ? rows.reduce((a, r) => a + (r.dur_ms || 0), 0) / rows.length / 1000 : 0;
    const obs = rows.reduce((a, r) => a + (r.rows || 0), 0);
    root.querySelector("#ss-kpi").innerHTML = `
      <div class="kpi-tile"><div class="label">Sessions aujourd'hui</div><div class="value">${num(nToday)}</div></div>
      <div class="kpi-tile"><div class="label">Durée moyenne</div><div class="value">${avg.toFixed(1)}<span class="sub" style="font-size:13px"> s</span></div></div>
      <div class="kpi-tile"><div class="label">Observations cumulées</div><div class="value">${num(obs)}</div></div>`;
  }

  const reload = debounce(load, 300);
  root.querySelector("#ss-only").addEventListener("change", load);
  const offSess = on("session", reload);
  const offSum = on("summary", reload);
  const offDev = on("device", load);

  load();
  return { destroy() { offSess(); offSum(); offDev(); }, refresh: load };
}
