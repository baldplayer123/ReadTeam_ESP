// Vue Commandes : shell d'onglets modulaires. Chaque onglet est un module autonome
// (commands/tabs/*.js) monté à la demande ; le contexte commun vit dans commands/shared.js.
import { esc } from "../ui/dom.js";
import { createContext } from "./commands/shared.js";
import * as pilotage from "./commands/tabs/pilotage.js";
import * as captures from "./commands/tabs/captures.js";
import * as evil from "./commands/tabs/evil.js";
import * as journal from "./commands/tabs/journal.js";
import * as wps from "./commands/tabs/wps.js";
import * as lan from "./commands/tabs/lan.js";
import * as ble from "./commands/tabs/ble.js";

const TABS = [pilotage, captures, evil, journal, wps, lan, ble]
  .map((mod) => ({ meta: mod.meta, mount: mod.mount }))
  .sort((a, b) => a.meta.order - b.meta.order);

const TAB_IDS = new Set(TABS.map((t) => t.meta.id));
const TAB_HASH = /^#\/commands\/([a-z0-9-]+)$/;

// app.js ne connaît que #/commands : l'onglet demandé est lu ici, avant que la route globale
// ne soit résolue, puis remis dans le hash par le shell (replaceState, sans rechargement).
let bootTab = null;
{
  const m = location.hash.match(TAB_HASH);
  if (m && TAB_IDS.has(m[1])) {
    bootTab = m[1];
    history.replaceState(null, "", "#/commands");
  }
}

let activeTab = null;   // dernier onglet ouvert (conservé d'un montage à l'autre)
let shell = null;       // shell monté, pour garder la main sur les hashes d'onglet

// Hash édité à la main ou lien direct : on reste sur la vue Commandes et on applique l'onglet.
window.addEventListener("hashchange", (e) => {
  const m = location.hash.match(TAB_HASH);
  if (!m || !shell || !TAB_IDS.has(m[1])) return;
  e.stopImmediatePropagation();
  shell.select(m[1]);
});

export function mount(root, ctx) {
  const shared = createContext(ctx);
  let currentId = null;
  let cleanup = null;

  root.innerHTML = `
    <div class="cmd-nav">
      <div class="cmd-tabs" role="tablist" aria-label="Sections du poste de commandes">
        ${TABS.map((t) => `<button type="button" class="cmd-tab" role="tab" id="cmd-tab-${esc(t.meta.id)}" aria-controls="cmd-panel-${esc(t.meta.id)}" aria-selected="false" tabindex="-1" data-tab="${esc(t.meta.id)}">${esc(t.meta.label)}</button>`).join("")}
      </div>
      <p class="cmd-hint" id="cmd-hint"></p>
    </div>
    <div class="cmd-panels">
      ${TABS.map((t) => `<div class="cmd-panel" id="cmd-panel-${esc(t.meta.id)}" role="tabpanel" aria-labelledby="cmd-tab-${esc(t.meta.id)}" hidden></div>`).join("\n      ")}
    </div>`;

  const tablist = root.querySelector(".cmd-tabs");
  const panelHost = root.querySelector(".cmd-panels");
  const hintEl = root.querySelector("#cmd-hint");
  const buttonOf = (id) => root.querySelector(`#cmd-tab-${id}`);
  const panelOf = (id) => panelHost.querySelector(`#cmd-panel-${id}`);

  function unmountCurrent() {
    if (!currentId) return;
    if (cleanup) {
      try { cleanup(); } catch (e) { console.error(e); }
      cleanup = null;
    }
    const panel = panelOf(currentId);
    if (panel) {
      panel.hidden = true;
      panel.innerHTML = "";
    }
    const btn = buttonOf(currentId);
    if (btn) {
      btn.classList.remove("active");
      btn.setAttribute("aria-selected", "false");
      btn.setAttribute("tabindex", "-1");
    }
    currentId = null;
  }

  function select(id, { focus = false } = {}) {
    const tab = TABS.find((t) => t.meta.id === id) || TABS[0];
    const nextId = tab.meta.id;
    if (nextId === currentId) {
      if (focus) buttonOf(nextId)?.focus();
      return;
    }
    unmountCurrent();

    currentId = nextId;
    activeTab = nextId;
    const panel = panelOf(nextId);
    panel.hidden = false;
    const btn = buttonOf(nextId);
    btn.classList.add("active");
    btn.setAttribute("aria-selected", "true");
    btn.setAttribute("tabindex", "0");
    hintEl.textContent = tab.meta.hint || "";
    cleanup = tab.mount(panel, shared) || null;
    if (focus) btn.focus();
    if (location.hash !== `#/commands/${nextId}`) {
      history.replaceState(null, "", `#/commands/${nextId}`);
    }
  }

  tablist.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tab]");
    if (btn) select(btn.dataset.tab);
  });

  // Navigation clavier ←/→ (boucle) et Home/End, avec activation immédiate.
  tablist.addEventListener("keydown", (e) => {
    const idx = TABS.findIndex((t) => t.meta.id === currentId);
    let next = null;
    if (e.key === "ArrowRight") next = (idx + 1) % TABS.length;
    else if (e.key === "ArrowLeft") next = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TABS.length - 1;
    if (next == null) return;
    e.preventDefault();
    select(TABS[next].meta.id, { focus: true });
  });

  const wanted = [bootTab, activeTab].find((id) => id && TAB_IDS.has(id));
  bootTab = null;
  select(wanted || TABS[0].meta.id);

  shell = { select };

  return {
    destroy() {
      unmountCurrent();
      shared.destroy();
      shell = null;
    },
    refresh() { shared.journal.reload(); },
  };
}
