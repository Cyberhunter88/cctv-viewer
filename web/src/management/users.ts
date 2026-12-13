import {confirmAction} from '../confirm-dialog.ts';
import {$, field, roleLabel, type Management} from './shared.ts';

type User = {username: string; role: string; disabled: boolean; totp?: boolean; restricted?: boolean; cameras?: string[]};
type CameraGroup = {group: string; cameras: string[]};

export const usersPanel = `
<section id="users-panel">
  <h3>Lokale Benutzer</h3>
  <div class="user-toolbar">
    <label>Benutzer suchen<input id="user-search" type="search" placeholder="Name, Rolle oder Status"></label>
    <button type="button" id="new-user" class="button primary">Neuer Benutzer</button>
  </div>
  <p id="user-count" role="status"></p>
  <div id="user-list"></div>
  <h3 id="user-editor-title">Neuer Benutzer</h3>
  <form id="user-form" class="settings-form">
    <input name="create" type="hidden" value="true">
    <label>Benutzername<input name="username" required maxlength="100" autocomplete="off"></label>
    <label>Rolle<select name="role"><option value="viewer">Betrachter</option><option value="admin">Administrator</option></select></label>
    <label><input name="disabled" type="checkbox"> Konto gesperrt</label>
    <label>Neues Passwort<input name="password" type="password" minlength="14" maxlength="1024" autocomplete="new-password" required><small>Bei bestehenden Konten leer lassen, um das Passwort beizubehalten.</small></label>
    <div class="camera-rights">
      <label><input name="restricted" type="checkbox"> Nur ausgewählte Kameras anzeigen</label>
      <fieldset class="camera-picks">
        <legend>Sichtbare Kameras</legend>
        <div class="camera-pick-list"></div>
      </fieldset>
      <small>Gilt sofort, auch für angemeldete Geräte. Neue Kameras sind erst nach der Auswahl sichtbar.</small>
    </div>
    <div class="dialog-actions">
      <button type="submit" class="button primary">Benutzer speichern</button>
    </div>
  </form>
  <h3>Kamerarechte für SSO-Gruppen</h3>
  <p class="setting-help">Betrachter sehen die Kameras aller ihrer hier eingetragenen Gruppen. Ohne eingetragene Gruppe sehen sie alle Kameras. Eine neue Gruppenzugehörigkeit gilt ab der nächsten Anmeldung.</p>
  <div id="camera-group-list"></div>
  <form id="camera-group-form" class="settings-form" aria-label="SSO-Gruppe einschränken">
    <input name="original" type="hidden">
    <label>Gruppe<input name="group" required maxlength="200" autocomplete="off"><small>Genau wie beim Identity Provider geschrieben.</small></label>
    <fieldset class="camera-picks">
      <legend>Sichtbare Kameras</legend>
      <div class="camera-pick-list"></div>
    </fieldset>
    <div class="dialog-actions">
      <button type="submit" class="button primary">Gruppe speichern</button>
    </div>
  </form>
</section>`;

