/** Markup of the live page; its ids are unique within the document. */
export const livePageHTML=`<div class="page-heading">
  <div>
    <h1>Liveansicht</h1>
  </div>
  <div class="index-state"><span class="live-dot" aria-hidden="true"></span><span id="live-service-status" role="status"></span></div>
</div>
<section class="archive-controls" aria-label="Livekameras auswählen">
  <div class="view-toolbar">
    <div id="live-view-options" class="view-options"><label class="compact-label"><span class="compact-caption">Raster</span><select
        id="live-layout" aria-label="Kameraraster"><option value="auto">Automatisch</option>
      <option value="1x1">1 × 1</option>
      <option value="2x2">2 × 2</option>
      <option value="3x3">3 × 3</option>
      <option value="4x4">4 × 4</option></select></label></div>
  </div>
  <section class="camera-selection" aria-label="Livekameraauswahl">
    <div class="selection-heading"><button id="live-view-options-toggle" class="icon-button view-options-toggle" type="button" aria-label="Ansicht"
        title="Ansicht" aria-expanded="false" aria-controls="live-view-options"><svg
        viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path
        d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h8M16 18h4"/><circle cx="16" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle
        cx="14" cy="18" r="2"/></svg></button><details id="live-selection-menu" class="popover-menu">
        <summary class="icon-button" aria-label="Kameraaktionen" title="Kameraaktionen"><svg
            viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle
            cx="19" cy="12" r="1.8"/></svg></summary>
        <div class="popover-panel"><button id="live-select-all" class="text-button" type="button">Alle auswählen</button><button
            id="live-select-none" class="text-button" type="button">Auswahl aufheben</button></div>
      </details>
    </div>
    <p id="live-reorder-hint" class="setting-help" hidden>Mit ‹ und › verschieben. Alternativ eine Kamera ziehen oder Alt + Pfeil links/rechts
        drücken.</p>
    <div id="live-camera-filters" class="camera-filters"></div>
    <div id="live-page-controls" class="camera-page-controls"><span id="live-range" role="status"></span><button
        id="live-prev" class="icon-button" type="button" aria-label="Vorherige Kameraseite"><svg
        viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"
        aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg></button><button id="live-next" class="icon-button" type="button"
        aria-label="Nächste Kameraseite"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"
        stroke-linejoin="round" aria-hidden="true"><path d="m10 6 6 6-6 6"/></svg></button></div>
  </section>
</section>
<div id="live-empty" class="empty-filter-hint live-empty">
  <p id="live-empty-text"></p><button id="live-empty-setup" class="button primary" type="button" hidden>Livequellen einrichten</button></div>
<div id="live-grid" class="video-grid live-grid"></div>
<p class="live-setup-row"><button id="live-setup" class="text-button" type="button">Livequellen einrichten</button></p>`;
