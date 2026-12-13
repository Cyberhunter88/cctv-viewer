import {createLatestRequest} from './latest-request';

interface FolderBrowserOptions {
  root: HTMLElement;
  api: <T>(url: string, options?: RequestInit) => Promise<T>;
  /** Offers "Diesen Ordner verwenden" for the open folder. */
  choose?: (path: string) => void;
  /** Adds a control in front of a folder, such as the checkbox for several cameras. */
  control?: (path: string) => {before?: HTMLElement; note?: string};
}

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
};
const button = (className: string, text: string, run: () => void) => {
  const node = element('button', className, text);
  node.type = 'button';
  node.onclick = run;
  return node;
};
export const folderName = (path: string) => path.split('/').pop() || path;

/** Shows the folders below the recordings directory: a clickable path on top, one row per folder. */
export function createFolderBrowser({root, api, choose, control}: FolderBrowserOptions) {
  const latest = createLatestRequest();
  let current = '';
  root.classList.add('folder-list');

  async function open(path = '', focus = false) {
    const request = latest.begin();
    root.setAttribute('aria-busy', 'true');
    // Until the next folder is shown, the button would still choose the previous one.
    const chooseButton = root.querySelector<HTMLButtonElement>('.folder-choose button');
    if (chooseButton) chooseButton.disabled = true;
    try {
      const data = await api<{path: string; folders: string[]; limited: boolean}>('/api/cameras/folders?path=' + encodeURIComponent(path), {signal: request.signal});
      if (!request.current()) return;
      current = data.path === '.' ? '' : data.path;
      render(data.folders, data.limited);
      if (focus) root.querySelector<HTMLElement>('[aria-current]')?.focus({preventScroll: true});
    } catch (error) {
      if (!request.current()) return;
      const message = element('p', 'error', (error as Error).message);
      message.setAttribute('role', 'alert');
      root.replaceChildren(message, button('text-button', 'Zum Aufnahmeverzeichnis', () => void open('', true)));
    } finally {
      if (request.current()) root.removeAttribute('aria-busy');
    }
  }

  function render(folders: string[], limited: boolean) {
    const trail = element('nav', 'folder-path'), parts = current ? current.split('/') : [];
    trail.setAttribute('aria-label', 'Ordnerpfad');
    ['Aufnahmeverzeichnis', ...parts].forEach((name, index) => {
      if (index) { const divider = element('span', '', '/'); divider.setAttribute('aria-hidden', 'true'); trail.append(divider); }
      const step = button('text-button', name, () => void open(parts.slice(0, index).join('/'), true));
      if (index === parts.length) step.setAttribute('aria-current', 'true');
      trail.append(step);
    });
    const list = element('ul', 'folder-rows');
    for (const path of folders) {
      const row = element('li', 'folder-row'), extra = control?.(path);
      const enter = button('folder-open', folderName(path), () => void open(path, true));
      if (extra?.before) row.append(extra.before);
      row.append(enter);
      if (extra?.note) row.append(element('small', '', extra.note));
      list.append(row);
    }
    root.replaceChildren(trail, folders.length ? list : element('p', 'setting-help', 'Keine weiteren Unterordner.'));
    if (limited) root.append(element('small', '', 'Suche begrenzt; bitte einen Unterordner öffnen.'));
    if (choose && current) {
      const bar = element('div', 'folder-choose');
      bar.append(button('button primary', 'Diesen Ordner verwenden', () => choose(current)));
      root.append(bar);
    }
  }
  return {open, reload: () => open(current), cancel: () => latest.cancel()};
}
