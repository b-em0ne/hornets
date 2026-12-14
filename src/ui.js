// DOM overlay screens: menu, pause, end. Never touches the simulation.
export function createUI({ onStart, onRematch, onResume }) {
  const screens = {
    menu: document.getElementById('screen-menu'),
    pause: document.getElementById('screen-pause'),
    end: document.getElementById('screen-end'),
  };
  const startBtn = document.getElementById('btn-start');
  const resumeBtn = document.getElementById('btn-resume');
  const rematchBtn = document.getElementById('btn-rematch');
  const endTitle = document.getElementById('end-title');
  const endScore = document.getElementById('end-score');
  const endNote = document.getElementById('end-note');

  startBtn.addEventListener('click', onStart);
  rematchBtn.addEventListener('click', onRematch);
  resumeBtn.addEventListener('click', onResume);

  function setScreen(name, state) {
    for (const [key, element] of Object.entries(screens)) {
      element.hidden = key !== name;
    }
    if (name === 'end' && state) {
      endTitle.textContent =
        state.winner === null ? 'Draw' : `Player ${state.winner + 1} wins`;
      endScore.textContent = `${state.score[0]} \u2013 ${state.score[1]}`;
      endNote.textContent = state.goldenGoal ? 'Golden goal' : 'Full time';
      endNote.classList.toggle('is-golden', state.goldenGoal);
      rematchBtn.focus({ preventScroll: true });
    }
    if (name === 'menu') {
      startBtn.focus({ preventScroll: true });
    }
  }

  return { setScreen };
}
