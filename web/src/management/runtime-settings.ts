import {navigate, currentPage} from '../navigation.ts';
import {$, field, type Management} from './shared.ts';
import {initNotifications} from './notifications.ts';

type Settings = {
  version: number;
  values: Record<string, unknown>;
  sources: Record<string, string>;
  secretSet: boolean;
  notify: {set: boolean; host: string; format: string};
  external: Record<string, unknown>;
};
type Profile = {scale: number; fps: number; bitrate: number};

export const oidcPanel = `
<section id="oidc-panel" class="settings-cards" hidden>
  <p class="muted">SSO-Konten beim Identity Provider verwalten. Änderungen werden erst nach einer erfolgreichen Administrator-Testanmeldung aktiviert.</p>
  <form id="oidc-form" class="settings-form">
    <fieldset aria-labelledby="oidc-local-title">
      <h3 id="oidc-local-title">Lokale Anmeldung</h3>
      <label><input name="localLogin" type="checkbox"> Lokale Anmeldung aktiv</label>
    </fieldset>
    <fieldset aria-labelledby="oidc-provider-title">
      <h3 id="oidc-provider-title">Anbieter</h3>
      <label>OIDC-Issuer<input name="oidcIssuer" type="url" placeholder="https://auth.example.org/"><small>Leer bedeutet OIDC deaktiviert.</small></label>
      <label>Client-ID<input name="oidcClientId" autocomplete="off"></label>
      <label>Neues Client-Secret<input name="oidcSecret" type="password" autocomplete="new-password"><small id="secret-status"></small></label>
      <p id="oidc-callback" class="setting-help"></p>
    </fieldset>
    <fieldset aria-labelledby="oidc-access-title">
      <h3 id="oidc-access-title">Freigaben</h3>
      <label>Gruppen-Claim<input name="oidcGroupClaim"></label>
      <label>Erlaubte Gruppen<input name="allowedGroups"><small>Durch Komma getrennte exakte Werte.</small></label>
      <label>Administratorgruppen<input name="adminGroups"></label>
      <label>Erlaubte Subjects<input name="allowedSubjects"></label>
      <label>Administrator-Subjects<input name="adminSubjects"></label>
    </fieldset>
    <button type="submit" class="button primary">Anmeldung speichern und prüfen</button>
  </form>
  <a id="oidc-test-link" class="button primary" hidden>Administrator-Testanmeldung starten</a>
</section>`;

const sessionDurations = [480, 1440, 10080, 43200, 129600];

/** Whole days or hours where possible, e.g. "30 Tage". */
export function durationText(minutes: number): string {
  for (const [size, one, many] of [[1440, 'Tag', 'Tage'], [60, 'Stunde', 'Stunden']] as const) {
    if (minutes % size === 0) return minutes / size + ' ' + (minutes === size ? one : many);
  }
  return minutes + ' Minuten';
}

/** A short number field with its unit beside the value instead of a full-width input. */
const numberField = (label: string, name: string, min: number, max: number, unit = '', unitName = unit) => `
      <label class="number-field">${label}<span class="input-unit"><input name="${name}" type="number" min="${min}" max="${max}" inputmode="numeric" required${unit ? ` aria-describedby="${name}-unit"` : ''}>${unit ? `<span id="${name}-unit"><span aria-hidden="true">${unit}</span><span class="sr-only">in ${unitName}</span></span>` : ''}</span></label>`;

const profileFields = (title: string, prefix: string) => `
    <fieldset class="number-group" aria-labelledby="${prefix}-title">
      <h3 id="${prefix}-title">Profil ${title}</h3>
      ${numberField('Skalierung', prefix + 'Scale', 20, 100, '%', 'Prozent')}
      ${numberField('Bildrate', prefix + 'FPS', 2, 30, 'FPS', 'Bildern pro Sekunde')}
      ${numberField('Bitrate', prefix + 'Bitrate', 100, 8000, 'kbit/s', 'Kilobit pro Sekunde')}
    </fieldset>`;

