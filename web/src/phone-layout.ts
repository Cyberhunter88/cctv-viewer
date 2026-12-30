// Behaviour that only matters on phones; the layout itself lives in the stylesheets.

const phone = matchMedia('(max-width:700px)');

/**
 * On phones the playback bar has no room for the speed beside the ten-second buttons, so the
 * same select moves in front of the timeline tools and returns to its place on wider screens.
 */
export function placeSpeed(speed: HTMLElement, tools: HTMLElement) {
  const home = document.createComment('speed');
  speed.before(home);
  const place = () => { if (phone.matches) tools.prepend(speed); else home.after(speed); };
  phone.addEventListener('change', place);
  place();
}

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

/**
 * Large pictures can push the timeline below the playback bar, always on a phone held sideways.
 * One button in the bar then switches between the two and names where it leads.
 */
export function timelineJump(button: HTMLButtonElement, section: HTMLElement, tracks: HTMLElement, bar: HTMLElement) {
  // The hours and the first camera have to be in sight.
  const hidden = (scrolled: number) => tracks.getBoundingClientRect().top + scrolled + 60 > bar.getBoundingClientRect().top;
  const below = () => hidden(0);
  const label = () => {
    if (!section.offsetParent) return;
    button.classList.toggle('needed', hidden(scrollY));
    const text = below() ? 'Zur Zeitleiste' : 'Zu den Kamerabildern';
    if (button.getAttribute('aria-label') !== text) { button.setAttribute('aria-label', text); button.title = text; }
    button.classList.toggle('at-timeline', !below());
  };
  button.addEventListener('click', () => {
    if (below()) section.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
    else scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
  });
  addEventListener('scroll', label, { passive: true });
  // The button changes the bar, so it waits for the frame: a resized window first fits its
  // pictures, and rows that come and go without one must not cause a resize loop.
  let frame = 0;
  const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(label); };
  addEventListener('resize', schedule);
  new ResizeObserver(schedule).observe(section.parentElement!);
  label();
}
