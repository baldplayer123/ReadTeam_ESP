// Panneau latéral de détails : ouverture/fermeture soignées, focus rendu à l'appelant.
import { $ } from "./dom.js";

let lastFocus = null;

/** Verrouille le défilement du document sans provoquer de décalage de mise en page. */
function lockScroll(on) {
  document.documentElement.classList.toggle("drawer-open", on);
  document.body.classList.toggle("drawer-open", on);
}

export function openDrawer(title, bodyHtml) {
  const d = $("#drawer"), bd = $("#drawer-backdrop");
  if (!d) return;
  if (!d.classList.contains("open")) lastFocus = document.activeElement;

  $("#drawer-title").textContent = title;
  $("#drawer-body").innerHTML = bodyHtml;
  $("#drawer-body").scrollTop = 0;
  d.classList.add("open");
  bd.classList.add("open");
  d.setAttribute("aria-hidden", "false");
  lockScroll(true);
  $("#drawer-close")?.focus({ preventScroll: true });
}

export function closeDrawer() {
  const d = $("#drawer"), bd = $("#drawer-backdrop");
  if (!d || !d.classList.contains("open")) return;
  d.classList.remove("open");
  bd.classList.remove("open");
  lockScroll(false);

  // Le focus revient à l'élément appelant avant que le panneau ne soit masqué.
  const target = lastFocus;
  lastFocus = null;
  if (target?.focus && document.contains(target)) target.focus({ preventScroll: true });
  d.setAttribute("aria-hidden", "true");
}

export function drawerOpen() {
  return $("#drawer")?.classList.contains("open") ?? false;
}

// Fermeture par clic sur le fond ou sur le bouton (Échap est géré globalement dans app.js).
document.addEventListener("DOMContentLoaded", () => {
  $("#drawer-close")?.addEventListener("click", closeDrawer);
  $("#drawer-backdrop")?.addEventListener("click", closeDrawer);
});
