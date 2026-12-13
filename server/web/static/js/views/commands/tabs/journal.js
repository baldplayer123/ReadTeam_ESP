// Onglet Journal : acquittements des commandes et accès aux consoles de travail.
import { el, esc } from "../../../ui/dom.js";
import { DOT, STATE_LABEL, fmtDur } from "../shared.js";

export const meta = {
  id: "journal",
  label: "Journal",
  order: 40,
  hint: "Acquittements des commandes et suivi des travaux",
};

export function mount(root, ctx) {
  root.innerHTML = `
    <div class="section-head">
      <span class="section-title">Journal</span>
      <span class="muted small" id="jrn-count"></span>
      <span class="spacer"></span>
      <span class="muted small">60 derniers acquittements</span>
    </div>
    <div class="card">
      <div class="ack-head" aria-hidden="true">
        <span>Statut</span><span>Heure</span><span>Durée</span><span>Commande</span>
        <span>Résumé du payload</span><span>Module</span><span></span>
      </div>
      <div id="jrn-log" class="ack-list" role="log" aria-live="polite"></div>
    </div>`;

  const logHost = root.querySelector("#jrn-log");
  const countEl = root.querySelector("#jrn-count");
  const rows = new Map();   // clé d'entrée -> ligne du DOM

  function rowHtml(e) {
    return `<div class="ack-row ${esc(e.kind)}"${e.rid != null ? ` data-rid="${esc(String(e.rid))}"` : ""}>
      <span class="ack-state"><span class="dot ${esc(DOT[e.kind] || "")}"></span>${esc(e.label || STATE_LABEL[e.kind] || "")}</span>
      <span class="ack-time mono">${esc(e.time || "—")}</span>
      <span class="ack-dur mono">${esc(fmtDur(e.durMs))}</span>
      <span class="ack-cmd mono">${esc(e.cmd || "—")}</span>
      <span class="ack-txt" title="${esc(e.title || e.text || "")}">${esc(e.text || "")}</span>
      <span class="ack-dev mono">${esc(e.device || "")}</span>
      <button type="button" class="btn ghost sm ack-open" hidden>Console</button>
    </div>`;
  }

  function insert(e) {
    const node = el(rowHtml(e));
    rows.set(e.key, node);
    logHost.insertBefore(node, logHost.firstChild);
    return node;
  }

  function refresh(e) {
    const node = rows.get(e.key);
    if (!node) { insert(e); return; }
    node.className = `ack-row ${e.kind}`;
    node.querySelector(".ack-state").innerHTML =
      `<span class="dot ${esc(DOT[e.kind] || "")}"></span>${esc(e.label || STATE_LABEL[e.kind] || "")}`;
    node.querySelector(".ack-time").textContent = e.time || "—";
    node.querySelector(".ack-dur").textContent = fmtDur(e.durMs);
    node.querySelector(".ack-cmd").textContent = e.cmd || "—";
    const txt = node.querySelector(".ack-txt");
    txt.textContent = e.text || "";
    txt.title = e.title || e.text || "";
    node.querySelector(".ack-dev").textContent = e.device || "";
    if (e.rid != null) node.dataset.rid = String(e.rid);
  }

  // Affiche le bouton « Console » des lignes rattachées au suivi en mémoire.
  function syncConsole() {
    const st = ctx.console.state();
    for (const node of rows.values()) {
      const b = node.querySelector(".ack-open");
      const rid = node.dataset.rid;
      const open = st.exists && rid != null && String(st.rid) === rid;
      b.hidden = !open;
      if (open) {
        b.title = `${st.title} — ${st.ended ? "terminé" : "en cours"}`;
        b.dataset.job = st.job || "";
      }
    }
  }

  function renderCount() {
    countEl.textContent = `${ctx.journal.total} réponses`;
  }

  function renderAll() {
    logHost.innerHTML = "";
    rows.clear();
    // entries est trié du plus récent au plus ancien : insertion en file pour garder cet ordre.
    for (const e of [...ctx.journal.entries].reverse()) insert(e);
    renderCount();
    syncConsole();
  }

  logHost.addEventListener("click", (e) => {
    if (e.target.closest(".ack-open")) ctx.console.reopen();
  });

  const offs = [
    ctx.on("journal", (ev) => {
      if (ev?.type === "reset") { renderAll(); return; }
      if (ev?.type === "add") insert(ev.entry);
      else if (ev?.entry) refresh(ev.entry);
      syncConsole();
    }),
    ctx.on("jobconsole", syncConsole),
  ];

  renderAll();

  return () => { offs.forEach((off) => off()); };
}
