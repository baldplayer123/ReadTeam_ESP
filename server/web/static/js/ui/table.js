// Table triable et paginée (côté client).
import { esc, num } from "./dom.js";

const ICON_ASC = '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 7.5 6 4l3.5 3.5"/></svg>';
const ICON_DESC = '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>';
const ICON_IDLE = '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 4.8 6 2.3l2.5 2.5M3.5 7.2 6 9.7l2.5-2.5"/></svg>';

export function createTable(host, opts) {
  const cfg = {
    columns: opts.columns,
    pageSize: opts.pageSize || 50,
    rowKey: opts.rowKey || ((r, i) => i),
    onRowClick: opts.onRowClick || null,
    selectedKey: opts.selectedKey || (() => null),
    emptyText: opts.emptyText || "Aucune donnée",
    onSort: opts.onSort || null,
  };
  const st = { rows: [], sortKey: opts.sortKey || null, dir: opts.dir || -1, page: 0 };

  function sorted() {
    if (!st.sortKey) return st.rows;
    const col = cfg.columns.find((c) => c.key === st.sortKey);
    const val = col?.sortValue || ((r) => r[st.sortKey]);
    return [...st.rows].sort((a, b) => {
      const x = val(a), y = val(b);
      if (x == null) return 1;
      if (y == null) return -1;
      if (typeof x === "number" && typeof y === "number") return (x - y) * st.dir;
      return String(x).localeCompare(String(y), "fr", { numeric: true }) * st.dir;
    });
  }

  function render() {
    const rows = sorted();
    const pages = Math.max(1, Math.ceil(rows.length / cfg.pageSize));
    st.page = Math.min(st.page, pages - 1);
    const slice = rows.slice(st.page * cfg.pageSize, (st.page + 1) * cfg.pageSize);
    const sel = cfg.selectedKey();

    const thead = cfg.columns.map((c) => {
      const sortable = c.sortable !== false;
      const active = st.sortKey === c.key;
      const cls = [sortable ? "sortable" : "", active ? "sorted" : "", c.align === "right" ? "num" : ""].filter(Boolean).join(" ");
      const aria = active ? (st.dir > 0 ? "ascending" : "descending") : "none";
      // Le pictogramme inactif reste dans le flux : la colonne ne bouge pas au tri.
      const ind = sortable
        ? `<span class="sort-ind${active ? "" : " idle"}" aria-hidden="true">${active ? (st.dir > 0 ? ICON_ASC : ICON_DESC) : ICON_IDLE}</span>`
        : "";
      return `<th class="${cls}" data-key="${esc(c.key)}" scope="col" aria-sort="${aria}"${sortable ? ' tabindex="0"' : ""}>`
        + `<span class="th-label">${esc(c.label)}</span>${ind}</th>`;
    }).join("");

    const body = slice.length ? slice.map((r, i) => {
      const key = cfg.rowKey(r, st.page * cfg.pageSize + i);
      const tds = cfg.columns.map((c) => {
        const cls = [c.align === "right" ? "num" : "", c.wrap ? "wrap" : ""].filter(Boolean).join(" ");
        return `<td class="${cls}">${c.render(r)}</td>`;
      }).join("");
      const clickable = cfg.onRowClick ? "clickable" : "";
      return `<tr class="${clickable}${key === sel ? " selected" : ""}" data-key="${esc(key)}" tabindex="0">${tds}</tr>`;
    }).join("") : `<tr><td colspan="${cfg.columns.length}"><div class="empty">${esc(cfg.emptyText)}</div></td></tr>`;

    host.innerHTML = `<div class="table-wrap"><table class="data"><thead><tr>${thead}</tr></thead><tbody>${body}</tbody></table></div>
      <div class="table-foot">
        <span>${num(rows.length)} ligne${rows.length > 1 ? "s" : ""}</span>
        <span class="spacer"></span>
        <button class="btn sm" data-page="prev" ${st.page === 0 ? "disabled" : ""}>Précédent</button>
        <span class="page-ind">${st.page + 1} / ${pages}</span>
        <button class="btn sm" data-page="next" ${st.page >= pages - 1 ? "disabled" : ""}>Suivant</button>
      </div>`;

    host.querySelectorAll("th.sortable").forEach((th) => {
      const key = th.dataset.key;
      const doSort = () => {
        if (st.sortKey === key) st.dir = -st.dir;
        else { st.sortKey = key; st.dir = -1; }
        st.page = 0;
        cfg.onSort?.(st.sortKey, st.dir);
        render();
      };
      th.addEventListener("click", doSort);
      th.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); doSort(); } });
    });
    host.querySelector("[data-page='prev']")?.addEventListener("click", () => { st.page--; render(); });
    host.querySelector("[data-page='next']")?.addEventListener("click", () => { st.page++; render(); });
    host.querySelectorAll("tbody tr[data-key]").forEach((tr) => {
      const row = rows.find((r, i) => cfg.rowKey(r, i) === tr.dataset.key);
      const act = () => { if (cfg.onRowClick && row) cfg.onRowClick(row); };
      tr.addEventListener("click", (e) => {
        if (e.target.closest("button, a, input, select, textarea")) return;
        act();
      });
      tr.addEventListener("keydown", (e) => { if (e.key === "Enter") act(); });
    });
  }

  return {
    setRows(rows, resetPage = false) {
      st.rows = rows;
      if (resetPage) st.page = 0;
      render();
    },
    // `paint = false` laisse l'appelant enchaîner sur setRows (un seul rendu).
    setSort(key, dir, paint = true) { st.sortKey = key; st.dir = dir; st.page = 0; if (paint) render(); },
    getRows() { return st.rows; },
    resetPage() { st.page = 0; render(); },
    rerender: render,
  };
}
