import {navigate} from '../navigation.ts';
import {$, entryText, field, type Management} from './shared.ts';

export const notificationsPanel = `
<section id="notifications-panel" class="settings-cards" hidden>
  <p class="muted">Warnungen stehen über den Aufnahmen. Mit einem Empfänger meldet der Server sie und ihr Ende auch, wenn niemand den Viewer geöffnet hat.</p>
  <form id="storage-warning-form" class="settings-form">
    <fieldset aria-labelledby="storage-warning-title">
      <h3 id="storage-warning-title">Speicherplatz</h3>
      <label class="number-field">Warnen, wenn weniger frei ist als<span class="input-unit"><input name="diskWarnPercent" type="number" min="0" max="50" step="1" inputmode="numeric" required aria-describedby="diskWarnPercent-unit diskWarnPercent-help"><span id="diskWarnPercent-unit"><span aria-hidden="true">%</span><span class="sr-only">in Prozent</span></span></span></label>
      <p id="diskWarnPercent-help" class="setting-help">0 schaltet die Warnung aus. Löscht das Kamerasystem alte Aufnahmen selbst, ist der Speicher dauerhaft fast voll: Dann eine Grenze unterhalb des üblichen freien Platzes wählen.</p>
    </fieldset>
    <button type="submit" class="button primary">Speicherwarnung speichern</button>
  </form>
  <form id="notifications-form" class="settings-form">
    <fieldset aria-labelledby="notify-receiver-title">
      <h3 id="notify-receiver-title">Empfänger</h3>
      <label>Adresse<input name="notifyURL" type="url" maxlength="500" autocomplete="off" spellcheck="false" placeholder="https://ntfy.example.org/kameras"><small id="notify-status"></small></label>
      <label>Format<select name="notifyFormat"><option value="json">JSON (Home Assistant)</option><option value="text">Nur Text (ntfy)</option></select></label>
      <div id="notify-actions" class="card-actions" hidden>
        <button id="notify-test" type="button" class="button secondary">Testnachricht senden</button>
        <button id="notify-remove" type="button" class="button secondary">Adresse entfernen</button>
      </div>
    </fieldset>
    <button type="submit" class="button primary">Warnungen speichern</button>
  </form>
  <section class="settings-card" aria-labelledby="notify-cameras-title">
    <h3 id="notify-cameras-title">Überwachte Kameras</h3>
    <p id="notify-cameras-hint" class="setting-help"></p>
    <div id="notify-cameras"></div>
    <button id="notify-cameras-open" type="button" class="button secondary">Kameras bearbeiten</button>
  </section>
</section>`;

type Receiver = {set: boolean; host: string; format: string};
type Save = (change: {values: Record<string, unknown>; reset?: string[]}) => Promise<void>;

export function initNotifications(m: Management, save: Save) {
  const {c, run} = m;
  const form = $<HTMLFormElement>('notifications-form');
  const saved = (action: () => Promise<void>) => {
    if (form.dataset.dirty === 'true') c.notify('Bitte zuerst speichern oder die Änderungen verwerfen.');
    else void run('settings-error', action);
  };

  $('notify-test').onclick = () => saved(async () => {
    await c.api('/api/admin/notifications/test', {method: 'POST'});
    c.notify('Testnachricht zugestellt.');
  });
  // Both values go: versions before 0.25.0 do not start while one of them is stored.
  $('notify-remove').onclick = () => saved(() => save({values: {}, reset: ['notifyURL', 'notifyFormat']}));
  $('notify-cameras-open').onclick = () => navigate('admin/cameras');

  // The address may contain a token, so the server only returns the host.
  function show(receiver: Receiver, autoScan: boolean) {
    field(form, 'notifyURL').value = '';
    // A format without an address would be stored for nothing.
    field(form, 'notifyURL').required = !receiver.set;
    field(form, 'notifyFormat').value = receiver.format;
    $('notify-status').textContent = receiver.set
      ? 'Aktiv, gesendet wird an ' + receiver.host + '. Leer lassen, um die Adresse beizubehalten.'
      : 'Noch keine Adresse gespeichert, es wird nichts gesendet.';
    $('notify-actions').hidden = !receiver.set;
    $('notify-cameras-hint').textContent = autoScan
      ? 'Die Zeit bis zur Warnung steht bei jeder Kamera unter „Aufnahmen“.'
      : 'Die automatische Indexierung unter „Betrieb“ ist aus. Gemeldet werden deshalb nur nicht erreichbare Aufnahmeordner, keine fehlenden Aufnahmen.';
    $('notify-cameras').replaceChildren(...c.getCameras().map(camera => {
      const row = document.createElement('div');
      row.className = 'session-entry';
      const state = camera.alert === 'offline'
        ? {text: 'Ordner nicht erreichbar', error: true}
        : camera.alert === 'stale' ? {text: 'keine neue Aufnahme', error: true} : undefined;
      row.append(entryText(camera.name, [camera.alertHours ? `Warnung nach ${camera.alertHours} Std. ohne neue Aufnahme` : 'Warnung ausgeschaltet'], state));
      return row;
    }));
  }

  return {show};
}
