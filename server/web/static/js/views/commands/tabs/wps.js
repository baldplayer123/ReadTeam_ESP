// Onglet WPS : espace dédié aux relevés WPS. Contrat d'onglet identique aux autres modules.
import { emptyState } from "../../../ui/dom.js";

export const meta = {
  id: "wps",
  label: "WPS",
  order: 50,
  hint: "Relevés WPS passifs et équipements compatibles",
};

export function mount(root, _ctx) {
  root.innerHTML = `
    <div class="section-head">
      <span class="section-title">WPS</span>
      <span class="muted small">Relevés passifs des paramètres WPS</span>
    </div>
    <div class="card">
      <div class="card-body">
        ${emptyState("Aucune donnée pour l'instant", "Les relevés WPS s'afficheront ici.")}
      </div>
    </div>`;
}
