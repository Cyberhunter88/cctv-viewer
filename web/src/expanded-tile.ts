// Fallback "expanded" camera tile when native fullscreen is unavailable.
// The overlay behaves like a modal view: the rest of the page is inert,
// focus stays inside the tile, and closing returns focus to the trigger.
let expanded: HTMLElement | undefined, opener: HTMLElement | undefined;
let inertNodes: HTMLElement[] = [];
const keepActive = (node: Element) => node.id === 'shortcut-help' || node.id === 'toast' || node.id === 'toast-region' || node.id === 'toast-alert';

export function expandedTile(): HTMLElement | undefined {
  return expanded?.isConnected ? expanded : undefined;
}

export function expandTile(tile: HTMLElement, trigger?: HTMLElement) {
  collapseTile(false);
  expanded = tile;
  opener = trigger;
  tile.classList.add('expanded');
  for (let node: HTMLElement = tile; node.parentElement && node !== document.body; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling === node || !(sibling instanceof HTMLElement) || sibling.inert || keepActive(sibling)) continue;
      sibling.inert = true;
      inertNodes.push(sibling);
    }
  }
  if (!trigger || !tile.contains(trigger)) {
    tile.tabIndex = -1;
    tile.focus({ preventScroll: true });
  }
  document.dispatchEvent(new CustomEvent('tileexpandchange', { detail: tile }));
}

/**
 * Shared by recordings and live tiles: closes an open fullscreen or overlay, otherwise
 * opens native fullscreen and falls back to the overlay when the browser refuses it.
 * Focus moves into a fullscreen tile so Space does not re-press the trigger button.
 */
export async function toggleEnlarged(tile: HTMLElement, trigger?: HTMLElement) {
  if (document.fullscreenElement) { await document.exitFullscreen(); return; }
  if (expandedTile() === tile) { collapseTile(); return; }
  if (document.fullscreenEnabled && tile.requestFullscreen) {
    try {
      await tile.requestFullscreen();
      tile.tabIndex = -1;
      tile.focus({ preventScroll: true });
      turnToPicture(tile);
      return;
    } catch { /* falls back to the overlay below */ }
  }
  expandTile(tile, trigger);
}

/** Phones turn sideways for a wide picture; leaving fullscreen releases the lock. Other devices refuse. */
function turnToPicture(tile: HTMLElement) {
  const video = tile.querySelector('video');
  const orientation = screen.orientation as ScreenOrientation & { lock?: (type: string) => Promise<void> } | undefined;
  if (video && video.videoWidth > video.videoHeight) void orientation?.lock?.('landscape').catch(() => {});
}

/** Returns true if an expanded tile was closed. */
export function collapseTile(restoreFocus = true): boolean {
  const tile = expanded;
  for (const node of inertNodes) node.inert = false;
  inertNodes = [];
  expanded = undefined;
  const stale = [...document.querySelectorAll<HTMLElement>('.camera-tile.expanded')];
  if (tile) stale.push(tile);
  if (!stale.length) return false;
  for (const node of stale) node.classList.remove('expanded');
  const target = opener;
  opener = undefined;
  if (restoreFocus && target?.isConnected) target.focus({ preventScroll: true });
  document.dispatchEvent(new CustomEvent('tileexpandchange', { detail: null }));
  return true;
}

/**
 * Live tiles fade their bars like recording tiles: after 2.5 s without movement while
 * enlarged and playing. Recording tiles do the same in Tile.wake().
 */
export function attachIdleFade(tile: HTMLElement, playing: () => boolean) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const enlarged = () => document.fullscreenElement === tile || tile.classList.contains('expanded');
  // Document listeners end with the tile, since live grids replace their tiles.
  const listeners = new AbortController();
  const wake = () => {
    if (!tile.isConnected) { listeners.abort(); clearTimeout(timer); return; }
    tile.classList.remove('idle');
    clearTimeout(timer);
    if (enlarged() && playing()) timer = setTimeout(() => { if (enlarged() && playing()) tile.classList.add('idle'); }, 2500);
  };
  for (const type of ['pointermove', 'pointerdown', 'keydown'] as const) tile.addEventListener(type, wake);
  document.addEventListener('fullscreenchange', wake, { signal: listeners.signal });
  document.addEventListener('tileexpandchange', wake, { signal: listeners.signal });
}
