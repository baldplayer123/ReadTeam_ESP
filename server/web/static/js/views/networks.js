// Vue Réseaux : barre de filtres rapides, tableau dense triable, fiche au clic.
import { getNetworks, exportUrl } from "../api.js";
import { on, state } from "../store.js";
import { createTable } from "../ui/table.js";
import { showNetwork } from "../networkDetail.js";
import {
  esc, ago, mfgrName, band, secKind, num, skeletonRow, debounce, copyToClipboard,
  typeBadge, secBadge, rssiCell, countLabel,
} from "../ui/dom.js";
import { toast } from "../ui/toast.js";

// key, libellé, type envoyé à l'API, prédicat client complémentaire.
const QUICK = [
  { key: "all", label: "Tous", type: "" },
  { key: "wifi", label: "Wi-Fi", type: "WIFI" },
  { key: "ble", label: "BLE", type: "BLE" },
  { key: "open", label: "Ouverts", type: "WIFI", test: (r) => secKind(r.auth) === "open" },
  { key: "wpa", label: "WPA2/3", type: "WIFI", test: (r) => ["wpa2", "wpa3"].includes(secKind(r.auth)) },
  { key: "5g", label: "5 GHz", type: "WIFI", test: (r) => band(r) === "5 GHz" },
];

// Ordre demandé par l'API → colonne et sens du tri affiché dans l'en-tête.
const SORT_COL = {
  last: ["updated_at", -1],
  rssi: ["best_rssi", -1],
  seen: ["seen", -1],
  ssid: ["ssid", 1],
};

