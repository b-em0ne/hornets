// DOM overlay screens: menu, pause, end. Never touches the simulation.
export function createUI({ onStart, onRematch, onResume, onMenu }) {
  const screens = {
    menu: document.getElementById('screen-menu'),
    pause: document.getElementById('screen-pause'),
    end: document.getElementById('screen-end'),
  };
  const startBtn = document.getElementById('btn-start');
  const botBtn = document.getElementById('btn-bot');
  const resumeBtn = document.getElementById('btn-resume');
  const rematchBtn = document.getElementById('btn-rematch');
  const pauseMenuBtn = document.getElementById('btn-pause-menu');
  const endMenuBtn = document.getElementById('btn-end-menu');
  const endTitle = document.getElementById('end-title');
  const endScore = document.getElementById('end-score');
  const endNote = document.getElementById('end-note');
  const difficultyButtons = [...document.querySelectorAll('.chip[data-difficulty]')];
  let difficulty = 'medium';

  function selectDifficulty(value) {
    difficulty = value;
    for (const button of difficultyButtons) {
      const active = button.dataset.difficulty === value;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }

  for (const button of difficultyButtons) {
    button.addEventListener('click', () => selectDifficulty(button.dataset.difficulty));
  }

  startBtn.addEventListener('click', () => onStart('local'));
  botBtn.addEventListener('click', () => onStart('bot', difficulty));
  rematchBtn.addEventListener('click', onRematch);
  resumeBtn.addEventListener('click', onResume);
  pauseMenuBtn.addEventListener('click', onMenu);
  endMenuBtn.addEventListener('click', onMenu);

  function setScreen(name, state) {
    for (const [key, element] of Object.entries(screens)) {
      element.hidden = key !== name;
    }
    // While playing there is no overlay: drop focus so Enter/Space reach the
    // players instead of re-activating a button that is now hidden.
    if (
      name === null &&
      document.activeElement instanceof Element &&
      document.activeElement.closest('.screen')
    ) {
      document.activeElement.blur();
    }
    if (name === 'end' && state) {
      const humanWon = state.mode === 'bot' && state.winner === 0;
      endTitle.textContent =
        state.winner === null
          ? 'Draw'
          : state.mode === 'bot'
            ? humanWon
              ? 'You win'
              : 'Bot wins'
            : `Player ${state.winner + 1} wins`;

      const label = state.goldenGoal ? 'Golden goal' : 'Full time';
      const level =
        state.mode === 'bot' && state.botDifficulty
          ? `${state.botDifficulty[0].toUpperCase()}${state.botDifficulty.slice(1)} bot`
          : null;
      endNote.textContent = level ? `${label} \u00b7 ${level}` : label;
      endNote.classList.toggle('is-golden', state.goldenGoal);
      endScore.textContent = `${state.score[0]} \u2013 ${state.score[1]}`;
      rematchBtn.focus({ preventScroll: true });
    }
    if (name === 'menu') {
      startBtn.focus({ preventScroll: true });
    }
    if (name === 'pause') {
      resumeBtn.focus({ preventScroll: true });
    }
  }

  return { setScreen, selectDifficulty, getDifficulty: () => difficulty };
}
