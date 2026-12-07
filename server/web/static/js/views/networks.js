// Vue Réseaux : onglets Wi-Fi / BLE, filtres, table triable, export, fiche au clic.
import { getNetworks, exportUrl } from "../api.js";
import { on, state } from "../store.js";
import { createTable } from "../ui/table.js";
import { showNetwork } from "../networkDetail.js";
import { esc, ago, mfgrName, band, secClass, rssiClass, skeletonRow, debounce, num } from "../ui/dom.js";
import { toast } from "../ui/toast.js";

const TABS = [["WIFI", "Wi-Fi"], ["BLE", "BLE"], ["", "Tout"]];

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div class="tabs" id="nw-tabs" role="tablist">
          ${TABS.map(([v, label], i) => `<button role="tab" data-type="${v}"${i === 0 ? ' class="active"' : ""}>${label}</button>`).join("")}
        </div>
        <span class="spacer"></span>
        <a class="btn sm" id="nw-export" href="${exportUrl()}">Export WiGLE CSV</a>
      </div>
      <div class="card-body" style="padding-bottom:6px">
        <div class="row">
          <input id="nw-q" type="search" placeholder="SSID, nom ou adresse…" style="flex:1;min-width:200px">
          <select id="nw-sort" title="Tri">
            <option value="last">Plus récents</option>
            <option value="rssi">Meilleur signal</option>
            <option value="seen">Plus souvent vus</option>
            <option value="ssid">Nom (A→Z)</option>
          </select>
        </div>
      </div>
      <div id="nw-table" class="card-body tight"></div>
    </div>`;

  const filters = { type: "WIFI", q: "", sort: "last" };
  const tableHost = root.querySelector("#nw-table");
  tableHost.innerHTML = `<div class="table-wrap"><table class="data"><tbody>${skeletonRow(10, 8)}</tbody></table></div>`;

  const table = createTable(tableHost, {
    pageSize: 50,
    sortKey: null,
    rowKey: (r) => `${r.type}:${r.mac}`,
    onRowClick: (r) => showNetwork(r.mac, r.type, ctx),
    emptyText: "Aucun réseau pour ces filtres.",
    columns: [
      {
        key: "type", label: "Type", render: (r) =>
          `<span class="badge tag-type ${r.type}">${r.type === "WIFI" ? "Wi-Fi" : "BLE"}</span>`,
      },
      { key: "mac", label: "Adresse", render: (r) => `<span class="mono">${esc(r.mac)}</span>` },
      {
        key: "ssid", label: "SSID / nom", wrap: true,
        render: (r) => r.ssid ? esc(r.ssid) : '<span class="muted">(masqué)</span>',
      },
      {
        key: "auth", label: "Sécurité",
        render: (r) => r.type === "WIFI"
          ? `<span class="badge ${secClass(r.auth)}">${esc(r.auth || "?")}</span>`
          : '<span class="muted">—</span>',
      },
      {
        key: "mfgr", label: "Fabricant", sortValue: (r) => r.mfgr,
        render: (r) => r.type === "BLE"
          ? `<span class="muted">${esc(mfgrName(r.mfgr, state.companies))}</span>`
          : '<span class="muted">—</span>',
      },
      {
        key: "band", label: "Bande", align: "right",
        sortValue: (r) => (r.freq || (r.channel > 14 ? 5000 : 2400)),
        render: (r) => (r.type === "WIFI" ? esc(band(r)) : '<span class="muted">—</span>'),
      },
      {
        key: "channel", label: "Canal", align: "right",
        render: (r) => (r.type === "WIFI" ? esc(r.channel ?? "—") : '<span class="muted">—</span>'),
      },
      {
        key: "best_rssi", label: "RSSI", align: "right",
        render: (r) => `<span class="${rssiClass(r.best_rssi)}">${esc(r.best_rssi)} dBm</span>`,
      },
      { key: "seen", label: "Vu", align: "right", render: (r) => num(r.seen) },
      { key: "updated_at", label: "Dernière", align: "right", render: (r) => esc(ago(r.updated_at)) },
    ],
  });

  async function load() {
    const p = { sort: filters.sort, limit: 500 };
    if (filters.type) p.type = filters.type;
    if (filters.q) p.q = filters.q;
    try {
      const rows = await getNetworks(p);
      table.setRows(rows);
      root.querySelector("#nw-export").href = exportUrl({ device: state.deviceId, type: filters.type });
    } catch (e) {
      toast({ title: "Chargement des réseaux impossible", sub: e.message, kind: "bad" });
    }
  }

  root.querySelectorAll("#nw-tabs button").forEach((b) => b.addEventListener("click", () => {
    filters.type = b.dataset.type;
    root.querySelectorAll("#nw-tabs button").forEach((x) => x.classList.toggle("active", x === b));
    load();
  }));

  const reload = debounce(load, 250);
  root.querySelector("#nw-sort").addEventListener("change", (e) => { filters.sort = e.target.value; load(); });
  root.querySelector("#nw-q").addEventListener("input", (e) => { filters.q = e.target.value.trim(); reload(); });

  const offNet = on("net", reload);
  const offSess = on("session", reload);
  const offSum = on("summary", reload);
  const offDev = on("device", load);

  load();
  return {
    destroy() { offNet(); offSess(); offSum(); offDev(); },
    refresh: load,
    focusSearch() { root.querySelector("#nw-q").focus(); },
  };
}
