// DOM overlay screens: device, menu, pause, end. Never touches the simulation.
export function createUI({
  onStart,
  onRematch,
  onResume,
  onMenu,
  onChooseDevice,
  onPickDifficulty,
  onPickHead,
  onBack,
  onConfirmHeads,
  onOnlineCreate,
  onOnlineJoin,
  onJoinSubmit,
  onJoinBack,
  onOnlineCancel,
  onPickMap,
  onMapBack,
  onConfirmMap,
  heads = [],
  maps = [],
}) {
  const screens = {
    device: document.getElementById('screen-device'),
    menu: document.getElementById('screen-menu'),
    heads: document.getElementById('screen-heads'),
    map: document.getElementById('screen-map'),
    join: document.getElementById('screen-join'),
    online: document.getElementById('screen-online'),
    pause: document.getElementById('screen-pause'),
    end: document.getElementById('screen-end'),
  };
  const startBtn = document.getElementById('btn-start');
  const botBtn = document.getElementById('btn-bot');
  const createBtn = document.getElementById('btn-create');
  const joinBtn = document.getElementById('btn-join');
  const joinInput = document.getElementById('join-code');
  const joinError = document.getElementById('join-error');
  const joinSubmitBtn = document.getElementById('btn-join-submit');
  const joinBackBtn = document.getElementById('btn-join-back');
  const onlineTitle = document.getElementById('online-title');
  const onlineCode = document.getElementById('online-code');
  const onlineStatus = document.getElementById('online-status');
  const onlineError = document.getElementById('online-error');
  const onlineCancelBtn = document.getElementById('btn-online-cancel');
  const onlineHud = document.getElementById('online-hud');
  const pauseNote = document.getElementById('pause-note');
  const pauseTitle = document.getElementById('pause-title');
  const resumeBtnEl = document.getElementById('btn-resume');
  const endRematchNote = document.getElementById('end-rematch-note');
  const resumeBtn = document.getElementById('btn-resume');
  const rematchBtn = document.getElementById('btn-rematch');
  const pauseMenuBtn = document.getElementById('btn-pause-menu');
  const endMenuBtn = document.getElementById('btn-end-menu');
  const ingameMenuBtn = document.getElementById('btn-ingame-menu');
  const endTitle = document.getElementById('end-title');
  const endScore = document.getElementById('end-score');
  const endNote = document.getElementById('end-note');
  const difficultyButtons = [...document.querySelectorAll('.chip[data-difficulty]')];
  // Only real buttons: main.js mirrors the active layout onto <body
  // data-device>, which would otherwise also match and turn every click into
  // a layout switch that overwrote the chosen chip.
  const deviceButtons = [...document.querySelectorAll('button[data-device]')];
  const headsEyebrow = document.getElementById('heads-eyebrow');
  const headsTitle = document.getElementById('heads-title');
  const headsHint = document.getElementById('heads-hint');
  const headsP1Label = document.getElementById('heads-p1-label');
  const headsP2Row = document.getElementById('heads-p2-row');
  const headsBackBtn = document.getElementById('btn-heads-back');
  const headsStartBtn = document.getElementById('btn-heads-start');
  const pickers = [document.getElementById('heads-p1'), document.getElementById('heads-p2')];
  const headCards = [[], []];
  const mapEyebrow = document.getElementById('map-eyebrow');
  const mapEyebrowEl = mapEyebrow;
  const mapHint = document.getElementById('map-hint');
  const mapGrid = document.getElementById('map-grid');
  const mapBackBtn = document.getElementById('btn-map-back');
  const mapStartBtn = document.getElementById('btn-map-start');
  const mapCards = [];
  let difficulty = 'medium';
  let headState = { mode: 'bot', picks: [0, 0], ready: [false, false] };

  maps.forEach((map, index) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'map-card';
    card.dataset.map = map.id;
    card.setAttribute('aria-pressed', 'false');
    const img = document.createElement('img');
    img.className = 'map-thumb';
    img.src = map.src;
    img.alt = '';
    const name = document.createElement('span');
    name.className = 'map-name';
    name.textContent = map.name;
    card.append(img, name);
    card.addEventListener('click', () => onPickMap(index));
    mapGrid.append(card);
    mapCards.push(card);
  });

  function setMaps({ mode, pick }) {
    const online = mode === 'online-create';
    mapEyebrowEl.textContent = online ? 'Online 1v1' : 'Vs Bot';
    mapHint.textContent = online
      ? 'Choose the stadium the room will play on.'
      : 'Choose the stadium for this match.';
    mapStartBtn.textContent = online ? 'Create Room' : 'Kick off';
    mapCards.forEach((card, index) => {
      const active = index === pick;
      card.classList.toggle('is-active', active);
      card.setAttribute('aria-pressed', String(active));
    });
  }

  function buildPicker(playerIndex) {
    heads.forEach((head, index) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'head-card';
      card.dataset.head = head.id;
      card.dataset.player = String(playerIndex);
      card.setAttribute('aria-pressed', 'false');

      const preview = document.createElement('span');
      preview.className = 'head-preview';
      preview.dataset.facing = playerIndex === 0 ? 'right' : 'left';

      const placeholder = document.createElement('span');
      placeholder.className = 'head-placeholder';
      placeholder.setAttribute('aria-hidden', 'true');

      const shoe = document.createElement('img');
      shoe.className = 'head-preview-shoe';
      shoe.src = './assets/shoe.png';
      shoe.alt = '';

      const face = document.createElement('img');
      face.className = 'head-preview-face';
      face.src = head.imageUrl;
      face.alt = '';
      face.style.transform = `translate(${head.offset.x * 0.8}px, ${head.offset.y * 0.8}px) scale(${head.scale})`;
      face.addEventListener('load', () => preview.classList.add('has-image'));
      face.addEventListener('error', () => {
        face.remove();
        preview.classList.remove('has-image');
      });
      if (face.complete && face.naturalWidth > 0) preview.classList.add('has-image');

      preview.append(placeholder, shoe, face);
      const name = document.createElement('span');
      name.className = 'head-card-name';
      name.textContent = head.name;

      card.append(preview, name);
      card.addEventListener('click', () => onPickHead(playerIndex, index));
      pickers[playerIndex].append(card);
      headCards[playerIndex].push(card);
    });
  }
  buildPicker(0);
  buildPicker(1);

  function setHeads(next) {
    headState = {
      mode: next.mode,
      picks: [...next.picks],
      ready: [...next.ready],
    };
    const local = headState.mode === 'local';
    const online = headState.mode === 'online-create' || headState.mode === 'online-join';
    headsEyebrow.textContent = local ? '2 Players' : online ? 'Online 1v1' : 'Vs Bot';
    headsTitle.textContent = local ? 'Choose your heads' : 'Choose your head';
    headsHint.textContent = local
      ? 'Player 1: A/D move, Space pick. Player 2: arrows move, Enter pick.'
      : online
        ? 'Pick your head, then continue. A/D and Space also work.'
        : 'Tap or click a head, then Kick off. A/D and Space also work.';
    headsP1Label.textContent = local ? 'Player 1 \u00b7 A/D \u00b7 Space' : 'Your head';
    headsP2Row.hidden = !local;
    headsStartBtn.textContent =
      headState.mode === 'online-create'
        ? 'Create Room'
        : headState.mode === 'online-join'
          ? 'Continue'
          : 'Kick off';
    for (let player = 0; player < 2; player += 1) {
      headCards[player].forEach((card, index) => {
        const active = index === headState.picks[player];
        card.classList.toggle('is-active', active);
        card.classList.toggle('is-ready', active && headState.ready[player]);
        card.setAttribute('aria-pressed', String(active));
      });
    }
    headsStartBtn.disabled = local && !(headState.ready[0] && headState.ready[1]);
  }

  function selectDifficulty(value) {
    difficulty = value;
    for (const button of difficultyButtons) {
      const active = button.dataset.difficulty === value;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    if (onPickDifficulty) onPickDifficulty(value);
  }

  function setDevice(value) {
    const current = value === 'mobile' ? 'mobile' : 'desktop';
    for (const button of deviceButtons) {
      const active = button.dataset.device === current;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
      if (button.classList.contains('btn')) {
        button.classList.toggle('btn-primary', active);
      }
    }
  }

  for (const button of difficultyButtons) {
    button.addEventListener('click', () => selectDifficulty(button.dataset.difficulty));
  }

  for (const button of deviceButtons) {
    button.addEventListener('click', () => onChooseDevice(button.dataset.device));
  }

  startBtn.addEventListener('click', () => onStart('local'));
  botBtn.addEventListener('click', () => onStart('bot', difficulty));
  createBtn.addEventListener('click', onOnlineCreate);
  joinBtn.addEventListener('click', onOnlineJoin);
  joinBackBtn.addEventListener('click', onJoinBack);
  joinSubmitBtn.addEventListener('click', () => onJoinSubmit(joinInput.value));
  joinInput.addEventListener('input', () => {
    joinInput.value = joinInput.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
    setJoinError('');
  });
  joinInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      onJoinSubmit(joinInput.value);
    }
  });
  onlineCancelBtn.addEventListener('click', onOnlineCancel);
  rematchBtn.addEventListener('click', onRematch);
  resumeBtn.addEventListener('click', onResume);
  pauseMenuBtn.addEventListener('click', onMenu);
  endMenuBtn.addEventListener('click', onMenu);
  ingameMenuBtn.addEventListener('click', onMenu);
  headsBackBtn.addEventListener('click', onBack);
  headsStartBtn.addEventListener('click', onConfirmHeads);
  mapBackBtn.addEventListener('click', onMapBack);
  mapStartBtn.addEventListener('click', onConfirmMap);

  function setJoinError(message) {
    joinError.hidden = !message;
    joinError.textContent = message || '';
  }

  function setJoinValue(value) {
    joinInput.value = value || '';
  }

  function setOnline(info = {}) {
    onlineTitle.textContent = info.title || 'Online';
    onlineStatus.textContent = info.status || '';
    if (info.code) {
      onlineCode.hidden = false;
      onlineCode.textContent = info.code;
    } else {
      onlineCode.hidden = true;
      onlineCode.textContent = '';
    }
    if (info.error) {
      onlineError.hidden = false;
      onlineError.textContent = info.error;
    } else {
      onlineError.hidden = true;
      onlineError.textContent = '';
    }
    onlineCancelBtn.textContent = info.cancelLabel || 'Cancel';
  }

  function setOnlineHud({ visible, code, ping } = {}) {
    onlineHud.hidden = !visible;
    if (!visible) return;
    const pingText = ping == null ? 'Ping ...' : `Ping ${ping} ms`;
    onlineHud.textContent = code ? `Room ${code} \u00b7 ${pingText}` : pingText;
  }

  function setRematchState({ disabled = false, note = '' } = {}) {
    rematchBtn.disabled = Boolean(disabled);
    endRematchNote.hidden = !note;
    endRematchNote.textContent = note || '';
  }

  function setScreen(name, state, meta = {}) {
    for (const [key, element] of Object.entries(screens)) {
      element.hidden = key !== name;
    }
    ingameMenuBtn.hidden = name !== null;
    if (ingameMenuBtn.hidden && document.activeElement === ingameMenuBtn) {
      ingameMenuBtn.blur();
    }
    // Drop focus from a screen that just got hidden so Enter/Space reach the
    // new screen or the players instead of re-activating a hidden button.
    if (
      document.activeElement instanceof Element &&
      document.activeElement.closest('.screen')?.hidden
    ) {
      document.activeElement.blur();
    }
    if (name === 'end' && state) {
      const humanWon = state.mode === 'bot' && state.winner === 0;
      if (state.mode === 'online') {
        const localIndex = meta.localIndex ?? 0;
        endTitle.textContent =
          state.winner === null
            ? 'Draw'
            : state.winner === localIndex
              ? 'You win'
              : 'Opponent wins';
      } else {
        endTitle.textContent =
          state.winner === null
            ? 'Draw'
            : state.mode === 'bot'
              ? humanWon
                ? 'You win'
                : 'Bot wins'
              : `Player ${state.winner + 1} wins`;
      }

      const label = state.goldenGoal ? 'Golden goal' : 'Full time';
      const level =
        state.mode === 'bot' && state.botDifficulty
          ? `${state.botDifficulty[0].toUpperCase()}${state.botDifficulty.slice(1)} bot`
          : state.mode === 'online'
            ? 'Online'
            : null;
      endNote.textContent = level ? `${label} \u00b7 ${level}` : label;
      endNote.classList.toggle('is-golden', state.goldenGoal);
      endScore.textContent = `${state.score[0]} \u2013 ${state.score[1]}`;
      setRematchState();
      rematchBtn.focus({ preventScroll: true });
    }
    if (name === 'join') {
      setJoinError('');
      joinInput.focus({ preventScroll: true });
    }
    if (name === 'pause') {
      const byHost = Boolean(meta.onlineGuest);
      pauseTitle.textContent = byHost ? 'Paused by host' : 'Paused';
      pauseNote.textContent = byHost
        ? 'The host stepped away or backgrounded the app. The match resumes when the host returns and presses Resume.'
        : 'Esc toggles pause. The match also pauses when the window loses focus.';
      resumeBtnEl.hidden = byHost;
    }
    if (name === 'device') {
      const active =
        screens.device.querySelector('[data-device].btn-primary') ||
        screens.device.querySelector('[data-device]');
      active.focus({ preventScroll: true });
    }
    if (name === 'menu') {
      // On mobile the 2 Players button is hidden; focus the bot button instead.
      const target = startBtn.offsetWidth > 0 ? startBtn : botBtn;
      target.focus({ preventScroll: true });
    }
    if (name === 'pause') {
      resumeBtn.focus({ preventScroll: true });
    }
  }

  return {
    setScreen,
    setDevice,
    setHeads,
    setMaps,
    setOnline,
    setOnlineHud,
    setJoinError,
    setJoinValue,
    setRematchState,
    selectDifficulty,
    getDifficulty: () => difficulty,
  };
}
