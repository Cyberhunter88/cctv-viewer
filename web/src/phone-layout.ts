// Behaviour that only matters on phones; the layout itself lives in the stylesheets.

/** Phones held sideways are too low for the full rail, whatever the account has stored. */
export const phoneLandscape = matchMedia('(min-width:701px) and (max-width:1000px) and (max-height:500px)');

/** On phones quality and grid stay folded away behind this button; wider layouts hide the button. */
export function viewOptionsToggle(button: HTMLElement) {
  button.addEventListener('click', () => {
    const open = button.closest('.archive-controls')!.classList.toggle('view-open');
    button.setAttribute('aria-expanded', String(open));
  });
}

const typing = 'input:not([type=checkbox]):not([type=radio]):not([type=date]):not([type=datetime-local]),textarea';

/** Marks the page while the on-screen keyboard shrinks it, so the bottom bar does not sit on top of the keyboard. */
export function watchKeyboard() {
  const touch = matchMedia('(pointer:coarse)'), root = document.documentElement;
  let width = innerWidth, tallest = innerHeight;
  const update = () => {
    if (innerWidth !== width) { width = innerWidth; tallest = 0; }
    tallest = Math.max(tallest, innerHeight);
    root.classList.toggle('keyboard-open', touch.matches && tallest - innerHeight > 150 && !!document.activeElement?.matches(typing));
  };
  addEventListener('resize', update);
  document.addEventListener('focusin', update);
  document.addEventListener('focusout', () => requestAnimationFrame(update));
}

/** Vertical swipes scroll the page (touch-action:pan-y); two fingers belong to the element's own zoom. */
export function keepPinch(element: HTMLElement) {
  element.addEventListener('touchmove', e => { if (e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false });
}
