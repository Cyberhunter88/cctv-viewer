import {confirmAction} from './confirm-dialog';
import {registerPage, navigate} from './navigation';
import type {initLiveAdmin} from './live-admin';
import type {Camera} from './types';

interface Context {
  form: HTMLFormElement;
  dialog: HTMLElement;
  live: ReturnType<typeof initLiveAdmin>;
  cameras: () => Camera[];
  saving: () => boolean;
  dirty: () => boolean;
  /** Asks with the native dialog, because the router needs an immediate answer. */
  discard: () => boolean;
  /** Takes the current values as saved, so leaving asks nothing. */
  markSaved: () => void;
  reset: () => void;
  edit: (camera: Camera) => void;
  opened: (camera?: Camera) => void;
  enterList: () => void;
}
type Tab = 'recordings' | 'live';

/**
 * Camera administration: a list, and one page per camera with the tabs "Aufnahmen" and
 * "Livebild". The history entry carries the camera, so reload and back open the right one.
 */
export function initCameraSettings(c: Context) {
  const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const {form, dialog, live} = c, overview = byId('camera-overview-page'), editor = byId('camera-editor-page'), title = byId('camera-title');
  const id = () => (form.elements.namedItem('id') as HTMLInputElement).value;
  editor.append(live.root);
  let editing = false, kept = false;

  const tabs = keyedTabs<Tab>({recordings: byId('camera-tab-recordings'), live: byId('camera-tab-live')}, show);
  live.root.setAttribute('role', 'tabpanel');
  live.root.setAttribute('aria-labelledby', 'camera-tab-live');
  function show(tab: Tab) {
    tabs.select(tab);
    form.hidden = tab !== 'recordings';
    if (tab === 'live') { live.show(); void live.load(id()); } else live.hide();
  }

  const panels = {list: byId('camera-workspace'), maintenance: byId('camera-maintenance-panel')};
  const sections = keyedTabs<'list' | 'maintenance'>({list: byId('camera-section-list'), maintenance: byId('camera-section-maintenance')}, showSection);
  function showSection(section: 'list' | 'maintenance') {
    sections.select(section);
    panels.list.hidden = section !== 'list';
    panels.maintenance.hidden = section !== 'maintenance';
  }

  function layout() {
    overview.hidden = editing;
    editor.hidden = !editing;
    dialog.classList.toggle('camera-editing', editing);
    const camera = editing ? c.cameras().find(camera => camera.id === id()) : undefined;
    title.textContent = !editing ? 'Kameras' : camera?.name || 'Neue Kamera';
    byId('camera-actions').hidden = !camera;
    byId('batch-from-form').hidden = !!camera;
    byId('close-dialog').setAttribute('aria-label', editing ? 'Zurück zu Kameras' : 'Zurück');
  }

  function enterEditor(tab: Tab) {
    const wanted = history.state?.camera as string | undefined;
    const camera = c.cameras().find(camera => camera.id === wanted) ?? (tab === 'live' ? c.cameras()[0] : undefined);
    editing = true;
    // Returning from "several cameras" keeps the values already entered for a new camera.
    if (!kept) {
      if (camera) c.edit(camera); else c.reset();
      c.opened(camera);
    }
    kept = false;
    layout();
    show(tab);
  }

  function leaveEditor(next: string) {
    if (c.saving()) return false;
    if (next === 'admin/cameras/batch') { kept = true; return live.leave(); }
    if (!c.discard() || !live.leave()) return false;
    close();
    return true;
  }
  function close() {
    editing = kept = false;
    c.reset();
    live.hide();
    void live.load('');
    layout();
  }

  /** Back button and Escape: one themed question for both tabs, then the list. */
  async function back() {
    if (c.saving() || live.busy()) return;
    if ((c.dirty() || live.dirty()) && !await confirmAction({title: 'Änderungen verwerfen', message: 'Die ungespeicherten Änderungen an dieser Kamera gehen verloren.', confirm: 'Verwerfen', danger: true})) return;
    const camera = id();
    toList();
    byId('camera-edit-' + camera)?.focus({preventScroll: true});
  }
  function toList() {
    c.markSaved();
    live.clean();
    navigate('admin/cameras');
  }

  registerPage('admin/cameras', {element: dialog, title: 'Kameras', admin: true, enter: () => {
    close();
    showSection('list');
    c.enterList();
  }});
  for (const [path, tab, name] of [['edit', 'recordings', 'Kamera'], ['live', 'live', 'Kamera · Livebild']] as const) {
    registerPage('admin/cameras/' + path, {element: dialog, title: name, admin: true, enter: () => enterEditor(tab), leave: leaveEditor, back: () => void back()});
  }
  byId('camera-cancel').addEventListener('click', () => void back());
  // The browser cannot point at a field inside a hidden tab or a closed section.
  form.addEventListener('invalid', event => {
    show('recordings');
    (event.target as HTMLElement).closest('details')?.setAttribute('open', '');
  }, true);

  return {
    open: (camera: string, tab: Tab = 'recordings') => navigate('admin/cameras/' + (tab === 'live' ? 'live' : 'edit'), {camera}),
    create: () => navigate('admin/cameras/edit', {camera: ''}),
    showLive: () => show('live'),
    toList,
    /** A new camera got its id: title, actions and the history entry follow. */
    saved() {
      history.replaceState({...history.state, camera: id()}, '');
      void live.load(id());
      layout();
    },
    keepsDraft: () => kept,
    dropDraft: close,
  };
}

/** Tabs with arrow keys; only the selected tab is in the tab order. */
function keyedTabs<K extends string>(buttons: Record<K, HTMLElement>, show: (key: K) => void) {
  const keys = Object.keys(buttons) as K[];
  for (const key of keys) {
    buttons[key].onclick = () => show(key);
    buttons[key].addEventListener('keydown', event => {
      const step = {ArrowRight: 1, ArrowLeft: -1}[event.key];
      const next = event.key === 'Home' ? keys[0] : event.key === 'End' ? keys.at(-1)! : step ? keys[(keys.indexOf(key) + step + keys.length) % keys.length] : undefined;
      if (!next) return;
      event.preventDefault();
      show(next);
      buttons[next].focus();
    });
  }
  return {select(selected: K) {
    for (const key of keys) {
      buttons[key].setAttribute('aria-selected', String(key === selected));
      buttons[key].tabIndex = key === selected ? 0 : -1;
    }
  }};
}
