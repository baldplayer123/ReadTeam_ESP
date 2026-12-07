// Panneau latéral de détails.
import { $ } from "./dom.js";

let openCount = 0;
let lastFocus = null;

export function openDrawer(title, bodyHtml) {
  const d = $("#drawer"), bd = $("#drawer-backdrop");
  $("#drawer-title").textContent = title;
  $("#drawer-body").innerHTML = bodyHtml;
  if (!d.classList.contains("open")) lastFocus = document.activeElement;
  d.classList.add("open");
  bd.classList.add("open");
  d.setAttribute("aria-hidden", "false");
  openCount++;
  $("#drawer-close").focus({ preventScroll: true });
}

export function closeDrawer() {
  const d = $("#drawer"), bd = $("#drawer-backdrop");
  if (!d.classList.contains("open")) return;
  d.classList.remove("open");
  bd.classList.remove("open");
  d.setAttribute("aria-hidden", "true");
  openCount = 0;
  if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
}

export function drawerOpen() {
  return $("#drawer").classList.contains("open");
}

// Fermeture par clic sur le fond, bouton ou Échap (Échap est géré globalement dans app.js).
document.addEventListener("DOMContentLoaded", () => {
  $("#drawer-close")?.addEventListener("click", closeDrawer);
  $("#drawer-backdrop")?.addEventListener("click", closeDrawer);
});
