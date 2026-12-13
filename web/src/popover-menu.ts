// Disclosure menus close on Escape, on an outside click and after an action was chosen.
export function popoverMenu(menu: HTMLDetailsElement) {
  const summary = menu.querySelector('summary')!;
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && menu.open) { e.preventDefault(); menu.open = false; summary.focus(); } });
  document.addEventListener('click', e => { if (e.target instanceof Node && !menu.contains(e.target)) menu.open = false; });
  menu.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('summary') === null && e.target.closest('button')) menu.open = false; });
}

/** The same behaviour for menus of a list that is rendered again and again; one set of listeners serves all. */
export function popoverMenus(list: HTMLElement) {
  const open = () => [...list.querySelectorAll<HTMLDetailsElement>('details.popover-menu[open]')];
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    for (const menu of open()) { e.preventDefault(); menu.open = false; menu.querySelector('summary')!.focus(); }
  });
  document.addEventListener('click', e => {
    for (const menu of open()) if (!(e.target instanceof Element) || !menu.contains(e.target) || e.target.closest('button')) menu.open = false;
  });
}