const COPY_ICON = '<svg class="ic-copy" viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="5" width="7" height="7" rx="1.5"/><path d="M9 3.5V3a1.5 1.5 0 0 0-1.5-1.5H3A1.5 1.5 0 0 0 1.5 3v4.5A1.5 1.5 0 0 0 3 9h.5"/></svg>';
const DONE_ICON = '<svg class="ic-done" viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m2.5 7.5 3 3 6-6.5"/></svg>';

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="card">
      <div class="nw-toolbar">
        <div class="search-field">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input id="nw-q" type="search" placeholder="SSID, nom ou adresse…" autocomplete="off" spellcheck="false" aria-label="Rechercher un réseau">
          <button type="button" class="search-clear" id="nw-clear" title="Effacer la recherche (Échap)" aria-label="Effacer la recherche" hidden>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
          </button>
        </div>
        <div class="seg" id="nw-quick" role="radiogroup" aria-label="Filtres rapides">
          ${QUICK.map((q, i) => `<button type="button" role="radio" data-quick="${q.key}" aria-checked="${i === 0}" class="${i === 0 ? "active" : ""}">${q.label}</button>`).join("")}
        </div>
        <span class="toolbar-count" id="nw-count" aria-live="polite">—</span>
        <button type="button" class="btn ghost sm" id="nw-reset" title="Effacer la recherche et les filtres rapides" hidden>Réinitialiser</button>
        <span class="spacer"></span>
        <label class="sr-only" for="nw-sort">Tri</label>
        <select id="nw-sort" title="Tri">
          <option value="last">Plus récents</option>
          <option value="rssi">Meilleur signal</option>
          <option value="seen">Plus souvent vus</option>
          <option value="ssid">Nom (A→Z)</option>
          <option value="" disabled>Tri de colonne</option>
        </select>
        <a class="btn ghost sm" id="nw-export" href="${exportUrl()}" title="Export WiGLE CSV">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 21h16"/></svg>
          Export
        </a>
      </div>
      <div id="nw-table" class="card-body tight"></div>
    </div>`;

  const filters = { type: "", q: "", sort: "last", quick: "all" };
  const countEl = root.querySelector("#nw-count");
  const resetEl = root.querySelector("#nw-reset");
  const tableHost = root.querySelector("#nw-table");
  tableHost.innerHTML = `<div class="table-wrap"><table class="data"><tbody>${skeletonRow(9, 8)}</tbody></table></div>`;

  let allRows = [];
  let loadSeq = 0;
  let customSort = null;   // tri d'en-tête hors des ordres proposés par l'API

  const table = createTable(tableHost, {
    pageSize: 50,
    sortKey: SORT_COL.last[0],
    dir: SORT_COL.last[1],
    rowKey: (r) => `${r.type}:${r.mac}`,
    onRowClick: (r) => showNetwork(r.mac, r.type, ctx),
    onSort: (key, dir) => {
      // Reflète dans le sélecteur les tris d'en-tête qui correspondent à un ordre connu.
      const match = Object.entries(SORT_COL).find(([, [k, d]]) => k === key && d === dir);
      root.querySelector("#nw-sort").value = match ? match[0] : "";
      customSort = match ? null : { key, dir };
      if (match) filters.sort = match[0];
    },
    emptyText: "Aucun réseau ne correspond à ces filtres.",
    columns: [
      {
        key: "type", label: "Type", render: (r) => typeBadge(r.type),
      },
      {
        key: "mac", label: "Adresse", sortValue: (r) => r.mac,
        render: (r) => `<span class="copy-cell">
          <span class="mono">${esc(r.mac)}</span>
          <button type="button" class="copy-btn" data-copy="${esc(r.mac)}" title="Copier l'adresse" aria-label="Copier l'adresse ${esc(r.mac)}">${COPY_ICON}${DONE_ICON}</button>
        </span>`,
      },
      {
        key: "ssid", label: "SSID / nom", wrap: true,
        render: (r) => r.ssid
          ? `<span class="ssid-main">${esc(r.ssid)}</span>${r.type === "BLE"
            ? `<span class="ssid-sub">${esc(mfgrName(r.mfgr, state.companies))}</span>` : ""}`
          : `<span class="muted">(masqué)</span>${r.type === "BLE"
            ? `<span class="ssid-sub">${esc(mfgrName(r.mfgr, state.companies))}</span>` : ""}`,
      },
      {
        key: "auth", label: "Sécurité",
        render: (r) => (r.type === "WIFI" ? secBadge(r.auth) : '<span class="muted">—</span>'),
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
        render: (r) => rssiCell(r.best_rssi),
      },
      { key: "seen", label: "Vues", align: "right", render: (r) => num(r.seen) },
      { key: "updated_at", label: "Dernière vue", align: "right", render: (r) => esc(ago(r.updated_at)) },
    ],
  });

  function renderCount(shown, total) {
    countEl.innerHTML = countLabel(shown, "réseau", "réseaux")
      + (shown !== total ? `<span class="muted"> sur ${num(total)}</span>` : "");
  }

  // Le bouton de réinitialisation n'apparaît que si un filtre est actif.
  function syncReset() {
    resetEl.hidden = !filters.q && filters.quick === "all";
  }

  function apply() {
    const q = QUICK.find((x) => x.key === filters.quick) || QUICK[0];
    const rows = q.test ? allRows.filter(q.test) : allRows;
    const [key, dir] = customSort
      ? [customSort.key, customSort.dir]
      : (SORT_COL[filters.sort] || SORT_COL.last);
    // Tri posé avant le rendu : un seul passage DOM.
    table.setSort(key, dir, false);
    table.setRows(rows, true);
    renderCount(rows.length, allRows.length);
  }

  async function load() {
    const seq = ++loadSeq;
    const q = QUICK.find((x) => x.key === filters.quick) || QUICK[0];
    filters.type = q.type;
    const p = { sort: filters.sort, limit: 500 };
    if (filters.type) p.type = filters.type;
    if (filters.q) p.q = filters.q;
    try {
      const rows = await getNetworks(p);
      if (seq !== loadSeq) return;   // réponse d'une requête devenue obsolète
      allRows = rows;
      apply();
      root.querySelector("#nw-export").href = exportUrl({ device: state.deviceId, type: filters.type });
    } catch (e) {
      if (seq !== loadSeq) return;
      toast({ title: "Chargement des réseaux impossible", sub: e.message, kind: "bad" });
    }
  }

  root.querySelectorAll("#nw-quick button").forEach((b) => b.addEventListener("click", () => {
    filters.quick = b.dataset.quick;
    root.querySelectorAll("#nw-quick button").forEach((x) => {
      const on2 = x === b;
      x.classList.toggle("active", on2);
      x.setAttribute("aria-checked", String(on2));
    });
    syncReset();
    load();
  }));

  resetEl.addEventListener("click", () => {
    filters.quick = "all";
    filters.q = "";
    qInput.value = "";
    syncClear();
    root.querySelectorAll("#nw-quick button").forEach((x) => {
      const on2 = x.dataset.quick === "all";
      x.classList.toggle("active", on2);
      x.setAttribute("aria-checked", String(on2));
    });
    syncReset();
    load();
  });

  const reload = debounce(load, 250);
  root.querySelector("#nw-sort").addEventListener("change", (e) => {
    filters.sort = e.target.value || "last";
    customSort = null;
    load();
  });

  const qInput = root.querySelector("#nw-q");
  const clearBtn = root.querySelector("#nw-clear");
  const syncClear = () => { clearBtn.hidden = !qInput.value; };
  qInput.addEventListener("input", (e) => {
    filters.q = e.target.value.trim();
    syncClear();
    syncReset();
    reload();
  });
  qInput.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !qInput.value) return;
    e.stopPropagation();
    qInput.value = "";
    filters.q = "";
    syncClear();
    syncReset();
    load();
  });
  clearBtn.addEventListener("click", () => {
    qInput.value = "";
    filters.q = "";
    syncClear();
    syncReset();
    qInput.focus();
    load();
  });

  tableHost.addEventListener("click", (e) => {
    const btn = e.target.closest(".copy-btn");
    if (!btn) return;
    e.preventDefault();
    copyToClipboard(btn.dataset.copy, btn);
  });

  const offNet = on("net", reload);
  const offSess = on("session", reload);
  const offSum = on("summary", reload);
  const offDev = on("device", load);

  syncClear();
  syncReset();
  load();
  return {
    destroy() { offNet(); offSess(); offSum(); offDev(); },
    refresh: load,
    focusSearch() { qInput.focus(); qInput.select(); },
  };
}
