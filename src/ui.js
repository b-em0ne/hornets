// DOM overlay screens: device, menu, league, heads, map, online, pause, end.
// Never touches the simulation.
import { CONFIG } from './config.js';
import {
  LEAGUE_STAGES,
  PLAYER_TEAM_ID,
  getNextPlayerMatch,
  getTeam,
} from './league.js';
import { getTournamentLobbyInfo, getTournamentPlayer } from './tournament.js';

export function createUI({
  onStart,
  onRematch,
  onResume,
  onMenu,
  onChooseDevice,
  onPickDifficulty,
  onPickMatchSeconds,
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
  onLeagueAction,
  onToggleSound,
  onTournamentCreate,
  onTournamentJoin,
  onTournamentAction,
  heads = [],
  maps = [],
}) {
  const screens = {
    device: document.getElementById('screen-device'),
    menu: document.getElementById('screen-menu'),
    league: document.getElementById('screen-league'),
    tournament: document.getElementById('screen-tournament'),
    heads: document.getElementById('screen-heads'),
    map: document.getElementById('screen-map'),
    join: document.getElementById('screen-join'),
    online: document.getElementById('screen-online'),
    pause: document.getElementById('screen-pause'),
    end: document.getElementById('screen-end'),
  };
  const leagueViewEl = document.getElementById('league-view');
  const startBtn = document.getElementById('btn-start');
  const botBtn = document.getElementById('btn-bot');
  const leagueBtn = document.getElementById('btn-league');
  const leagueNewBtn = document.getElementById('btn-league-new');
  const leagueNote = document.getElementById('league-note');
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
  const tournamentViewEl = document.getElementById('tournament-view');
  const tournamentBannerEl = document.getElementById('tournament-banner');
  const tournamentF3El = document.getElementById('tournament-f3');
  const tournamentCreateBtn = document.getElementById('btn-tournament-create');
  const tournamentJoinBtn = document.getElementById('btn-tournament-join');
  const pauseNote = document.getElementById('pause-note');
  const pauseTitle = document.getElementById('pause-title');
  const resumeBtnEl = document.getElementById('btn-resume');
  const endRematchNote = document.getElementById('end-rematch-note');
  const resumeBtn = document.getElementById('btn-resume');
  const rematchBtn = document.getElementById('btn-rematch');
  const endContinueBtn = document.getElementById('btn-end-continue');
  const pauseMenuBtn = document.getElementById('btn-pause-menu');
  const endMenuBtn = document.getElementById('btn-end-menu');
  const ingameMenuBtn = document.getElementById('btn-ingame-menu');
  const gameHudButtons = document.getElementById('game-hud-buttons');
  const soundToggleButtons = [...document.querySelectorAll('[data-sound-toggle]')];
  const endTitle = document.getElementById('end-title');
  const endScore = document.getElementById('end-score');
  const endNote = document.getElementById('end-note');
  const difficultyButtons = [...document.querySelectorAll('.chip[data-difficulty]')];
  const matchSecondsButtons = [...document.querySelectorAll('.chip[data-match-seconds]')];
  const menuLede = document.getElementById('menu-lede');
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
    mapEyebrowEl.textContent = online ? 'Online 1v1' : 'Bota Karşı';
    mapHint.textContent = online
      ? 'Odanın oynanacağı stadyumu seç.'
      : 'Bu maçın stadyumunu seç.';
    mapStartBtn.textContent = online ? 'Oda Kur' : 'Başla';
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
    const tournament =
      headState.mode === 'tournament-create' || headState.mode === 'tournament-join';
    const league = headState.mode === 'league';
    headsEyebrow.textContent = local
      ? '2 Oyuncu'
      : online
        ? 'Online 1v1'
        : tournament
          ? 'Turnuva'
          : league
            ? 'Lig'
            : 'Bota Karşı';
    headsTitle.textContent = local ? 'Kafalarınızı seçin' : 'Kafanı seç';
    headsHint.textContent = local
      ? '1. Oyuncu: A/D hareket, Space seç. 2. Oyuncu: yön tuşları hareket, Enter seç.'
      : online
        ? 'Kafanı seç, sonra devam et. A/D ve Space de çalışır.'
        : tournament
          ? 'Turnuvada kullanacağın kafayı seç. A/D ve Space de çalışır.'
          : league
            ? `Kafanı seç. ${CONFIG.league.teamCount} takım, ${CONFIG.league.rounds} hafta; ilk ${CONFIG.league.qualifiers} takım kupaya kalır.`
            : 'Bir kafaya dokun veya tıkla, sonra Başla. A/D ve Space de çalışır.';
    headsP1Label.textContent = local
      ? '1. Oyuncu \u00b7 A/D \u00b7 Space'
      : league
        ? 'Lig kafan'
        : 'Kafan';
    headsP2Row.hidden = !local;
    headsStartBtn.textContent =
      headState.mode === 'online-create'
        ? 'Oda Kur'
        : headState.mode === 'online-join'
          ? 'Devam et'
          : headState.mode === 'tournament-create'
            ? 'Turnuva Kur'
            : headState.mode === 'tournament-join'
              ? 'Devam et'
              : league
                ? 'Ligi başlat'
                : 'Başla';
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

  function selectMatchSeconds(value) {
    const seconds = Number(value);
    for (const button of matchSecondsButtons) {
      const active = Number(button.dataset.matchSeconds) === seconds;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    if (menuLede) {
      menuLede.textContent =
        `Rakibinden daha fazla gol at. ${seconds} saniye sonunda skor eşitse ` +
        'atılan ilk gol maçı kazanır.';
    }
    if (onPickMatchSeconds) onPickMatchSeconds(seconds);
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

  for (const button of matchSecondsButtons) {
    button.addEventListener('click', () => selectMatchSeconds(button.dataset.matchSeconds));
  }

  for (const button of deviceButtons) {
    button.addEventListener('click', () => onChooseDevice(button.dataset.device));
  }

  startBtn.addEventListener('click', () => onStart('local'));
  botBtn.addEventListener('click', () => onStart('bot', difficulty));
  leagueBtn.addEventListener('click', () => onLeagueAction('continue-or-start'));
  leagueNewBtn.addEventListener('click', () => onLeagueAction('new'));
  createBtn.addEventListener('click', onOnlineCreate);
  joinBtn.addEventListener('click', onOnlineJoin);
  if (tournamentCreateBtn) tournamentCreateBtn.addEventListener('click', onTournamentCreate);
  if (tournamentJoinBtn) tournamentJoinBtn.addEventListener('click', onTournamentJoin);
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
  tournamentViewEl.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-tournament-action]');
    if (!button || button.disabled) return;
    const input = tournamentViewEl.querySelector('#tournament-code');
    if (onTournamentAction) {
      onTournamentAction(
        button.dataset.tournamentAction,
        button.dataset.tournamentArg || null,
        input ? input.value : '',
      );
    }
  });
  tournamentViewEl.addEventListener('input', (event) => {
    if (event.target.id !== 'tournament-code') return;
    event.target.value = event.target.value
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, CONFIG.online.roomCodeLength);
  });
  tournamentViewEl.addEventListener('keydown', (event) => {
    if (event.target.id === 'tournament-code' && event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (onTournamentAction) onTournamentAction('join-submit', null, event.target.value);
    }
  });
  onlineCancelBtn.addEventListener('click', onOnlineCancel);
  rematchBtn.addEventListener('click', onRematch);
  endContinueBtn.addEventListener('click', () => onLeagueAction('match-continue'));
  resumeBtn.addEventListener('click', onResume);
  pauseMenuBtn.addEventListener('click', onMenu);
  endMenuBtn.addEventListener('click', onMenu);
  ingameMenuBtn.addEventListener('click', onMenu);
  for (const button of soundToggleButtons) {
    button.addEventListener('click', () => {
      if (onToggleSound) onToggleSound();
    });
  }
  headsBackBtn.addEventListener('click', onBack);
  headsStartBtn.addEventListener('click', onConfirmHeads);
  mapBackBtn.addEventListener('click', onMapBack);
  mapStartBtn.addEventListener('click', onConfirmMap);
  leagueViewEl.addEventListener('click', (event) => {
    const timeButton = event.target.closest('button[data-league-seconds]');
    if (timeButton) {
      onPickMatchSeconds(Number(timeButton.dataset.leagueSeconds));
      return;
    }
    const button = event.target.closest('button[data-league-action]');
    if (!button) return;
    onLeagueAction(button.dataset.leagueAction, button.dataset.leagueArg || null);
  });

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
    onlineCancelBtn.textContent = info.cancelLabel || 'İptal';
  }

  function setOnlineHud({ visible, code, ping } = {}) {
    onlineHud.hidden = !visible;
    if (!visible) return;
    const pingText = ping == null ? 'Ping ...' : `Ping ${ping} ms`;
    onlineHud.textContent = code ? `Oda ${code} \u00b7 ${pingText}` : pingText;
  }

  const TOURNAMENT_DIFFICULTY_NAMES = {
    easy: 'Kolay',
    medium: 'Orta',
    hard: 'Zor',
    expert: 'Uzman',
    mixed: 'Karışık',
  };

  function tournamentDifficultyName(value) {
    return TOURNAMENT_DIFFICULTY_NAMES[value] || 'Orta';
  }

  function tournamentAvatar(headId) {
    const wrap = makeEl('span', 'tournament-avatar');
    const head = heads.find((item) => item.id === headId);
    if (head) {
      const img = document.createElement('img');
      img.src = head.imageUrl;
      img.alt = '';
      img.addEventListener('error', () => {
        img.remove();
        wrap.textContent = '?';
      });
      wrap.append(img);
    } else {
      wrap.textContent = '?';
    }
    return wrap;
  }

  function tournamentCodeRow(code, copied) {
    const row = makeEl('div', 'tournament-code-row');
    const codeEl = makeEl('code', 'online-code', code || '-----');
    const copyBtn = makeEl(
      'button',
      'btn tournament-copy-btn',
      copied ? 'Kopyalandı' : 'Kodu Kopyala',
    );
    copyBtn.type = 'button';
    copyBtn.dataset.tournamentAction = 'copy-code';
    copyBtn.setAttribute('aria-label', 'Turnuva kodunu kopyala');
    row.append(codeEl, copyBtn);
    return row;
  }

  function renderTournament(view) {
    clearNode(tournamentViewEl);
    if (!view) return;

    if (view.kind === 'host-choice') {
      const card = makeEl('div', 'card card-small tournament-card');
      card.append(
        makeEl('p', 'eyebrow', 'Turnuva'),
        makeEl('h2', '', 'Turnuva Kur'),
        makeEl(
          'p',
          'menu-note',
          'Dedicated host olarak oynamadan tüm maçları senin cihazın yönetebilir.',
        ),
      );
      const actions = makeEl('div', 'tournament-choice-actions');
      const only = makeEl(
        'button',
        `btn${view.phoneDefault ? '' : ' btn-primary'}`,
        'Sadece Ev Sahibi (Oynamam)',
      );
      only.type = 'button';
      only.dataset.tournamentAction = 'host-choice-only';
      const play = makeEl(
        'button',
        `btn${view.phoneDefault ? ' btn-primary' : ''}`,
        'Ev Sahibi + Oyna',
      );
      play.type = 'button';
      play.dataset.tournamentAction = 'host-choice-play';
      if (view.phoneDefault) actions.append(play, only);
      else actions.append(only, play);
      card.append(actions);
      const row = makeEl('div', 'button-row');
      const back = makeEl('button', 'btn', 'Geri');
      back.type = 'button';
      back.dataset.tournamentAction = 'host-choice-back';
      row.append(back);
      card.append(row);
      tournamentViewEl.append(card);
      return;
    }

    if (view.kind === 'join') {
      const card = makeEl('div', 'card card-small tournament-card');
      card.append(
        makeEl('p', 'eyebrow', 'Turnuva'),
        makeEl('h2', '', 'Turnuvaya Katıl'),
        makeEl(
          'p',
          'menu-note',
          `Ev sahibinin ${CONFIG.online.roomCodeLength} karakterlik turnuva kodunu gir.`,
        ),
      );
      const input = document.createElement('input');
      input.id = 'tournament-code';
      input.className = 'code-input';
      input.type = 'text';
      input.inputMode = 'text';
      input.autocomplete = 'off';
      input.autocapitalize = 'characters';
      input.spellcheck = false;
      input.maxLength = CONFIG.online.roomCodeLength;
      input.placeholder = 'ABCDE';
      input.value = view.code || '';
      input.setAttribute('aria-label', 'Turnuva kodu');
      card.append(input);
      const error = makeEl('p', 'online-message', view.error || '');
      error.id = 'tournament-error';
      error.setAttribute('role', 'alert');
      error.hidden = !view.error;
      card.append(error);
      const row = makeEl('div', 'button-row');
      const back = makeEl('button', 'btn', 'Geri');
      back.type = 'button';
      back.dataset.tournamentAction = 'join-back';
      const submit = makeEl('button', 'btn btn-primary', 'Katıl');
      submit.type = 'button';
      submit.dataset.tournamentAction = 'join-submit';
      row.append(back, submit);
      card.append(row);
      tournamentViewEl.append(card);
      return;
    }

    if (view.kind === 'connecting' || view.kind === 'error') {
      const card = makeEl('div', 'card card-small tournament-card');
      card.append(
        makeEl('p', 'eyebrow', 'Turnuva Odası'),
        makeEl(
          'h2',
          '',
          view.title || (view.kind === 'error' ? 'Bağlanamadı' : 'Bağlanıyor...'),
        ),
      );
      if (view.code) card.append(tournamentCodeRow(view.code, Boolean(view.copied)));
      if (view.message) {
        card.append(makeEl('p', view.kind === 'error' ? 'online-message' : 'lede', view.message));
      }
      card.append(
        makeEl(
          'p',
          'tournament-slow-hint',
          'Bağlanıyor, bu bir dakikaya kadar sürebilir... Ücretsiz eşleştirme sunucusu uyanıyor olabilir.',
        ),
      );
      const row = makeEl('div', 'button-row');
      if (view.retryable !== false) {
        const retry = makeEl('button', 'btn btn-primary', 'Tekrar Dene');
        retry.type = 'button';
        retry.dataset.tournamentAction = 'retry';
        row.append(retry);
      }
      const cancel = makeEl('button', 'btn', view.cancelLabel || 'İptal');
      cancel.type = 'button';
      cancel.dataset.tournamentAction = 'cancel';
      row.append(cancel);
      card.append(row);
      tournamentViewEl.append(card);
      return;
    }

    if (view.kind === 'lobby') {
      const state = view.state;
      const localId = view.localId;
      const local = getTournamentPlayer(state, localId);
      const info = getTournamentLobbyInfo(state);
      const isHost = state.hostId === localId;
      const dedicatedHost = Boolean(state.settings?.dedicatedHost);
      const card = makeEl('div', 'card tournament-card');
      card.append(
        makeEl('p', 'eyebrow', 'Turnuva Odası \u00b7 Lobide'),
        makeEl('h2', '', 'Turnuva Lobisi'),
        tournamentCodeRow(state.code, Boolean(view.copied)),
        makeEl(
          'p',
          'tournament-summary',
          `${info.humans} insan \u00b7 ${info.botCount} bot eklenecek \u00b7 ${info.slots} takım`,
        ),
        makeEl(
          'p',
          'tournament-host-mode',
          dedicatedHost
            ? 'Ev sahibi modu: Sadece Ev Sahibi (oynamıyor, karakteri yok)'
            : 'Ev sahibi modu: Ev Sahibi + Oyna',
        ),
      );
      const list = makeEl('ul', 'tournament-player-list');
      for (const player of state.players) {
        const li = makeEl(
          'li',
          `tournament-player${player.id === localId ? ' is-local' : ''}`,
        );
        const main = makeEl('div', 'tournament-player-main');
        main.append(
          makeEl(
            'span',
            'tournament-player-name',
            `${player.name}${player.id === localId ? ' \u00b7 Sen' : ''}`,
          ),
        );
        const badges = makeEl('div', 'tournament-badges');
        if (player.isHost) {
          badges.append(makeEl('span', 'tournament-badge is-host', 'Ev Sahibi'));
        }
        if (player.connected === false) {
          badges.append(makeEl('span', 'tournament-badge is-waiting', 'Uzakta'));
        }
        badges.append(
          makeEl(
            'span',
            `tournament-badge${player.ready ? ' is-ready' : ''}`,
            player.ready ? 'Hazır' : 'Bekliyor',
          ),
        );
        li.append(tournamentAvatar(player.head), main, badges);
        list.append(li);
      }
      for (let index = 0; index < info.botCount; index += 1) {
        const li = makeEl('li', 'tournament-player is-bot-preview');
        const avatar = makeEl('span', 'tournament-avatar', 'BOT');
        const main = makeEl('div', 'tournament-player-main');
        main.append(
          makeEl('span', 'tournament-player-name', `Bot ${index + 1}`),
          makeEl(
            'span',
            'tournament-player-sub',
            `Eklenecek \u00b7 ${tournamentDifficultyName(state.settings.botDifficulty)}`,
          ),
        );
        li.append(avatar, main);
        list.append(li);
      }
      card.append(list);
      if (view.notice) card.append(makeEl('p', 'tournament-notice', view.notice));

      const settings = makeEl('div', 'tournament-settings');
      const settingsRow = makeEl('div', 'difficulty');
      settingsRow.setAttribute('role', 'group');
      settingsRow.setAttribute('aria-label', 'Bot zorluğu');
      settingsRow.append(makeEl('span', 'difficulty-label', 'Bot zorluğu'));
      for (const value of CONFIG.tournament.botDifficulties) {
        const chip = makeEl(
          'button',
          `chip${state.settings.botDifficulty === value ? ' is-active' : ''}`,
          tournamentDifficultyName(value),
        );
        chip.type = 'button';
        chip.dataset.tournamentAction = 'set-difficulty';
        chip.dataset.tournamentArg = value;
        chip.disabled = !isHost;
        chip.setAttribute('aria-pressed', String(state.settings.botDifficulty === value));
        settingsRow.append(chip);
      }
      settings.append(settingsRow);
      const timeRow = makeEl('div', 'difficulty');
      timeRow.setAttribute('role', 'group');
      timeRow.setAttribute('aria-label', 'Maç süresi');
      timeRow.append(makeEl('span', 'difficulty-label', 'Maç süresi'));
      for (const seconds of CONFIG.match.durationOptions) {
        const chip = makeEl(
          'button',
          `chip${state.settings.matchSeconds === seconds ? ' is-active' : ''}`,
          `${seconds} sn`,
        );
        chip.type = 'button';
        chip.dataset.tournamentAction = 'set-match-seconds';
        chip.dataset.tournamentArg = String(seconds);
        chip.disabled = !isHost;
        chip.setAttribute('aria-pressed', String(state.settings.matchSeconds === seconds));
        timeRow.append(chip);
      }
      settings.append(timeRow);
      if (!isHost) {
        settings.append(
          makeEl(
            'p',
            'menu-note',
            `Bot zorluğu: ${tournamentDifficultyName(state.settings.botDifficulty)} \u00b7 Maç süresi: ${state.settings.matchSeconds} sn (ev sahibi seçer)`,
          ),
        );
      }
      card.append(settings);

      const actions = makeEl('div', 'button-row tournament-actions');
      if (local) {
        const ready = makeEl(
          'button',
          `btn${local.ready ? '' : ' btn-primary'}`,
          local.ready ? 'Hazır Değilim' : 'Hazırım',
        );
        ready.type = 'button';
        ready.dataset.tournamentAction = 'toggle-ready';
        actions.append(ready);
      }
      if (isHost) {
        const start = makeEl('button', 'btn btn-primary', 'Turnuvayı Başlat');
        start.type = 'button';
        start.dataset.tournamentAction = 'start';
        start.disabled = !info.canStart;
        actions.append(start);
      }
      const leave = makeEl('button', 'btn', isHost ? 'Odayı Kapat' : 'Odadan Ayrıl');
      leave.type = 'button';
      leave.dataset.tournamentAction = 'leave';
      actions.append(leave);
      card.append(actions);

      if (isHost) {
        card.append(
          makeEl(
            'p',
            'tournament-status-line',
            info.canStart
              ? `Başlamaya hazır! ${info.readyHumans} oyuncu hazır.`
              : `Başlamak için en az ${info.minHumans} oyuncu hazır olmalı (${info.readyHumans}/${info.minHumans}).`,
          ),
        );
      } else {
        card.append(
          makeEl(
            'p',
            'tournament-status-line',
            'Ev sahibinin başlatması bekleniyor. En az 2 oyuncu hazır olmalı.',
          ),
        );
      }
      tournamentViewEl.append(card);
      return;
    }

    if (view.kind === 'bracket') {
      const state = view.state;
      const localId = view.localId;
      const liveList = Array.isArray(view.liveMatches) ? view.liveMatches : [];
      const liveById = new Map(liveList.map((item) => [item.matchId, item]));
      const nameOf = (id) => state.players.find((player) => player.id === id)?.name || '?';
      const card = makeEl('div', 'card tournament-card tournament-bracket-card');
      card.append(makeEl('p', 'eyebrow', 'Turnuva'), makeEl('h2', '', 'Turnuva Bracketi'));
      if (view.notice) card.append(makeEl('p', 'tournament-notice', view.notice));
      if (view.hostView) {
        const panel = makeEl('section', 'tournament-host-panel');
        panel.append(
          makeEl(
            'h3',
            '',
            state.settings?.dedicatedHost
              ? 'Dedicated Host \u00b7 Sadece Y\u00f6netim'
              : 'Host Paneli',
          ),
        );
        const liveTitle = makeEl('h3', '', 'Canl\u0131 Ma\u00e7lar');
        liveTitle.style.marginTop = '8px';
        panel.append(liveTitle);
        const liveUl = makeEl('ul', 'tournament-live-list');
        if (!liveList.length) {
          liveUl.append(makeEl('li', '', '\u015eu an oynanan ma\u00e7 yok.'));
        } else {
          for (const item of liveList) {
            liveUl.append(
              makeEl(
                'li',
                '',
                `${nameOf(item.homeId)} ${item.score[0]} - ${item.score[1]} ${nameOf(item.awayId)} \u00b7 ${item.timeLeft} sn`,
              ),
            );
          }
        }
        panel.append(liveUl);
        const pingTitle = makeEl('h3', '', 'Oyuncu Pingleri');
        pingTitle.style.marginTop = '8px';
        panel.append(pingTitle);
        const pingUl = makeEl('ul', 'tournament-ping-list');
        const pings = view.pings || {};
        const humanRows = state.players.filter((player) => !player.isBot);
        for (const player of humanRows) {
          const isLocalPlayer = player.id === localId;
          const ping = isLocalPlayer ? 0 : pings[player.id];
          const weak =
            !isLocalPlayer &&
            ping != null &&
            ping > CONFIG.tournament.weakPingMs;
          const li = makeEl('li', weak ? 'is-weak' : '');
          li.textContent =
            `${player.name}: ` +
            (isLocalPlayer
              ? 'yerel'
              : ping == null
                ? '...'
                : `${ping} ms`) +
            (weak ? ' (zay\u0131f)' : '') +
            (player.away || player.connected === false ? ' \u00b7 Uzakta' : '');
          pingUl.append(li);
        }
        if (!humanRows.length) pingUl.append(makeEl('li', '', 'Hen\u00fcz oyuncu yok.'));
        panel.append(pingUl);
        const hostActions = makeEl('div', 'tournament-host-actions');
        const pauseBtn = makeEl(
          'button',
          `btn${view.paused ? ' btn-primary' : ''}`,
          view.paused ? 'Devam Et' : 'Duraklat',
        );
        pauseBtn.type = 'button';
        pauseBtn.dataset.tournamentAction = 'toggle-pause';
        const closeBtn = makeEl('button', 'btn', 'Oday\u0131 Kapat');
        closeBtn.type = 'button';
        closeBtn.dataset.tournamentAction = 'leave';
        hostActions.append(pauseBtn, closeBtn);
        panel.append(hostActions);
        card.append(panel);
      }
      const activeRound = state.rounds?.[state.roundIndex];
      const localMatch = activeRound
        ? state.matches.find(
            (match) =>
              activeRound.matchIds.includes(match.id) &&
              (match.homeId === localId || match.awayId === localId) &&
              match.status !== 'done',
          )
        : null;
      for (const round of state.rounds || []) {
        const section = makeEl('section', 'tournament-round');
        const doneCount = round.matchIds.filter(
          (id) => state.matches.find((match) => match.id === id)?.status === 'done',
        ).length;
        section.append(
          makeEl(
            'h3',
            'tournament-round-title',
            `${round.name} \u00b7 ${doneCount}/${round.matchIds.length}`,
          ),
        );
        const list = makeEl('div', 'tournament-match-list');
        for (const matchId of round.matchIds) {
          const match = state.matches.find((item) => item.id === matchId);
          if (!match) continue;
          const home = state.players.find((player) => player.id === match.homeId);
          const away = state.players.find((player) => player.id === match.awayId);
          const isLocal = match.homeId === localId || match.awayId === localId;
          const isNext = localMatch && localMatch.id === match.id;
          const row = makeEl(
            'div',
            `tournament-match${isLocal ? ' is-local' : ''}${isNext ? ' is-next' : ''}`,
          );
          const head = makeEl('div', 'tournament-match-head');
          head.append(makeEl('span', 'tournament-match-label', match.label));
          let statusText = 'Bekliyor';
          if (match.status === 'starting') statusText = 'Hazırlanıyor';
          else if (match.status === 'live') {
            const liveInfo = liveById.get(match.id);
            statusText = liveInfo
              ? `${liveInfo.score[0]} - ${liveInfo.score[1]} \u00b7 ${liveInfo.timeLeft} sn`
              : 'Oynanıyor';
          } else if (match.status === 'done') {
            statusText = match.penalty
              ? `${match.score[0]} - ${match.score[1]} (Pen. ${match.penalty.homeScore}-${match.penalty.awayScore})`
              : `${match.score[0]} - ${match.score[1]}`;
          }
          head.append(
            makeEl(
              'span',
              `tournament-match-status${match.status === 'done' ? ' is-done' : ''}`,
              statusText,
            ),
          );
          row.append(head);
          const teams = makeEl('div', 'tournament-match-teams');
          for (const [side, player] of [
            ['home', home],
            ['away', away],
          ]) {
            const line = makeEl(
              'div',
              `tournament-match-team${match.winnerId === player?.id ? ' is-winner' : ''}`,
            );
            const isAway = Boolean(
              player &&
                (player.away ||
                  player.connected === false ||
                  (match.botControlledIds || []).includes(player.id)),
            );
            if (isAway) line.classList.add('is-away');
            line.append(
              tournamentAvatar(player?.head),
              makeEl('span', 'tournament-match-team-name', player?.name || '?'),
            );
            if (isAway) line.append(makeEl('span', 'tournament-away-tag', 'Uzakta'));
            if (match.status === 'done') {
              const goals = side === 'home' ? match.score[0] : match.score[1];
              line.append(makeEl('span', 'tournament-match-goals', String(goals)));
            }
            teams.append(line);
          }
          row.append(teams);
          if (isNext && match.status === 'waiting') {
            const go = makeEl('button', 'btn btn-primary tournament-go-btn', 'Maça Git');
            go.type = 'button';
            go.dataset.tournamentAction = 'open-match';
            go.dataset.tournamentArg = match.id;
            row.append(go);
          }
          list.append(row);
        }
        section.append(list);
        card.append(section);
      }
      if (!localMatch && (!view.hostView || !state.settings?.dedicatedHost)) {
        const localDone = [...(state.matches || [])]
          .reverse()
          .find(
            (match) =>
              match.status === 'done' &&
              (match.homeId === localId || match.awayId === localId),
          );
        const message = localDone
          ? localDone.winnerId === localId
            ? 'Turunu tamamladın. Diğer maçların bitmesi bekleniyor...'
            : 'Elendin. Diğer maçların bitmesi bekleniyor...'
          : 'Diğer maçların bitmesi bekleniyor...';
        card.append(makeEl('p', 'tournament-status-line', message));
      }
      tournamentViewEl.append(card);
      return;
    }

    if (view.kind === 'intro') {
      const state = view.state;
      const localId = view.localId;
      const match = state.matches?.find((item) => item.id === view.matchId);
      if (!match) return;
      const local = state.players.find((player) => player.id === localId);
      const opponentId = match.homeId === localId ? match.awayId : match.homeId;
      const opponent = state.players.find((player) => player.id === opponentId);
      const starting = Boolean(view.preparing) || match.status !== 'waiting';
      const ready = match.readyIds?.includes(localId);
      const card = makeEl('div', 'card card-small tournament-card tournament-intro-card');
      card.append(
        makeEl('p', 'eyebrow', match.label),
        makeEl('h2', '', `Sen vs ${opponent?.name || '?'}`),
        makeEl('p', 'menu-note', 'Maç, iki taraf da hazır olduğunda veya süre dolunca başlar.'),
      );
      const vs = makeEl('div', 'tournament-head-vs');
      for (const [player, tag] of [
        [local, 'Sen'],
        [opponent, opponent?.isBot ? `${tournamentDifficultyName(opponent.difficulty)} bot` : 'Rakip'],
      ]) {
        const block = makeEl('div', 'tournament-head-panel');
        block.append(
          tournamentAvatar(player?.head),
          makeEl('strong', 'tournament-head-name', player?.name || '?'),
          makeEl('span', 'tournament-head-tag', tag),
        );
        vs.append(block);
      }
      card.append(vs);
      if (starting) {
        card.append(
          makeEl('p', 'tournament-status-line', 'Maç başlatılıyor... Rakip bağlantısı hazırlanıyor.'),
        );
      } else if (ready) {
        card.append(
          makeEl('p', 'tournament-status-line', 'Hazırsın! Rakibin hazır olması bekleniyor...'),
        );
      }
      const actions = makeEl('div', 'button-row tournament-actions');
      const readyBtn = makeEl(
        'button',
        `btn${ready || starting ? '' : ' btn-primary'}`,
        starting ? 'Başlatılıyor...' : ready ? 'Hazır' : 'Hazırım',
      );
      readyBtn.type = 'button';
      readyBtn.dataset.tournamentAction = 'match-ready';
      readyBtn.dataset.tournamentArg = match.id;
      readyBtn.disabled = starting || ready;
      actions.append(readyBtn);
      if (!starting) {
        const back = makeEl('button', 'btn', 'Brackete Dön');
        back.type = 'button';
        back.dataset.tournamentAction = 'close-intro';
        actions.append(back);
      }
      card.append(actions);
      tournamentViewEl.append(card);
      return;
    }

    if (view.kind === 'result') {
      const state = view.state;
      const localId = view.localId;
      const match = state.matches?.find((item) => item.id === view.matchId);
      if (!match) return;
      const home = state.players.find((player) => player.id === match.homeId);
      const away = state.players.find((player) => player.id === match.awayId);
      const localWon = match.winnerId === localId;
      const card = makeEl('div', 'card card-small tournament-card tournament-result-card');
      card.append(
        makeEl('p', 'eyebrow', match.label),
        makeEl('h2', '', localWon ? 'Kazandın!' : 'Maç Sonucu'),
      );
      const resultLine = makeEl('div', 'tournament-result-line');
      for (const [player, goals, side] of [
        [home, match.score[0], 'home'],
        [away, match.score[1], 'away'],
      ]) {
        const block = makeEl(
          'div',
          `tournament-result-team${match.winnerId === player?.id ? ' is-winner' : ''}`,
        );
        block.append(
          tournamentAvatar(player?.head),
          makeEl('span', 'tournament-result-name', player?.name || '?'),
          makeEl('strong', 'tournament-result-goals', String(goals)),
          makeEl('span', 'tournament-result-side', side === 'home' ? 'Ev' : 'Deplasman'),
        );
        resultLine.append(block);
      }
      card.append(resultLine);
      if (match.penalty) {
        const kicks = (list) => list.map((goal) => (goal ? '\u25cf' : '\u25cb')).join(' ');
        const penaltyBox = makeEl('div', 'tournament-penalty-box');
        penaltyBox.append(
          makeEl('p', 'tournament-penalty-title', 'Penaltı Shootout'),
          makeEl(
            'p',
            'tournament-penalty-score',
            `${home?.name || '?'} ${match.penalty.homeScore} - ${match.penalty.awayScore} ${away?.name || '?'}`,
          ),
          makeEl('p', 'tournament-penalty-kicks', `${home?.name || '?'}: ${kicks(match.penalty.homeKicks)}`),
          makeEl('p', 'tournament-penalty-kicks', `${away?.name || '?'}: ${kicks(match.penalty.awayKicks)}`),
        );
        card.append(penaltyBox);
      }
      const actions = makeEl('div', 'button-row tournament-actions');
      const next = makeEl(
        'button',
        'btn btn-primary',
        state.phase === 'complete' ? 'Podyumu Gör' : 'Devam',
      );
      next.type = 'button';
      next.dataset.tournamentAction = 'dismiss-result';
      actions.append(next);
      card.append(actions);
      tournamentViewEl.append(card);
      return;
    }

    if (view.kind === 'podium') {
      const state = view.state;
      const localId = view.localId;
      const podium = state.podium;
      const card = makeEl('div', 'card tournament-card tournament-podium-card');
      if (!podium) {
        card.append(makeEl('p', 'eyebrow', 'Turnuva'), makeEl('h2', '', 'Podyum'));
      } else {
        const first = state.players.find((player) => player.id === podium.first);
        const second = state.players.find((player) => player.id === podium.second);
        const third = state.players.find((player) => player.id === podium.third);
        card.append(
          makeEl('p', 'eyebrow', 'Turnuva Tamamland\u0131'),
          makeEl('h2', '', podium.first === localId ? 'Şampiyon Sensin!' : 'Podyum'),
        );
        const steps = makeEl('div', 'tournament-podium');
        for (const [player, place, className] of [
          [second, 2, 'is-second'],
          [first, 1, 'is-first'],
          [third, 3, 'is-third'],
        ]) {
          const step = makeEl('div', `tournament-podium-step ${className}`);
          const meta = player?.isBot
            ? `${tournamentDifficultyName(player.difficulty)} bot`
            : player?.id === localId
              ? 'Sen'
              : '';
          step.append(
            tournamentAvatar(player?.head),
            makeEl('strong', 'tournament-podium-name', player?.name || '?'),
          );
          if (meta) step.append(makeEl('span', 'tournament-podium-meta', meta));
          step.append(makeEl('span', 'tournament-podium-place', `${place}.`));
          steps.append(step);
        }
        card.append(steps);
      }
      const actions = makeEl('div', 'button-row tournament-actions');
      const menu = makeEl('button', 'btn btn-primary', 'Ana Menü');
      menu.type = 'button';
      menu.dataset.tournamentAction = 'menu';
      actions.append(menu);
      card.append(actions);
      tournamentViewEl.append(card);
      return;
    }

    if (view.kind === 'waiting') {
      const card = makeEl('div', 'card card-small tournament-card');
      card.append(
        makeEl('p', 'eyebrow', view.eyebrow || 'Turnuva'),
        makeEl('h2', '', view.title || 'Bekleniyor...'),
        makeEl('p', 'lede', view.message || ''),
      );
      tournamentViewEl.append(card);
      return;
    }

    if (view.kind === 'message') {
      const card = makeEl('div', 'card card-small tournament-card');
      card.append(
        makeEl('p', 'eyebrow', view.eyebrow || 'Turnuva'),
        makeEl('h2', '', view.title || 'Turnuva'),
        makeEl('p', 'lede', view.message || ''),
      );
      const row = makeEl('div', 'button-row');
      const button = makeEl('button', 'btn btn-primary', view.actionLabel || 'Ana Menü');
      button.type = 'button';
      button.dataset.tournamentAction = 'menu';
      row.append(button);
      card.append(row);
      tournamentViewEl.append(card);
    }
  }

  function setTournament(view) {
    renderTournament(view);
  }

  function setTournamentBanner(message) {
    if (!tournamentBannerEl) return;
    tournamentBannerEl.hidden = !message;
    tournamentBannerEl.textContent = message || '';
  }

  function setTournamentF3(info) {
    if (!tournamentF3El) return;
    if (!info || !info.visible) {
      tournamentF3El.hidden = true;
      tournamentF3El.textContent = '';
      tournamentF3El.classList.remove('is-weak');
      return;
    }
    const pingText = info.ping == null ? '...' : `${info.ping} ms`;
    const lines = [info.host ? 'Rol: Host' : 'Rol: Oyuncu', `Ping: ${pingText}`];
    if (info.weak) lines.push(`ZAYIF BA\u011eLANTI (> ${info.weakLimit} ms)`);
    tournamentF3El.hidden = false;
    tournamentF3El.textContent = lines.join('\n');
    tournamentF3El.classList.toggle('is-weak', Boolean(info.weak));
  }

  function setRematchState({ disabled = false, note = '' } = {}) {
    rematchBtn.disabled = Boolean(disabled);
    endRematchNote.hidden = !note;
    endRematchNote.textContent = note || '';
  }

  function makeEl(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  const TIER_NAMES = {
    easy: 'Kolay',
    medium: 'Orta',
    hard: 'Zor',
    expert: 'Uzman',
  };

  function tierName(value) {
    return TIER_NAMES[value] || 'Bot';
  }

  function headFor(team) {
    return heads.find((head) => head.id === team?.headId) || null;
  }

  function leagueAvatar(team) {
    const wrap = makeEl('span', 'league-avatar');
    if (team?.tint) {
      wrap.style.borderColor = team.tint;
      wrap.style.setProperty('--avatar-tint', team.tint);
    }
    const head = headFor(team);
    if (head) {
      const img = document.createElement('img');
      img.src = head.imageUrl;
      img.alt = '';
      img.style.transform = `translate(${head.offset.x * 0.5}px, ${head.offset.y * 0.5}px) scale(${head.scale})`;
      img.addEventListener('error', () => {
        img.remove();
        wrap.classList.add('is-empty');
      });
      wrap.append(img);
    } else {
      wrap.classList.add('is-empty');
    }
    return wrap;
  }

  function teamMeta(team) {
    if (!team) return '';
    if (team.isPlayer) return 'Sen';
    return `${tierName(team.tier)} \u00b7 ${team.strength ?? '?'}`;
  }

  function leagueActionButton(label, action, primary = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = primary ? 'btn btn-primary' : 'btn';
    button.dataset.leagueAction = action;
    button.textContent = label;
    return button;
  }

  function teamPanel(team, side, score = null, winner = false) {
    const panel = makeEl('div', 'league-team-panel');
    if (team?.isPlayer) panel.classList.add('is-player');
    if (winner) panel.classList.add('is-winner');
    if (team?.tint) panel.style.setProperty('--team-tint', team.tint);
    const scoreEl = score == null ? null : makeEl('span', 'league-panel-score', String(score));
    panel.append(
      leagueAvatar(team),
      makeEl('strong', 'league-team-name', team?.name || '?'),
      makeEl('span', 'league-team-meta', `${side} \u00b7 ${teamMeta(team)}`),
    );
    if (scoreEl) panel.append(scoreEl);
    return panel;
  }

  function renderFixture(view) {
    const league = view.league;
    const match = view.match;
    const home = getTeam(league, match.homeId);
    const away = getTeam(league, match.awayId);
    const card = makeEl('div', 'card league-card');
    const eyebrow =
      view.stage === 'league'
        ? `Lig \u00b7 ${view.round}. Hafta`
        : view.stage === 'semi'
          ? 'Yarı final'
          : view.stage === 'final'
            ? 'Final'
            : 'Üçüncülük maçı';
    card.append(
      makeEl('p', 'eyebrow', eyebrow),
      makeEl('h2', '', `${home?.name || '?'} - ${away?.name || '?'}`),
    );
    const fixture = makeEl('div', 'league-fixture');
    fixture.append(
      teamPanel(home, 'Ev'),
      makeEl('div', 'league-vs', 'VS'),
      teamPanel(away, 'Dep'),
    );
    card.append(fixture);
    if (view.map) {
      card.append(makeEl('p', 'league-map', `Saha: ${view.map.name}`));
    }
    if (view.matchSeconds) {
      const timeRow = makeEl('div', 'league-time-row');
      timeRow.setAttribute('role', 'group');
      timeRow.setAttribute('aria-label', 'Maç süresi');
      timeRow.append(makeEl('span', 'league-time-label', 'Süre:'));
      for (const seconds of view.matchOptions || CONFIG.match.durationOptions) {
        const button = makeEl('button', 'chip league-time-chip', `${seconds} sn`);
        button.type = 'button';
        const active = Number(view.matchSeconds) === Number(seconds);
        button.classList.toggle('is-active', active);
        button.dataset.leagueSeconds = String(seconds);
        button.setAttribute('aria-pressed', String(active));
        timeRow.append(button);
      }
      card.append(timeRow);
    }
    if (view.note) card.append(makeEl('p', 'menu-note league-note', view.note));
    const actions = makeEl('div', 'button-row league-actions');
    actions.append(leagueActionButton('Maçı Oyna', 'play', true));
    if (view.allowSimulate) {
      actions.append(leagueActionButton('Kalanı Simüle Et', 'simulate'));
    }
    actions.append(leagueActionButton('Ana Menü', 'menu'));
    card.append(actions);
    return card;
  }

  function renderTable(view) {
    const league = view.league;
    const card = makeEl('div', 'card league-card league-table-card');
    card.append(
      makeEl('p', 'eyebrow', `Lig \u00b7 ${view.round}. Hafta tamamlandı`),
      makeEl('h2', '', 'Puan durumu'),
    );
    const wrap = makeEl('div', 'league-table-wrap');
    const table = document.createElement('table');
    table.className = 'league-table';
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const label of ['#', 'Takım', 'O', 'G', 'B', 'M', 'AG', 'YG', 'AV', 'P']) {
      headRow.append(makeEl('th', '', label));
    }
    thead.append(headRow);
    table.append(thead);
    const tbody = document.createElement('tbody');
    league.table.forEach((row, index) => {
      const team = getTeam(league, row.teamId);
      const tr = document.createElement('tr');
      if (row.teamId === PLAYER_TEAM_ID) tr.classList.add('is-player');
      if (index < CONFIG.league.qualifiers) tr.classList.add('is-qualifying');
      tr.append(
        makeEl('td', 'league-pos', String(index + 1)),
        makeEl('td', 'league-team-cell', team?.name || row.teamId),
        makeEl('td', '', String(row.played)),
        makeEl('td', '', String(row.won)),
        makeEl('td', '', String(row.drawn)),
        makeEl('td', '', String(row.lost)),
        makeEl('td', '', String(row.goalsFor)),
        makeEl('td', '', String(row.goalsAgainst)),
        makeEl('td', '', row.goalDifference > 0 ? `+${row.goalDifference}` : String(row.goalDifference)),
        makeEl('td', 'league-points', String(row.points)),
      );
      tbody.append(tr);
    });
    table.append(tbody);
    wrap.append(table);

    const layout = makeEl('div', 'league-table-layout');
    const main = makeEl('div', 'league-table-main');
    main.append(wrap);
    main.append(makeEl('h3', 'league-results-title', `${view.round}. Hafta sonuçları`));
    const results = makeEl('div', 'league-results');
    for (const fixture of view.results) {
      const home = getTeam(league, fixture.homeId);
      const away = getTeam(league, fixture.awayId);
      const row = makeEl('div', 'league-result');
      if (fixture.homeId === PLAYER_TEAM_ID || fixture.awayId === PLAYER_TEAM_ID) {
        row.classList.add('is-player');
      }
      row.append(
        makeEl('span', 'league-result-team', home?.name || '?'),
        makeEl('strong', 'league-result-score', fixture.played ? `${fixture.homeGoals} \u2013 ${fixture.awayGoals}` : '\u2013'),
        makeEl('span', 'league-result-team is-away', away?.name || '?'),
      );
      if (fixture.simulated) row.append(makeEl('span', 'league-result-sim', 'otomatik'));
      results.append(row);
    }
    main.append(results);

    const actions = makeEl('div', 'button-row league-actions league-table-actions');
    const nextLabel =
      league.stage === LEAGUE_STAGES.LEAGUE
        ? 'Sonraki Hafta'
        : league.stage === LEAGUE_STAGES.PODIUM
          ? 'Podyum'
          : 'Yarı Finaller';
    actions.append(leagueActionButton(nextLabel, 'next', true));
    if (view.allowSimulate) actions.append(leagueActionButton('Kalanı Simüle Et', 'simulate'));
    actions.append(leagueActionButton('Ana Menü', 'menu'));

    const side = makeEl('div', 'league-table-side');
    side.append(actions);
    layout.append(main, side);
    card.append(layout);
    return card;
  }

  function bracketMatch(match, label, league, nextMatchId) {
    const box = makeEl('div', 'bracket-match');
    if (match && match.id === nextMatchId) box.classList.add('is-next');
    box.append(makeEl('div', 'bracket-match-label', label));
    const rows = [
      [match?.homeId, match?.homeGoals],
      [match?.awayId, match?.awayGoals],
    ];
    for (const [teamId, goals] of rows) {
      const team = teamId ? getTeam(league, teamId) : null;
      const winner = Boolean(match?.winnerId && teamId === match.winnerId);
      const row = makeEl('div', 'bracket-team');
      if (winner) row.classList.add('is-winner');
      row.append(
        leagueAvatar(team),
        makeEl('span', 'bracket-team-name', team?.name || '?'),
        makeEl('span', 'bracket-team-meta', team ? teamMeta(team) : ''),
        makeEl('span', 'bracket-team-score', match?.played ? String(goals ?? 0) : '\u2013'),
      );
      box.append(row);
    }
    if (match?.penalties) {
      box.append(
        makeEl(
          'div',
          'bracket-pens',
          `Penaltılar ${match.penalties.home} \u2013 ${match.penalties.away}`,
        ),
      );
    }
    return box;
  }

  function renderBracket(view) {
    const league = view.league;
    const bracket = league.bracket || {};
    const next = getNextPlayerMatch(league);
    const nextMatchId = next?.match?.id || null;
    const card = makeEl('div', 'card league-card league-bracket-card');
    card.append(
      makeEl('p', 'eyebrow', 'Eleme turu'),
      makeEl('h2', '', league.stage === LEAGUE_STAGES.FINALS ? 'Finaller' : 'Yarı finaller'),
    );
    const grid = makeEl('div', 'league-bracket');
    const semiColumn = makeEl('div', 'bracket-column');
    semiColumn.append(makeEl('h3', 'bracket-title', 'Yarı finaller'));
    (bracket.semiFinals || []).forEach((match, index) => {
      semiColumn.append(bracketMatch(match, `Yarı final ${index + 1}`, league, nextMatchId));
    });
    const finalColumn = makeEl('div', 'bracket-column');
    finalColumn.append(makeEl('h3', 'bracket-title', 'Final'));
    finalColumn.append(bracketMatch(bracket.final, 'Final', league, nextMatchId));
    finalColumn.append(makeEl('h3', 'bracket-title', 'Üçüncülük maçı'));
    finalColumn.append(bracketMatch(bracket.thirdPlace, 'Üçüncülük maçı', league, nextMatchId));
    grid.append(semiColumn, finalColumn);
    card.append(grid);
    if (view.note) card.append(makeEl('p', 'menu-note league-note', view.note));
    const actions = makeEl('div', 'button-row league-actions');
    if (next) actions.append(leagueActionButton('Maçı Oyna', 'play', true));
    if (view.allowSimulate) actions.append(leagueActionButton('Kalanı Simüle Et', 'simulate'));
    actions.append(leagueActionButton('Ana Menü', 'menu'));
    card.append(actions);
    return card;
  }

  function renderPenalties(view) {
    const league = view.league;
    const match = view.match;
    const home = getTeam(league, match.homeId);
    const away = getTeam(league, match.awayId);
    const winner = getTeam(league, match.winnerId);
    const penalties = match.penalties || { home: 0, away: 0 };
    const card = makeEl('div', 'card league-card');
    card.append(
      makeEl('p', 'eyebrow', 'Penaltı atışları'),
      makeEl('h2', '', `${home?.name || 'Ev'} - ${away?.name || 'Dep'}`),
      makeEl('p', 'score-line league-penalty-score', `${penalties.home} \u2013 ${penalties.away}`),
    );
    const fixture = makeEl('div', 'league-fixture league-penalty-teams');
    fixture.append(
      teamPanel(home, 'Ev', penalties.home),
      makeEl('div', 'league-vs', 'PEN'),
      teamPanel(away, 'Dep', penalties.away),
    );
    card.append(fixture);
    card.append(
      makeEl(
        'p',
        'menu-note league-note',
        `Altın golden sonra eşitlik bozulmadı; penaltılarda ${winner?.name || 'kazanan'} kazandı.`,
      ),
    );
    const actions = makeEl('div', 'button-row league-actions');
    actions.append(leagueActionButton('Devam Et', 'penalty-continue', true));
    card.append(actions);
    return card;
  }

  function renderPodium(view) {
    const league = view.league;
    const podium = league.podium || {};
    const card = makeEl('div', 'card league-card');
    card.append(
      makeEl('p', 'eyebrow', 'Sezon tamamlandı'),
      makeEl('h2', '', 'Podyum'),
    );
    const list = makeEl('div', 'league-podium');
    const places = [
      ['first', '1.'],
      ['second', '2.'],
      ['third', '3.'],
      ['fourth', '4.'],
    ];
    for (const [key, label] of places) {
      const team = getTeam(league, podium[key]);
      const row = makeEl('div', `league-podium-row place-${key}`);
      if (team?.isPlayer) row.classList.add('is-player');
      row.append(
        makeEl('span', 'league-place', label),
        leagueAvatar(team),
        makeEl('strong', 'league-team-name', team?.name || '\u2014'),
        makeEl('span', 'league-team-meta', teamMeta(team)),
      );
      list.append(row);
    }
    card.append(list);
    const actions = makeEl('div', 'button-row league-actions');
    actions.append(
      leagueActionButton('Yeni Lig', 'podium-new', true),
      leagueActionButton('Ana Menü', 'podium-menu'),
    );
    card.append(actions);
    return card;
  }

  function renderConfirm() {
    const card = makeEl('div', 'card card-small');
    card.append(
      makeEl('p', 'eyebrow', 'Lig'),
      makeEl('h2', '', 'Yeni lig başlatılsın mı?'),
      makeEl('p', 'lede', 'Mevcut lig ilerlemen kaybolacak.'),
    );
    const actions = makeEl('div', 'button-row');
    actions.append(
      leagueActionButton('Yeni Lig Başlat', 'confirm-new', true),
      leagueActionButton('İptal', 'cancel-new'),
    );
    card.append(actions);
    return card;
  }

  function renderLeague(view) {
    let card = null;
    switch (view.kind) {
      case 'fixture':
        card = renderFixture(view);
        break;
      case 'table':
        card = renderTable(view);
        break;
      case 'bracket':
        card = renderBracket(view);
        break;
      case 'penalties':
        card = renderPenalties(view);
        break;
      case 'podium':
        card = renderPodium(view);
        break;
      case 'confirm':
        card = renderConfirm(view);
        break;
      default:
        card = makeEl('div', 'card card-small');
        card.append(makeEl('h2', '', 'Lig'));
        break;
    }
    clearNode(leagueViewEl);
    leagueViewEl.append(card);
    if (!screens.league.hidden) {
      const primary = leagueViewEl.querySelector('.btn-primary');
      if (primary) primary.focus({ preventScroll: true });
    }
  }

  function setLeague(view) {
    renderLeague(view);
  }

  function setLeagueMenu({ hasSave = false, progress = '' } = {}) {
    leagueBtn.textContent = hasSave ? 'Lige devam et' : 'Lig';
    leagueNewBtn.hidden = !hasSave;
    leagueNote.hidden = !hasSave || !progress;
    leagueNote.textContent = hasSave ? progress : '';
  }

  function setSound(muted = false) {
    for (const button of soundToggleButtons) {
      button.textContent = muted ? 'Ses Kapalı' : 'Ses Açık';
      button.setAttribute('aria-pressed', String(muted));
      button.setAttribute('aria-label', muted ? 'Sesi aç' : 'Sesi kapat');
      button.classList.toggle('is-muted', muted);
    }
  }

  function setScreen(name, state, meta = {}) {
    for (const [key, element] of Object.entries(screens)) {
      element.hidden = key !== name;
    }
    gameHudButtons.hidden = name !== null;
    if (gameHudButtons.hidden && gameHudButtons.contains(document.activeElement)) {
      document.activeElement.blur();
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
      rematchBtn.hidden = false;
      endContinueBtn.hidden = true;
      if (meta.league) {
        const score = state.score || [0, 0];
        const level = score[0] === score[1];
        const opponent = meta.leagueOpponent || 'Rakip';
        endTitle.textContent =
          score[0] > score[1] ? 'Kazandın' : level ? 'Berabere' : `${opponent} kazandı`;
        endNote.textContent = meta.leagueNote || 'Lig';
        endNote.classList.toggle('is-golden', Boolean(state.goldenGoal));
        endScore.textContent = `${score[0]} \u2013 ${score[1]}`;
        rematchBtn.hidden = true;
        endContinueBtn.hidden = false;
        endContinueBtn.textContent = meta.leagueKnockout && level ? 'Penaltılar' : 'Devam Et';
        setRematchState();
        endContinueBtn.focus({ preventScroll: true });
        return;
      }
      const humanWon = state.mode === 'bot' && state.winner === 0;
      if (state.mode === 'online') {
        const localIndex = meta.localIndex ?? 0;
        endTitle.textContent =
          state.winner === null
            ? 'Berabere'
            : state.winner === localIndex
              ? 'Kazandın'
              : 'Rakip kazandı';
      } else {
        endTitle.textContent =
          state.winner === null
            ? 'Berabere'
            : state.mode === 'bot'
              ? humanWon
                ? 'Kazandın'
                : 'Bot kazandı'
              : `${state.winner + 1}. Oyuncu kazandı`;
      }

      const label = state.goldenGoal ? 'Altın gol' : 'Maç sonu';
      const level =
        state.mode === 'bot' && state.botDifficulty
          ? `${tierName(state.botDifficulty)} bot`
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
      pauseTitle.textContent = byHost ? 'Sunucu duraklattı' : 'Duraklatıldı';
      pauseNote.textContent = byHost
        ? 'Sunucu ayrıldı veya uygulamayı arka plana aldı. Sunucu dönüp Devam Et\'e bastığında maç sürer.'
        : 'Esc ile duraklatabilirsin. Pencere odağı kaybolduğunda maç ayrıca duraklar.';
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
    if (name === 'league') {
      const primary = leagueViewEl.querySelector('.btn-primary');
      if (primary) primary.focus({ preventScroll: true });
    }
    if (name === 'tournament') {
      const target = tournamentViewEl.querySelector('input, .btn-primary, button');
      if (target) target.focus({ preventScroll: true });
    }
    if (name === 'pause') {
      resumeBtn.focus({ preventScroll: true });
    }
  }

  return {
    setScreen,
    setSound,
    setDevice,
    setHeads,
    setMaps,
    setOnline,
    setOnlineHud,
    setJoinError,
    setJoinValue,
    setTournament,
    setTournamentBanner,
    setTournamentF3,
    setRematchState,
    setLeague,
    setLeagueMenu,
    selectDifficulty,
    selectMatchSeconds,
    getDifficulty: () => difficulty,
  };
}