export const operationPanel = `
<section id="operation-panel" class="settings-cards" hidden>
  <section class="settings-card" aria-labelledby="operation-status-title">
    <h3 id="operation-status-title">Aktueller Zustand</h3>
    <dl id="operation-metrics" class="metric-list"></dl>
    <p id="operation-metrics-hint" class="setting-help"></p>
  </section>
  <form id="operation-form" class="settings-form">
    <fieldset aria-labelledby="operation-index-title">
      <h3 id="operation-index-title">Indexierung</h3>
      <label><input name="autoScan" type="checkbox"> Heute automatisch indexieren</label>
      ${numberField('Indexintervall', 'autoScanMinutes', 1, 10080, 'Min.', 'Minuten')}
    </fieldset>
    <fieldset aria-labelledby="operation-encoding-title">
      <h3 id="operation-encoding-title">Umwandlung und Zwischenspeicher</h3>
      <div class="number-group">
        ${numberField('Cachebudget', 'cacheMB', 32, 65536, 'MiB', 'Mebibyte')}
        ${numberField('Temporärer Videospeicher', 'hlsTempMB', 16, 4096, 'MiB', 'Mebibyte')}
        ${numberField('Gleichzeitige Umwandlungen', 'maxTranscoders', 0, 64)}
      </div>
      <label>Video-Encoder<select name="encoder"><option value="software">Software (libx264)</option><option value="vaapi">VAAPI (Intel/AMD)</option><option value="qsv">Intel Quick Sync</option></select><small>Hardware-Encoder benötigen ein durchgereichtes Gerät unter /dev/dri. Schlägt der Start fehl, übernimmt für zehn Minuten der Software-Encoder.</small></label>
    </fieldset>
    ${profileFields('Ausgewogen', 'balanced')}
    ${profileFields('Schnell', 'fast')}
    <fieldset aria-labelledby="operation-session-title">
      <h3 id="operation-session-title">Anmeldung</h3>
      <label>Angemeldet bleiben<select name="sessionMinutes" data-number>${sessionDurations.map(minutes => `<option value="${minutes}">${durationText(minutes)}</option>`).join('')}</select><small>So lange bleibt eine Anmeldung ohne Nutzung gültig. Jede Nutzung verlängert sie, nach 90 Tagen ist immer eine neue Anmeldung nötig.</small></label>
    </fieldset>
    <button type="submit" class="button primary">Betrieb speichern</button>
  </form>
</section>`;

const labels: Record<string, string> = {
  localLogin: 'Lokale Anmeldung',
  oidcIssuer: 'OIDC-Issuer',
  oidcClientId: 'Client-ID',
  oidcSecret: 'Client-Secret',
  oidcGroupClaim: 'Gruppen-Claim',
  allowedGroups: 'Erlaubte Gruppen',
  adminGroups: 'Administratorgruppen',
  allowedSubjects: 'Erlaubte Subjects',
  adminSubjects: 'Administrator-Subjects',
  autoScan: 'Automatische Indexierung',
  autoScanMinutes: 'Indexintervall',
  cacheMB: 'Cachebudget',
  maxTranscoders: 'Gleichzeitige Umwandlungen',
  hlsTempMB: 'Temporärer Videospeicher',
  balanced: 'Profil Ausgewogen',
  fast: 'Profil Schnell',
  sessionMinutes: 'Angemeldet bleiben',
  encoder: 'Video-Encoder',
  diskWarnPercent: 'Warnung bei wenig Speicherplatz',
};

const externalLabels: Record<string, string> = {
  baseURL: 'Öffentliche URL',
  recordingsDir: 'Aufnahmeverzeichnis im Container',
  dataDir: 'Persistentes Datenverzeichnis',
  address: 'Interne Serveradresse',
  trustedProxies: 'Vertrauenswürdige Proxys',
};

const listKeys = ['allowedGroups', 'adminGroups', 'allowedSubjects', 'adminSubjects'];
const profiles = ['balanced', 'fast'];
const profileKeys = [['Scale', 'scale'], ['FPS', 'fps'], ['Bitrate', 'bitrate']] as const;
const settingsForms = ['oidc-form', 'operation-form', 'storage-warning-form', 'notifications-form'];
// Read for old configurations only; nothing uses the value any more.
const retired = ['scanInterval'];

const isOIDCSetting = (key: string) => key === 'localLogin' || key.startsWith('oidc') || listKeys.includes(key);
const listText = (value: unknown) => (Array.isArray(value) ? value.join(', ') : String(value ?? ''));