export function initUsers(m: Management) {
  const {c, guards, run, actionButton} = m;
  const form = $<HTMLFormElement>('user-form');
  const guard = guards['user-form'];
  const groupForm = $<HTMLFormElement>('camera-group-form');
  const groupGuard = guards['camera-group-form'];
  let users: User[] = [];
  let groups: CameraGroup[] = [];

  // Both forms list the same cameras; the selection is set when a form is filled.
  function fillCameras(target: HTMLFormElement, selected: string[] = []) {
    const cameras = c.getCameras();
    target.querySelector('.camera-pick-list')!.replaceChildren(
      ...cameras.map(camera => {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.name = 'camera';
        input.value = camera.id;
        input.checked = selected.includes(camera.id);
        const name = document.createElement('span');
        name.textContent = camera.name;
        label.append(input, name);
        return label;
      }),
    );
    if (!cameras.length) target.querySelector('.camera-pick-list')!.textContent = 'Noch keine Kameras eingerichtet.';
  }
  const pickedCameras = (target: HTMLFormElement) =>
    [...target.querySelectorAll<HTMLInputElement>('input[name=camera]:checked')].map(input => input.value);
  const cameraNames = (ids: string[]) =>
    c.getCameras().filter(camera => ids.includes(camera.id)).map(camera => camera.name).join(', ') || 'keine Kamera';

  const isOwnLocalAccount = (username: string) =>
    username === c.getSession().name && c.getSession().kind === 'local';

  function newUser() {
    form.reset();
    field(form, 'create').value = 'true';
    (field(form, 'username') as HTMLInputElement).readOnly = false;
    (field(form, 'password') as HTMLInputElement).required = true;
    $('user-editor-title').textContent = 'Neuer Benutzer';
    fillCameras(form);
    guard.clean();
  }

  function editUser(user: User) {
    if (m.isBusy() || !guard.leave()) return;
    form.reset();
    field(form, 'username').value = user.username;
    (field(form, 'username') as HTMLInputElement).readOnly = true;
    field(form, 'role').value = user.role;
    (field(form, 'disabled') as HTMLInputElement).checked = user.disabled;
    field(form, 'create').value = 'false';
    (field(form, 'password') as HTMLInputElement).required = false;
    $('user-editor-title').textContent = 'Benutzer bearbeiten: ' + user.username;
    (field(form, 'restricted') as HTMLInputElement).checked = !!user.restricted;
    fillCameras(form, user.cameras);
    guard.clean();
    field(form, 'role').focus();
  }

  async function loadUsers() {
    users = await c.api<User[]>('/api/admin/users');
    renderUsers();
  }

  const describe = (user: User) =>
    user.username + ' · ' + roleLabel(user.role) + (user.disabled ? ' · gesperrt' : ' · aktiv');

  function renderUsers() {
    const query = $<HTMLInputElement>('user-search').value.toLocaleLowerCase('de');
    const shown = users.filter(user => {
      const text = user.username + ' ' + roleLabel(user.role) + ' ' + (user.disabled ? 'gesperrt' : 'aktiv');
      return text.toLocaleLowerCase('de').includes(query);
    });
    $('user-list').replaceChildren();
    $('user-count').textContent = shown.length + ' von ' + users.length + ' Konten';
    for (const user of shown) {
      const row = document.createElement('div');
      row.className = 'camera-entry';
      const rights = user.role !== 'admin' && user.restricted ? ' · sieht: ' + cameraNames(user.cameras ?? []) : '';
      const label = describe(user) + (user.totp ? ' · zweiter Faktor' : '') + rights;
      row.append(
        actionButton(label, () => editUser(user)),
        actionButton('Löschen', () => deleteUser(user)),
      );
      if (user.totp) row.append(actionButton('Zweiten Faktor zurücksetzen', () => resetSecondFactor(user)));
      $('user-list').append(row);
    }
  }

  const userURL = (user: User) => '/api/admin/users/' + encodeURIComponent(user.username);

  function deleteUser(user: User) {
    return run('settings-error', async () => {
      if (!guard.leave()) return;
      const accepted = await confirmAction({
        title: 'Benutzer löschen',
        message: 'Benutzer „' + user.username + '“ wird gelöscht. Das lässt sich nicht rückgängig machen.',
        confirm: 'Benutzer löschen',
        danger: true,
      });
      if (!accepted) return;
      await c.api(userURL(user), {method: 'DELETE'});
      if (isOwnLocalAccount(user.username)) {
        guard.clean();
        location.reload();
        return;
      }
      newUser();
      await loadUsers();
      c.notify('Benutzer gelöscht.');
    });
  }

  function resetSecondFactor(user: User) {
    return run('settings-error', async () => {
      const accepted = await confirmAction({
        title: 'Zweiten Faktor zurücksetzen',
        message: 'Der zweite Faktor von „' + user.username + '“ wird entfernt. Die Anmeldung ist danach wieder nur mit Passwort möglich.',
        confirm: 'Zurücksetzen',
        danger: true,
      });
      if (!accepted) return;
      await c.api(userURL(user) + '/totp', {method: 'DELETE'});
      await loadUsers();
      c.notify('Zweiter Faktor zurückgesetzt.');
    });
  }

  $('user-search').oninput = renderUsers;
  $('new-user').onclick = () => {
    if (!guard.leave()) return;
    newUser();
    field(form, 'username').focus();
  };
  form.onsubmit = event => {
    event.preventDefault();
    void run('settings-error', async () => {
      const username = field(form, 'username').value;
      const create = field(form, 'create').value === 'true';
      const role = field(form, 'role').value;
      // The rights of an administrator have no effect and stay as they are.
      const rights = role === 'admin' ? {} : {
        restricted: (field(form, 'restricted') as HTMLInputElement).checked,
        cameras: pickedCameras(form),
      };
      await c.api('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          username,
          role,
          ...rights,
          disabled: (field(form, 'disabled') as HTMLInputElement).checked,
          password: field(form, 'password').value,
          create,
        }),
      });
      if (isOwnLocalAccount(username) && !create) {
        guard.clean();
        location.reload();
        return;
      }
      newUser();
      await loadUsers();
      c.notify('Benutzer gespeichert.');
    });
  };

  function newGroup() {
    groupForm.reset();
    field(groupForm, 'original').value = '';
    fillCameras(groupForm);
    groupGuard.clean();
  }
  function editGroup(rule: CameraGroup) {
    if (m.isBusy() || !groupGuard.leave()) return;
    groupForm.reset();
    field(groupForm, 'original').value = rule.group;
    field(groupForm, 'group').value = rule.group;
    fillCameras(groupForm, rule.cameras);
    groupGuard.clean();
    field(groupForm, 'group').focus();
  }
  async function loadGroups() {
    groups = (await c.api<{groups: CameraGroup[]}>('/api/admin/camera-groups')).groups;
    $('camera-group-list').replaceChildren(
      ...groups.map(rule => {
        const row = document.createElement('div');
        row.className = 'camera-entry';
        const remove = actionButton('Löschen', () => deleteGroup(rule));
        remove.setAttribute('aria-label', 'Einschränkung löschen · ' + rule.group);
        row.append(actionButton(rule.group + ' · sieht: ' + cameraNames(rule.cameras), () => editGroup(rule)), remove);
        return row;
      }),
    );
  }
  const saveGroups = (rules: CameraGroup[]) =>
    c.api('/api/admin/camera-groups', {method: 'PUT', body: JSON.stringify({groups: rules})});

  function deleteGroup(rule: CameraGroup) {
    return run('settings-error', async () => {
      if (!groupGuard.leave()) return;
      const accepted = await confirmAction({
        title: 'Einschränkung löschen',
        message: 'Mitglieder von „' + rule.group + '“ sehen danach alle Kameras, sofern keine andere Gruppe sie einschränkt.',
        confirm: 'Einschränkung löschen',
        danger: true,
      });
      if (!accepted) return;
      await saveGroups(groups.filter(other => other.group !== rule.group));
      newGroup();
      await loadGroups();
      c.notify('Einschränkung gelöscht.');
    });
  }
  groupForm.onsubmit = event => {
    event.preventDefault();
    void run('settings-error', async () => {
      const original = field(groupForm, 'original').value;
      const rule = {group: field(groupForm, 'group').value.trim(), cameras: pickedCameras(groupForm)};
      // Renaming replaces the edited rule; another rule with that name is rejected by the server.
      await saveGroups([...groups.filter(other => other.group !== original), rule]);
      newGroup();
      await loadGroups();
      c.notify('Gruppe gespeichert.');
    });
  };

  return {
    async enter() {
      newUser();
      newGroup();
      await loadUsers();
      await loadGroups();
    },
  };
}
