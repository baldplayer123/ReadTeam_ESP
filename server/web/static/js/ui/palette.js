// Palette de commandes (Ctrl+K) : navigation, actions, recherche de réseaux.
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

const svg = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ""}</svg>`;

let controller = null;
let items = [];
let cursor = 0;
let seq = 0;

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
    else if (e.key === "Escape") { e.preventDefault(); closePalette(); }
  });
  backdrop.addEventListener("click", closePalette);
  list.addEventListener("click", (e) => {
    const li = e.target.closest("li[data-i]");
    if (li) run(items[Number(li.dataset.i)]);
  });
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); }
  });
}

function debounceSearch() {
  let t;
  return () => {
    clearTimeout(t);
    t = setTimeout(search, 160);
  };
}

async function search() {
  const q = $("#palette-input").value.trim();
  const base = baseItems();
  if (q.length < 2) { setItems(base); return; }
  const ql = q.toLowerCase();
  const local = base.filter((i) => i.label.toLowerCase().includes(ql) || (i.hint || "").toLowerCase().includes(ql));
  const mySeq = ++seq;
  let nets = [];
  try {
    nets = await getNetworks({ q, limit: 8, sort: "last" });
  } catch { /* ignore */ }
  if (mySeq !== seq) return;
  const netItems = nets.map((n) => ({
    label: n.ssid || "(sans nom)",
    hint: `${n.mac} · ${n.type === "WIFI" ? "Wi-Fi" : "BLE"}`,
    icon: "wifi",
    run: () => { closePalette(); controller?.openNetwork?.(n); },
  }));
  setItems([...local, ...netItems]);
}

function baseItems() {
  const nav = [
    ["map", "Aller à la carte"], ["networks", "Aller aux réseaux"], ["sessions", "Aller aux sessions"],
    ["device", "Voir le module"], ["stats", "Voir les statistiques"], ["commands", "Envoyer une commande"],
  ].map(([route, label]) => ({ label, icon: route, run: () => { closePalette(); controller?.navigate(route); } }));
  return [
    ...nav,
    { label: "Basculer le thème", icon: "theme", run: () => { closePalette(); controller?.toggleTheme(); } },
    { label: "Scanner maintenant", icon: "scan", run: () => { closePalette(); controller?.scanNow(); } },
    { label: "Exporter en CSV (WiGLE)", icon: "download", run: () => { closePalette(); controller?.exportCsv(); } },
    { label: "Rafraîchir les données", icon: "sessions", run: () => { closePalette(); controller?.refresh(); } },
  ];
}

function setItems(list) {
  items = list; cursor = 0;
  $("#palette-list").innerHTML = items.length
    ? items.map((it, i) => `<li data-i="${i}" class="${i === 0 ? "active" : ""}">
        ${svg(it.icon)}<span>${esc(it.label)}</span>${it.hint ? `<span class="hint">${esc(it.hint)}</span>` : ""}
      </li>`).join("")
    : `<li class="muted" style="cursor:default">Aucun résultat</li>`;
}

function move(d) {
  if (!items.length) return;
  cursor = (cursor + d + items.length) % items.length;
  [...$("#palette-list").children].forEach((li, i) => li.classList.toggle("active", i === cursor));
  $("#palette-list").children[cursor]?.scrollIntoView({ block: "nearest" });
}

function run(it) { if (it?.run) it.run(); }

export function openPalette(prefill = "") {
  const p = $("#palette"), bd = $("#palette-backdrop"), input = $("#palette-input");
  bd.classList.add("open");
  p.classList.add("open");
  p.setAttribute("aria-hidden", "false");
  input.value = prefill;
  input.focus();
  search();
}

export function closePalette() {
  $("#palette-backdrop").classList.remove("open");
  const p = $("#palette");
  p.classList.remove("open");
  p.setAttribute("aria-hidden", "true");
  $("#palette-input").value = "";
}

export const paletteOpen = () => $("#palette").classList.contains("open");
