// Touch buttons -> one player input. Pointer capture gives us multi-touch for
// free: each finger stays bound to the button it pressed, so move + jump work
// together and sliding off a button releases it.
const ACTIONS = ['left', 'right', 'jump', 'kick', 'superKick'];

export function createTouchInput(root = null) {
  const state = { left: false, right: false, jump: false, kick: false, superKick: false };
  const pointers = new Map();
  const buttons = new Map();

  const prevent = (event) => event.preventDefault();

  function refresh() {
    const held = new Set(pointers.values());
    for (const action of ACTIONS) {
      state[action] = held.has(action);
      for (const button of buttons.get(action) || []) {
        button.classList.toggle('is-pressed', state[action]);
      }
    }
  }

  function clear() {
    pointers.clear();
    refresh();
  }

  function onDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const button = event.currentTarget;
    event.preventDefault();
    if (pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, button.dataset.action);
    try {
      button.setPointerCapture(event.pointerId);
    } catch {
      // Older browsers: no capture, pointerup on the button still works.
    }
    refresh();
  }

  function onUp(event) {
    if (!pointers.delete(event.pointerId)) return;
    refresh();
  }

  if (root) {
    for (const button of root.querySelectorAll('[data-action]')) {
      const action = button.dataset.action;
      if (!ACTIONS.includes(action)) continue;
      if (!buttons.has(action)) buttons.set(action, []);
      buttons.get(action).push(button);
      button.addEventListener('pointerdown', onDown);
      button.addEventListener('pointerup', onUp);
      button.addEventListener('pointercancel', onUp);
      button.addEventListener('lostpointercapture', onUp);
      button.addEventListener('contextmenu', prevent);
    }
  }

  const onBlur = () => clear();
  const onVisibility = () => {
    if (document.hidden) clear();
  };

  window.addEventListener('blur', onBlur);
  window.addEventListener('pagehide', onBlur);
  // Fallback for browsers without pointer capture: the finger may lift (or be
  // cancelled) outside the button that received pointerdown.
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  document.addEventListener('visibilitychange', onVisibility);

  return {
    read: () => ({ ...state }),
    clear,
    dispose() {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('pagehide', onBlur);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