export function initRuntimeSettings(m: Management) {
  const {c, guards, run, actionButton} = m;
  const admin = $('management-dialog');
  let settings: Settings;
  const notifications = initNotifications(m, change => save(change));

  function fillForms() {
    for (const id of settingsForms) {
      const form = $<HTMLFormElement>(id);
      for (const [key, value] of Object.entries(settings.values)) {
        const element = form.elements.namedItem(key);
        if (element instanceof HTMLSelectElement) {
          // A duration from the environment need not be one of the offered ones.
          if (key === 'sessionMinutes' && ![...element.options].some(option => option.value === String(value))) {
            element.add(new Option(durationText(Number(value)), String(value)));
          }
          element.value = String(value ?? '');
        }
        else if (element instanceof HTMLInputElement) {
          if (element.type === 'checkbox') element.checked = !!value;
          else element.value = listText(value);
        }
      }
    }
    const operation = $<HTMLFormElement>('operation-form');
    for (const profile of profiles) {
      const values = settings.values[profile] as Profile;
      for (const [suffix, key] of profileKeys) field(operation, profile + suffix).value = String(values[key]);
    }
    field($<HTMLFormElement>('oidc-form'), 'oidcSecret').value = '';
    $('secret-status').textContent = settings.secretSet
      ? 'Secret vorhanden (' + settings.sources.oidcSecret + '); leer lassen, um es beizubehalten.'
      : 'Noch kein Secret vorhanden.';
    notifications.show(settings.notify, !!settings.values.autoScan);
  }

  function renderExternal() {
    $('external-settings').replaceChildren(...Object.entries(settings.external).flatMap(([key, value]) => {
      const name = document.createElement('dt');
      const text = document.createElement('dd');
      name.textContent = externalLabels[key] || key;
      text.textContent = listText(value) || 'nicht gesetzt';
      return [name, text];
    }));
    $('oidc-callback').textContent = 'Callback-URL: ' + settings.external.baseURL + '/auth/oidc/callback';
  }

  // Each value shows where it comes from; one saved here can fall back to its environment value.
  function renderSources() {
    $('settings-sources').replaceChildren();
    for (const [key, source] of Object.entries(settings.sources)) {
      if (retired.includes(key)) continue;
      const row = document.createElement('div');
      row.className = 'source-row';
      row.dataset.settingsSection = isOIDCSetting(key) ? 'oidc' : 'operation';
      const text = document.createElement('span');
      text.textContent = (labels[key] || key) + ' · ' + source;
      const reset = actionButton('Auf Umgebung zurücksetzen', async () => {
        const form = currentPage() === 'admin/oidc' ? 'oidc-form' : 'operation-form';
        if (!guards[form].leave()) return;
        await run('settings-error', () => save({values: {}, reset: [key]}));
      });
      row.append(text);
      // A value that already comes from the environment has nothing to reset.
      if (source === 'Weboberfläche') row.append(reset);
      $('settings-sources').append(row);
    }
    const section = currentPage().split('/')[1];
    for (const row of admin.querySelectorAll<HTMLElement>('[data-settings-section]')) {
      row.hidden = row.dataset.settingsSection !== section;
    }
  }

  async function loadSettings() {
    settings = await c.api<Settings>('/api/admin/settings');
    fillForms();
    renderExternal();
    renderSources();
    for (const id of settingsForms) guards[id].clean();
  }

  async function save(change: {values: Record<string, unknown>; reset?: string[]}) {
    const result = await c.api<{testRequired?: boolean; testURL?: string}>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({version: settings.version, ...change}),
    });
    const link = $<HTMLAnchorElement>('oidc-test-link');
    if (result.testRequired) {
      link.href = result.testURL!;
      link.hidden = false;
      field($<HTMLFormElement>('oidc-form'), 'oidcSecret').value = '';
      guards['oidc-form'].clean();
      if (currentPage() !== 'admin/oidc') navigate('admin/oidc');
      c.notify('Bisherige Anmeldung bleibt aktiv. Jetzt die OIDC-Testanmeldung abschließen.');
    } else {
      link.hidden = true;
      await loadSettings();
      if ('diskWarnPercent' in change.values || change.reset?.includes('diskWarnPercent')) void c.storageLimitChanged();
      c.notify('Einstellungen gespeichert.');
    }
  }

  function formValues(form: HTMLFormElement) {
    const values: Record<string, unknown> = {};
    for (const entry of Array.from(form.elements)) {
      if (entry instanceof HTMLSelectElement) {
        values[entry.name] = 'number' in entry.dataset ? Number(entry.value) : entry.value;
        continue;
      }
      if (!(entry instanceof HTMLInputElement)) continue;
      const key = entry.name;
      if ((key === 'oidcSecret' || key === 'notifyURL') && !entry.value) continue;
      if (entry.type === 'checkbox') values[key] = entry.checked;
      else if (entry.type === 'number') values[key] = Number(entry.value);
      else if (listKeys.includes(key)) values[key] = entry.value.split(',').map(value => value.trim()).filter(Boolean);
      else values[key] = entry.value.trim();
    }
    if (form.id === 'operation-form') {
      for (const profile of profiles) {
        const value: Record<string, unknown> = {};
        for (const [suffix, key] of profileKeys) {
          value[key] = values[profile + suffix];
          delete values[profile + suffix];
        }
        values[profile] = value;
      }
    }
    return values;
  }

  for (const id of settingsForms) {
    $<HTMLFormElement>(id).onsubmit = event => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      void run('settings-error', async () => save({values: formValues(form)}));
    };
  }

  return {loadSettings};
}
