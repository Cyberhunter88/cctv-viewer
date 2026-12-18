import {liveKeys} from './live-source';
export const sourceNames={fast:'Weitwinkel · Schnell',high:'Weitwinkel · Hohe Qualität',zoomFast:'Zoom · Schnell',zoomHigh:'Zoom · Hohe Qualität'};
const sourceCard=(key:typeof liveKeys[number])=>`<details class="live-source-card" data-source="${key}"${key==='fast'?' open':''}>
  <summary><span>${sourceNames[key]}</span><span id="live-type-${key}" class="source-state"></span></summary>
  <div role="group" aria-label="${sourceNames[key]}"><label>Streamadresse${key==='fast'?'':' (optional)'}<input
      id="live-${key}" type="url" maxlength="2048" autocomplete="off"
      placeholder="rtsp://kamera.example.org/sub oder https://kamera.example.org/flv?…"></label><p
      id="live-status-${key}" class="source-state" role="status">Nicht verbunden</p>
    <details>
      <summary>Erweitert</summary><label>Verbindung bereithalten<select id="live-preload-${key}" aria-describedby="live-preload-help"><option
          value="off">Bei Bedarf</option>
      <option value="idle">60 Sekunden Nachlauf</option>
      <option value="always">Dauerhaft bereit</option></select></label><label class="checkbox"><input
          id="live-tls-${key}" type="checkbox"> Zertifikatsprüfung für diese HTTPS-Quelle überspringen</label><small>Nur für Kameras mit
          selbstsigniertem Zertifikat aktivieren. Die Identität der Kamera wird dann nicht geprüft.</small></details>
  </div>
</details>`;
/** Live source form of one camera inside the camera settings. */
export const liveFormHTML=()=>`<p id="live-admin-empty" class="setting-help">Zuerst eine Kamera speichern, um Livequellen einzurichten.</p>
<form id="live-camera-form" hidden>
  <fieldset>
    <legend>Kamerazugang</legend><label class="checkbox"><input id="live-enabled" type="checkbox"> Liveansicht aktivieren</label><div
        class="form-row"><label>Benutzername<input id="live-username" maxlength="256" autocomplete="off"></label><label>Neues Kamerapasswort<input
        id="live-password" type="password" maxlength="1024" autocomplete="new-password"><small id="live-password-state"></small></label></div>
    <details>
      <summary>Passwort verwalten</summary><label class="checkbox"><input id="live-clear-password" type="checkbox"> Gespeichertes Kamerapasswort
          entfernen</label></details>
    <p class="setting-help">Die Zugangsdaten gelten für alle Quellen dieser Kamera. RTSP und HTTPS-FLV werden unterstützt. Für FLV H.264
        verwenden.</p>
  </fieldset>
<div class="live-source-list">${liveKeys.map(sourceCard).join('')}</div>
<p id="live-preload-help" class="setting-help">Nachlauf hält eine genutzte Quelle kurz bereit. Dauerhaft bereit verbindet sie auch ohne Zuschauer und
    benötigt laufend Bandbreite. Es werden keine Liveaufnahmen gespeichert.</p><label class="checkbox"><input
    id="live-shared" type="checkbox"> Diese Kamera für Home Assistant freigeben</label>
  <div class="dialog-actions settings-actions"><button id="live-test" class="button secondary" type="button">Verbindung testen</button><button
      id="live-discard" class="button secondary" type="button">Änderungen verwerfen</button><button
      class="button primary" type="submit">Liveeinstellungen speichern</button></div>
  <ul id="live-test-result" class="live-test-result" role="status" hidden></ul>
  <details class="danger-zone">
    <summary>Livekonfiguration entfernen</summary>
    <p>Entfernt die Livequellen und die gespeicherten Kamerazugangsdaten.</p><button
        id="live-remove" class="button secondary" type="button">Livekonfiguration entfernen</button></details>
</form>
<p id="live-admin-error" class="error" role="alert"></p><button id="live-load-retry" class="button secondary" type="button" hidden>Erneut
    laden</button>`;
/** Page that shares live streams with Home Assistant. */
export const liveShareHTML=`<div class="dialog-heading">
  <div>
    <h2>Streamfreigabe</h2>
    <p class="muted">Kamerabilder im Heimnetz für Home Assistant bereitstellen.</p>
  </div><button id="live-share-back" class="button secondary" type="button" aria-label="Zurück"></button></div>
<form id="live-share-form" class="settings-form">
  <fieldset>
    <legend>Home Assistant</legend>
    <p>In der Integration „Generic Camera“ RTSP über TCP auswählen.</p><label class="checkbox"><input
        id="live-share-enabled" type="checkbox"> RTSP-Freigabe im Heimnetz aktivieren</label><details>
      <summary>Zugangsdaten erneuern</summary><label class="checkbox"><input id="live-share-reset" type="checkbox"> Neue Zugangsdaten erzeugen und
          bestehende ersetzen</label></details><label>Server-URL für Home Assistant<input
          id="live-share-server-url" type="url" maxlength="255" autocomplete="url" placeholder="rtsp://192.168.1.10:8554"></label><p
          class="setting-help">Erzeugt kopierbare Streamadressen. Der Heimnetz-Port wird separat über die Installation freigegeben; diese Eingabe
          ändert ihn nicht.</p>
    <p id="live-share-status" class="muted" role="status"></p>
    <div id="live-share-secret" hidden><strong>Neues Passwort – jetzt sicher übernehmen:</strong><code id="live-share-password"></code></div>
  </fieldset>
  <fieldset>
    <legend>Streamadressen</legend><label>Kamera<select id="live-admin-camera"></select></label><p
        class="setting-help">Benutzername und Passwort separat in Home Assistant eintragen.</p>
    <div id="live-share-urls"></div>
  </fieldset>
  <div class="dialog-actions settings-actions"><button id="live-share-discard" type="button" class="button secondary">Änderungen
      verwerfen</button><button class="button primary" type="submit">Freigabe speichern</button></div>
  <p id="live-share-error" class="error" role="alert"></p>
</form>`;
