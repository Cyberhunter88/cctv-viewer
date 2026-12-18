import { element } from './dom';
import type { Tile } from './playback-tile';

export interface TileAction { label: string; run: () => void }

/** Name suffix of the two pictures of a dual camera. */
export function viewSuffix(view?: string) { return view === 'wide' ? ' · Weitwinkel' : view === 'zoom' ? ' · Zoom' : ''; }

/** An optional action is offered below a non-error message, such as the jump of an empty tile. */
export function showTileMessage(tile: Tile, message: string, error: boolean, busy: boolean, action?: TileAction): void {
  const state = message + (action ? '\0' + action.label : '');
  if (tile.messageState === state && tile.messageError === error) {
    return;
  }
  tile.messageState = state;
  tile.messageError = error;
  tile.message.replaceChildren();
  if (message) {
    const symbol = element('span', error ? 'symbol' : busy ? 'symbol spinner' : 'symbol', error ? '⚠' : busy ? '' : '▧');
    symbol.setAttribute('aria-hidden', 'true');
    tile.message.append(symbol, element('span', 'tile-message-text', message));
  }
  tile.message.hidden = !message;
  // Only errors are announced: loading states of every tile would flood screen readers.
  if (error) tile.message.setAttribute('role', 'alert');
  else tile.message.removeAttribute('role');
  tile.message.classList.toggle('error', error);
  if (error) {
    const retry = element('button', 'tile-retry', 'Erneut versuchen');
    retry.type = 'button';
    retry.onclick = () => tile.retry();
    tile.message.append(retry);
  } else if (action) {
    const jump = element('button', 'tile-jump', action.label);
    jump.type = 'button';
    jump.onclick = action.run;
    jump.ondblclick = e => e.stopPropagation();
    tile.message.append(jump);
  }
}
