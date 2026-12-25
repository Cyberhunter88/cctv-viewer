import {navigate, goBack, registerPage} from '../navigation.ts';
import {qrCode} from '../qr-code.ts';
import {$, field, roleLabel, type Management} from './shared.ts';

export const accountPage = `
<section id="password-dialog" class="content-page settings-page" role="main" hidden aria-labelledby="password-title">
  <div class="dialog-heading">
    <h2 id="password-title">Mein Konto</h2>
    <button type="button" id="password-close" class="button secondary" aria-label="Zurück"></button>
  </div>
  <p id="account-info" class="muted"></p>
  <form id="password-form" class="settings-form settings-card">
    <h3>Passwort ändern</h3>
    <label>Bisheriges Passwort<input name="current" type="password" autocomplete="current-password" required maxlength="1024"></label>
    <label>Neues Passwort<input name="password" type="password" autocomplete="new-password" required minlength="14" maxlength="1024"></label>
    <button type="submit" class="button primary">Passwort ändern und abmelden</button>
  </form>
  <p id="password-error" class="error" role="alert"></p>
  <section id="totp-section" class="settings-card" hidden aria-labelledby="totp-title">
    <h3 id="totp-title">Zweiter Faktor</h3>
    <p id="totp-status" class="setting-help" role="status"></p>
    <button id="totp-start" type="button" class="button secondary" hidden>Zweiten Faktor einrichten</button>
    <form id="totp-enable-form" class="settings-form" hidden>
      <p class="setting-help">QR-Code mit der Authenticator-App scannen und den angezeigten Code bestätigen. Der QR-Code wird nur in diesem Browser erzeugt.</p>
      <div id="totp-qr" class="totp-qr"></div>
      <details>
        <summary>Schlüssel von Hand eintragen</summary>
        <p class="setting-help">Zeitbasiert, 6 Stellen, 30 Sekunden.</p>
        <label>Schlüssel<input id="totp-secret" readonly autocomplete="off" spellcheck="false"></label>
        <label>Einrichtungsadresse<input id="totp-uri" readonly autocomplete="off" spellcheck="false"></label>
      </details>
      <label>Bestätigungscode<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" pattern="[0-9 ]{6,7}" required></label>
      <label>Passwort zur Bestätigung<input name="password" type="password" autocomplete="current-password" required maxlength="1024"></label>
      <div class="dialog-actions"><button type="submit" class="button primary">Zweiten Faktor aktivieren</button></div>
    </form>
    <form id="totp-disable-form" class="settings-form" hidden>
      <label>Passwort zur Bestätigung<input name="password" type="password" autocomplete="current-password" required maxlength="1024"></label>
      <div class="dialog-actions"><button type="submit" class="button secondary">Zweiten Faktor entfernen</button></div>
    </form>
    <p id="totp-error" class="error" role="alert"></p>
  </section>
</section>`;

type Setup = {secret: string; uri: string};

export function initAccount(m: Management) {
  const {c, guards, run, report} = m;
  const passwordForm = $<HTMLFormElement>('password-form');
  const enableForm = $<HTMLFormElement>('totp-enable-form');
  const disableForm = $<HTMLFormElement>('totp-disable-form');

  // The second factor of the own local account. A started setup stays inactive until a code confirms it.
  function showTOTP(enabled: boolean, setup?: Setup) {
    $('totp-status').textContent = enabled
      ? 'Aktiv: Bei der Anmeldung wird zusätzlich ein Code aus der Authenticator-App abgefragt.'
      : setup
        ? 'Einrichtung begonnen, noch nicht aktiv.'
        : 'Nicht eingerichtet.';
    $('totp-start').hidden = enabled || !!setup;
    enableForm.hidden = !setup;
    disableForm.hidden = !enabled;
    enableForm.reset();
    disableForm.reset();
    $<HTMLInputElement>('totp-secret').value = setup?.secret.replace(/(.{4})/g, '$1 ').trim() || '';
    $<HTMLInputElement>('totp-uri').value = setup?.uri || '';
    $('totp-qr').replaceChildren(...(setup ? [qrCode(setup.uri, 'QR-Code für die Authenticator-App')] : []));
  }

  async function loadTOTP() {
    $('totp-error').textContent = '';
    try {
      showTOTP((await c.api<{enabled: boolean}>('/api/totp')).enabled);
    } catch (error) {
      report('totp-error', error);
    }
  }

  registerPage('settings/account', {
    element: $('password-dialog'),
    title: 'Mein Konto',
    leave: () => !m.isBusy() && guards['password-form'].leave(),
    enter: () => {
      const session = c.getSession();
      const local = session.kind === 'local';
      passwordForm.hidden = !local;
      $('account-info').textContent =
        session.name +
        ' · ' +
        roleLabel(session.role) +
        (local ? ' · Lokales Konto' : ' · SSO: Passwort und Konto beim Identity Provider verwalten.');
      passwordForm.reset();
      $('password-error').textContent = '';
      guards['password-form'].clean();
      $('totp-section').hidden = !local;
      if (local) void loadTOTP();
    },
  });

  $('password-button').onclick = () => navigate('settings/account');
  $('password-close').onclick = goBack;

  $('totp-start').onclick = () => {
    void run('totp-error', async () => {
      showTOTP(false, await c.api<Setup>('/api/totp/setup', {method: 'POST'}));
      field(enableForm, 'code').focus();
    });
  };
  enableForm.onsubmit = event => {
    event.preventDefault();
    void run('totp-error', async () => {
      await c.api('/api/totp/enable', {method: 'POST', body: JSON.stringify({code: field(enableForm, 'code').value, password: field(enableForm, 'password').value})});
      showTOTP(true);
      c.notify('Zweiter Faktor aktiviert.');
    });
  };
  disableForm.onsubmit = event => {
    event.preventDefault();
    void run('totp-error', async () => {
      await c.api('/api/totp/disable', {
        method: 'POST',
        body: JSON.stringify({password: field(disableForm, 'password').value}),
      });
      showTOTP(false);
      c.notify('Zweiter Faktor entfernt.');
    });
  };
  passwordForm.onsubmit = event => {
    event.preventDefault();
    void run('password-error', async () => {
      await c.api('/api/password', {method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(passwordForm)))});
      passwordForm.reset();
      guards['password-form'].clean();
      location.reload();
    });
  };
}
