import {formGuard} from '../navigation.ts';

// Shared plumbing for the administration and account pages, which load as one chunk after sign-in.

export type ManagementContext = {
  api: <T>(url: string, options?: RequestInit) => Promise<T>;
  getSession: () => {name: string; role: string; kind: string};
  getCameras: () => {id: string; name: string; alertHours?: number; alert?: string}[];
  /** Loads cameras and the shown day again after the camera definitions changed. */
  camerasChanged: () => Promise<void>;
  /** Checks the disks again after the limit of their warning changed. */
  storageLimitChanged: () => Promise<void>;
  getCursor: () => number;
  notify: (message: string) => void;
};

export type Guard = ReturnType<typeof formGuard>;

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export const field = (form: HTMLFormElement, name: string) =>
  form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;

export const roleLabel = (role: string) => (role === 'admin' ? 'Administrator' : 'Betrachter');

export function formatDateTime(epoch: number): string {
  return new Date(epoch * 1000).toLocaleString('de-DE');
}

/** Text of a list row: what it is about, a quiet second line and optionally a state worth noticing. */
export function entryText(title: string, details: string[], state?: {text: string; error?: boolean}): HTMLElement {
  const box = document.createElement('div');
  box.className = 'entry-text';
  const name = document.createElement('strong');
  name.textContent = title;
  const detail = document.createElement('span');
  detail.textContent = details.filter(Boolean).join(' · ');
  box.append(name);
  if (state) {
    const badge = document.createElement('span');
    badge.className = 'entry-state' + (state.error ? ' is-error' : '');
    badge.textContent = state.text;
    box.append(badge);
  }
  box.append(detail);
  return box;
}

// The error element of an action decides which page is marked busy while it runs.
const busySurface: Record<string, string> = {
  'sessions-error': 'sessions-page',
  'audit-error': 'audit-page',
  'password-error': 'password-dialog',
  'totp-error': 'password-dialog',
};

export type Management = {
  c: ManagementContext;
  guards: Record<string, Guard>;
  isBusy: () => boolean;
  run: (errorId: string, action: () => Promise<void>) => Promise<void>;
  report: (errorId: string, error: unknown) => void;
  actionButton: (text: string, action: () => void | Promise<void>) => HTMLButtonElement;
  cleanAll: () => void;
};

export function createManagement(c: ManagementContext, formIds: string[]): Management {
  const guards = Object.fromEntries(formIds.map(id => [id, formGuard($<HTMLFormElement>(id))]));
  let busy = false;
  const report = (errorId: string, error: unknown) => {
    $(errorId).textContent = (error as Error).message;
  };

  // Only one action runs at a time; its page is disabled until it settles.
  async function run(errorId: string, action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    $(errorId).textContent = '';
    const surface = $(busySurface[errorId] ?? 'management-dialog');
    const controls = [...surface.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('input,select,button')];
    const states = controls.map(control => control.disabled);
    surface.setAttribute('aria-busy', 'true');
    try {
      const pending = action();
      controls.forEach(control => (control.disabled = true));
      await pending;
    } catch (error) {
      report(errorId, error);
    } finally {
      controls.forEach((control, index) => (control.disabled = states[index]));
      busy = false;
      surface.setAttribute('aria-busy', 'false');
    }
  }

  function actionButton(text: string, action: () => void | Promise<void>) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button secondary';
    button.textContent = text;
    button.onclick = () => void Promise.resolve(action()).catch(error => c.notify((error as Error).message));
    return button;
  }

  // Every form offers to discard its own changes next to the submit button, both in one row.
  // CSS shows the button only while there is something to discard.
  for (const [id, guard] of Object.entries(guards)) {
    const discard = document.createElement('button');
    discard.type = 'button';
    discard.className = 'button secondary settings-discard';
    discard.textContent = 'Änderungen verwerfen';
    discard.onclick = () => {
      if (!busy && guard.leave()) c.notify('Änderungen verworfen.');
    };
    const submit = $<HTMLFormElement>(id).querySelector<HTMLButtonElement>('button[type=submit]')!;
    if (!submit.parentElement!.classList.contains('dialog-actions')) {
      const row = document.createElement('div');
      row.className = 'dialog-actions';
      submit.replaceWith(row);
      row.append(submit);
    }
    submit.before(discard);
  }

  return {
    c,
    guards,
    isBusy: () => busy,
    run,
    report,
    actionButton,
    cleanAll: () => Object.values(guards).forEach(guard => guard.clean()),
  };
}
