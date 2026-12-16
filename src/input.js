// Keyboard -> input objects. One object per player, always the same shape:
// { left, right, jump, kick, superKick }. Touch can be added here later without touching
// physics or rules.
const BINDINGS = [
  { left: 'KeyA', right: 'KeyD', jump: 'KeyW', kick: 'Space', superKick: 'KeyQ' },
  { left: 'ArrowLeft', right: 'ArrowRight', jump: 'ArrowUp', kick: 'Enter', superKick: 'ShiftRight' },
];

const HANDLED = new Set(BINDINGS.flatMap((b) => Object.values(b)));

export function createKeyboardInput(target = window, doc = document) {
  const down = new Set();
  const tapped = new Set();
  const isTyping = (event) => {
    const el = event.target;
    return Boolean(el && typeof el.closest === 'function' && el.closest('input, textarea, select, [contenteditable="true"]'));
  };

  const onKeyDown = (event) => {
    if (isTyping(event) || !HANDLED.has(event.code)) return;
    event.preventDefault();
    if (!event.repeat) tapped.add(event.code);
    down.add(event.code);
  };

  const onKeyUp = (event) => {
    if (isTyping(event) || !HANDLED.has(event.code)) return;
    event.preventDefault();
    down.delete(event.code);
  };

  const clear = () => {
    down.clear();
    tapped.clear();
  };

  const onVisibility = () => {
    if (doc.hidden) clear();
  };

  target.addEventListener('keydown', onKeyDown);
  target.addEventListener('keyup', onKeyUp);
  target.addEventListener('blur', clear);
  doc.addEventListener('visibilitychange', onVisibility);

  const held = (code) => down.has(code) || tapped.has(code);

  function read() {
    const inputs = BINDINGS.map((map) => ({
      left: held(map.left),
      right: held(map.right),
      jump: held(map.jump),
      kick: held(map.kick),
      superKick: held(map.superKick),
    }));
    tapped.clear();
    return inputs;
  }

  function dispose() {
    target.removeEventListener('keydown', onKeyDown);
    target.removeEventListener('keyup', onKeyUp);
    target.removeEventListener('blur', clear);
    doc.removeEventListener('visibilitychange', onVisibility);
  }

  return { read, clear, dispose };
}
