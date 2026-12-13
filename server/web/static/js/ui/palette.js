// Palette de commandes (Ctrl+K) : navigation, actions et recherche de réseaux.
import { $, esc } from "./dom.js";
import { getNetworks } from "../api.js";

const ICONS = {
  map: '<path d="M9 4 4 6v14l5-2 6 2 5-2V4l-5 2-6-2Z"/><path d="M9 4v14M15 6v14"/>',
  networks: '<path d="M5 12.55a11 11 0 0 1 14 0"/><path d="M8.5 16.1a6 6 0 0 1 7 0"/><circle cx="12" cy="20" r="1"/><path d="M1.4 8.8a16 16 0 0 1 21.2 0"/>',
  sessions: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  device: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  stats: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  commands: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>',
  theme: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>',
  scan: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
  wifi: '<path d="M5 12.55a11 11 0 0 1 14 0"/><path d="M8.5 16.1a6 6 0 0 1 7 0"/><circle cx="12" cy="20" r="1"/>',
};

const svg = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;

// Raccourcis réellement actifs dans l'application (touches 1-6, S).
const NAV = [
  { route: "map", label: "Aller à la carte", icon: "map", key: "1", words: "navigation vue plan gps" },
  { route: "networks", label: "Aller aux réseaux", icon: "networks", key: "2", words: "navigation vue wifi ble ssid" },
  { route: "sessions", label: "Aller aux sessions", icon: "sessions", key: "3", words: "navigation vue historique" },
  { route: "device", label: "Voir le module", icon: "device", key: "4", words: "navigation vue état esp32" },
  { route: "stats", label: "Voir les statistiques", icon: "stats", key: "5", words: "navigation vue graphiques" },
  { route: "commands", label: "Envoyer une commande", icon: "commands", key: "6", words: "navigation vue poste radio" },
];

const ACTIONS = [
  { label: "Basculer le thème", icon: "theme", words: "clair sombre dark light apparence", run: (c) => c?.toggleTheme() },
  { label: "Scanner maintenant", icon: "scan", key: "S", words: "scan wifi ble lancer", run: (c) => c?.scanNow() },
  { label: "Exporter en CSV (WiGLE)", icon: "download", words: "export wigle csv télécharger", run: (c) => c?.exportCsv() },
  { label: "Rafraîchir les données", icon: "sessions", words: "refresh recharger actualiser", run: (c) => c?.refresh() },
];

let controller = null;
let items = [];
let cursor = 0;
let seq = 0;
let lastFocus = null;

/** Verrouille le défilement du document derrière la palette. */
function lockScroll(on) {
  document.documentElement.classList.toggle("palette-open", on);
  document.body.classList.toggle("palette-open", on);
}

export function initPalette(actions) {
  controller = actions;
  const input = $("#palette-input");
  const list = $("#palette-list");
  const backdrop = $("#palette-backdrop");

  input.addEventListener("input", debounceSearch());
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
    else if (e.key === "Enter") { e.preventDefault(); run(items[cursor]); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePalette(); }
  });
  backdrop.addEventListener("click", closePalette);
  list.addEventListener("click", (e) => {
    const li = e.target.closest("li[data-i]");
    if (li) run(items[Number(li.dataset.i)]);
  });
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (paletteOpen()) closePalette();
      else openPalette();
    }
  });
}

function debounceSearch() {
  let t;
  return () => {
    clearTimeout(t);
    t = setTimeout(search, 140);
  };
}

/** Met en gras la sous-chaîne recherchée (texte toujours échappé). */
function highlight(text, q) {
  const value = String(text ?? "");
  const needle = (q || "").toLowerCase();
  if (!needle) return esc(value);
  const lower = value.toLowerCase();
  let out = "", from = 0;
  for (;;) {
    const at = lower.indexOf(needle, from);
    if (at < 0) break;
    out += esc(value.slice(from, at)) + `<mark>${esc(value.slice(at, at + needle.length))}</mark>`;
    from = at + needle.length;
  }
  return out + esc(value.slice(from));
}

const matches = (item, q) => {
  if (!q) return true;
  const hay = `${item.label} ${item.hint || ""} ${item.words || ""}`.toLowerCase();
  return hay.includes(q.toLowerCase());
};

