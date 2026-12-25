import {confirmAction} from '../confirm-dialog.ts';
import {$, type Management} from './shared.ts';

export const backupPanel = `
<section id="backup-panel" class="settings-cards" hidden>
  <section class="settings-card" aria-labelledby="backup-export-title">
    <h3 id="backup-export-title">Sicherung herunterladen</h3>
    <p class="setting-help">Kameras, Einstellungen und Kontonamen als Datei, ohne Passwörter, Zugangsdaten und Aufnahmen.</p>
    <a id="backup-download" class="button secondary" href="/api/admin/backup" download>Sicherung herunterladen</a>
  </section>
  <section class="settings-card" aria-labelledby="backup-import-title">
    <h3 id="backup-import-title">Sicherung einspielen</h3>
    <p class="setting-help">Stellt die Kameras aus der Datei wieder her. Einstellungen und Konten werden nicht übernommen, damit sich niemand aussperrt. Die Aufnahmeordner müssen vorhanden sein.</p>
    <button id="backup-select" type="button" class="button secondary">Sicherungsdatei auswählen</button>
    <input id="backup-file" type="file" accept=".json,application/json" aria-label="Sicherungsdatei" hidden>
  </section>
  <section class="settings-card" aria-labelledby="backup-full-title">
    <h3 id="backup-full-title">Vollständige Sicherung</h3>
    <p class="setting-help">Zugangsdaten der Kameras, das Freigabepasswort und gespeicherte Anmeldeeinstellungen liegen verschlüsselt im Datenordner. Dafür Datenbank und Schlüsseldatei gemeinsam sichern.</p>
  </section>
</section>`;

type Camera = {id: string; name: string};

/** Reads the cameras of a backup file; the server checks them completely before it saves anything. */
export function backupCameras(text: string): Camera[] {
  let data: {format?: unknown; cameras?: unknown} | null;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Die Datei ist keine Sicherung des CCTV Viewers.');
  }
  if (typeof data?.format !== 'number' || !Array.isArray(data.cameras)) throw new Error('Die Datei ist keine Sicherung des CCTV Viewers.');
  if (!data.cameras.length) throw new Error('Die Sicherung enthält keine Kameras.');
  return data.cameras as Camera[];
}

/** What restoring changes, for example "1 Kamera wird überschrieben und 2 Kameras werden neu angelegt." */
export function restoreSummary(cameras: Camera[], existing: Camera[]): string {
  const known = new Set(existing.map(camera => camera.id));
  const replaced = cameras.filter(camera => known.has(camera.id)).length;
  const added = cameras.length - replaced;
  const count = (n: number) => (n === 1 ? '1 Kamera wird' : n + ' Kameras werden');
  const parts = [];
  if (replaced) parts.push(count(replaced) + ' überschrieben');
  if (added) parts.push(count(added) + ' neu angelegt');
  return parts.join(' und ') + '. Andere Kameras und alle Aufnahmen bleiben unverändert.';
}

export function initBackup(m: Management) {
  const {c, run} = m;
  const file = $<HTMLInputElement>('backup-file');
  $('backup-select').onclick = () => file.click();
  file.onchange = () => {
    const chosen = file.files?.[0];
    if (!chosen) return;
    void run('settings-error', async () => {
      try {
        if (chosen.size > 1 << 20) throw new Error('Die Datei ist zu groß für eine Sicherung.');
        const text = await chosen.text();
        const cameras = backupCameras(text);
        if (!await confirmAction({title: 'Sicherung einspielen', message: restoreSummary(cameras, c.getCameras()), confirm: 'Einspielen', danger: true})) return;
        const result = await c.api<{cameras: number}>('/api/admin/backup', {method: 'POST', body: text});
        await c.camerasChanged();
        c.notify(result.cameras === 1 ? '1 Kamera wiederhergestellt.' : result.cameras + ' Kameras wiederhergestellt.');
      } finally {
        // Choosing the same file again must work.
        file.value = '';
      }
    });
  };
}
