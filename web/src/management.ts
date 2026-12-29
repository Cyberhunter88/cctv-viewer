// Entry point of the administration and account pages. The build loads it as its own
// chunk after sign-in; the pages themselves live in ./management/.
import {goBack, registerPage} from './navigation.ts';
import {$, createManagement, type ManagementContext} from './management/shared.ts';
import {usersPanel, initUsers} from './management/users.ts';
import {oidcPanel, operationPanel, initRuntimeSettings} from './management/runtime-settings.ts';
import {notificationsPanel} from './management/notifications.ts';
import {backupPanel, initBackup} from './management/backup.ts';
import {initMetrics} from './management/metrics.ts';
import {accountPage, initAccount} from './management/account.ts';
import {sessionsPage, initSessions} from './management/sessions.ts';
import {auditPage, initAudit} from './management/audit.ts';

const adminPage = `
<section id="management-dialog" class="content-page settings-page" role="main" hidden>
  <div class="dialog-heading">
    <h2 id="management-title">Verwaltung</h2>
    <button type="button" id="management-close" class="button secondary" aria-label="Zurück"></button>
  </div>
  ${usersPanel}
  ${oidcPanel}
  ${operationPanel}
  ${notificationsPanel}
  ${backupPanel}
  <p id="settings-error" class="error" role="alert"></p>
  <details id="settings-origin">
    <summary>Herkunft und Umgebungswerte</summary>
    <div id="settings-sources"></div>
    <div data-settings-section="operation">
      <h3>Außerhalb der Weboberfläche festgelegt</h3>
      <dl id="external-settings" class="metric-list"></dl>
    </div>
  </details>
</section>`;

const tabs = {
  users: {title: 'Benutzer', forms: ['user-form', 'camera-group-form']},
  oidc: {title: 'Anmeldung / OIDC', forms: ['oidc-form']},
  operation: {title: 'Betrieb', forms: ['operation-form']},
  notifications: {title: 'Warnungen', forms: ['storage-warning-form', 'notifications-form']},
  backup: {title: 'Sicherung', forms: []},
} as const;
type Tab = keyof typeof tabs;

export function initManagement(c: ManagementContext) {
  const root = document.createElement('div');
  root.innerHTML = adminPage + accountPage + auditPage + sessionsPage;
  document.querySelector('.workspace')!.append(...Array.from(root.children));

  const m = createManagement(c, ['user-form', 'camera-group-form', 'oidc-form', 'operation-form', 'storage-warning-form', 'notifications-form', 'password-form']);
  const users = initUsers(m);
  const runtime = initRuntimeSettings(m);
  const metrics = initMetrics(c);
  initBackup(m);
  initAccount(m);
  initSessions(m);
  initAudit(m);

  // Users, sign-in and operation share one page element and switch panels.
  function showTab(tab: Tab) {
    $('management-title').textContent = tabs[tab].title;
    for (const name of Object.keys(tabs)) $(name + '-panel').hidden = name !== tab;
    if (tab === 'operation') void metrics.loadMetrics();
    $('settings-origin').hidden = tab !== 'oidc' && tab !== 'operation';
    $('settings-error').textContent = '';
  }

  for (const tab of Object.keys(tabs) as Tab[]) {
    registerPage('admin/' + tab, {
      element: $('management-dialog'),
      title: tabs[tab].title,
      admin: true,
      leave: () => !m.isBusy() && tabs[tab].forms.every((form: string) => m.guards[form].leave()),
      enter: async () => {
        showTab(tab);
        await m.run('settings-error', async () => {
          await runtime.loadSettings();
          if (tab === 'users') await users.enter();
        });
      },
    });
  }
  $('management-close').onclick = goBack;

  m.cleanAll();
  if (location.search === '?settings=confirmed') {
    c.notify('OIDC-Test erfolgreich. Einstellungen aktiviert.');
    history.replaceState(null, '', '/#admin/oidc');
  }
}