function localGroups(q) {
  const nav = NAV.map((n) => ({
    label: n.label,
    icon: n.icon,
    key: n.key,
    words: n.words,
    run: () => { closePalette(); controller?.navigate(n.route); },
  })).filter((i) => matches(i, q));

  const actions = ACTIONS.map((a) => ({
    label: a.label,
    icon: a.icon,
    key: a.key,
    words: a.words,
    run: () => { closePalette(); a.run(controller); },
  })).filter((i) => matches(i, q));

  return [
    { title: "Navigation", items: nav },
    { title: "Actions rapides", items: actions },
  ].filter((g) => g.items.length);
}

async function search() {
  const q = $("#palette-input").value.trim();
  const groups = localGroups(q);
  // Affichage immédiat des commandes locales ; les réseaux arrivent derrière.
  setGroups(groups, q);
  const mySeq = ++seq;
  if (q.length < 2) return;

  let nets = [];
  try {
    nets = await getNetworks({ q, limit: 8, sort: "last" });
  } catch { /* recherche réseau indisponible : on garde le local */ }
  if (mySeq !== seq || !paletteOpen()) return;
  if (!nets.length) return;

  const netItems = nets.map((n) => ({
    label: n.ssid || "(sans nom)",
    hint: `${n.mac} · ${n.type === "WIFI" ? "Wi-Fi" : "BLE"}`,
    icon: "wifi",
    run: () => { closePalette(); controller?.openNetwork?.(n); },
  }));
  setGroups([...groups, { title: "Réseaux", items: netItems }], q);
}

function setGroups(groups, q) {
  items = [];
  cursor = 0;
  const list = $("#palette-list");
  const count = $("#palette-count");
  let html = "";

  for (const group of groups) {
    if (!group.items.length) continue;
    html += `<li class="p-group" role="presentation">${esc(group.title)}</li>`;
    for (const it of group.items) {
      const i = items.length;
      items.push(it);
      const sub = it.hint ? `<span class="p-sub">${highlight(it.hint, q)}</span>` : "";
      const key = it.key ? `<span class="p-key"><kbd class="kbd">${esc(it.key)}</kbd></span>` : "";
      html += `<li role="option" data-i="${i}" aria-selected="${i === 0}" class="${i === 0 ? "active" : ""}">
        <span class="p-ico">${svg(it.icon)}</span>
        <span class="p-main"><span class="p-label">${highlight(it.label, q)}</span>${sub}</span>${key}
      </li>`;
    }
  }

  if (!items.length) {
    html = `<li class="p-empty" role="presentation">
      <span class="p-empty-t">Aucun résultat</span>
      <span class="p-empty-s">Essayez un SSID, une adresse MAC ou « carte ».</span>
    </li>`;
  }

  list.innerHTML = html;
  if (count) {
    count.textContent = items.length
      ? `${items.length} résultat${items.length > 1 ? "s" : ""}`
      : "";
  }
  list.scrollTop = 0;
}

function move(d) {
  if (!items.length) return;
  cursor = (cursor + d + items.length) % items.length;
  const lis = [...$("#palette-list").querySelectorAll("li[data-i]")];
  lis.forEach((li) => {
    const active = Number(li.dataset.i) === cursor;
    li.classList.toggle("active", active);
    li.setAttribute("aria-selected", String(active));
  });
  lis[cursor]?.scrollIntoView({ block: "nearest" });
}

function run(it) { if (it?.run) it.run(); }

export function openPalette(prefill = "") {
  const p = $("#palette"), bd = $("#palette-backdrop"), input = $("#palette-input");
  if (!p.classList.contains("open")) lastFocus = document.activeElement;
  bd.classList.add("open");
  p.classList.add("open");
  p.setAttribute("aria-hidden", "false");
  input.setAttribute("aria-expanded", "true");
  lockScroll(true);
  input.value = prefill;
  input.focus({ preventScroll: true });
  search();
}

export function closePalette() {
  const p = $("#palette");
  if (!p.classList.contains("open")) return;
  $("#palette-backdrop").classList.remove("open");
  p.classList.remove("open");
  p.setAttribute("aria-hidden", "true");
  $("#palette-input").value = "";
  $("#palette-input").setAttribute("aria-expanded", "false");
  lockScroll(false);
  ++seq;

  const target = lastFocus;
  lastFocus = null;
  if (target?.focus && document.contains(target)) {
    requestAnimationFrame(() => target.focus({ preventScroll: true }));
  }
}

export const paletteOpen = () => $("#palette").classList.contains("open");
