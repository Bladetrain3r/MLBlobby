/* MLBlobby UI — DOM wiring, actions, log, modals, and the live tick.
   Simulation lives in sim.js (window.MLSim), blob rendering in blob.js
   (window.MLBlob). Mechanics per design.md + decisions.md. */
(() => {
'use strict';

const { PALETTE, GAMES, FOODS, DEAD_COLOR, TUNING,
        loadPet, savePet, loadGraveyard,
        isLonely, mood, stepSim, simulateAway,
        gameLine, deathMsg, statusLine } = window.MLSim;

// ===== Dev tweaks (?sim=N multiplies decay 1-600x, ?quiet=1 mutes chatter) =====
const params = new URLSearchParams(location.search);
const SIM_SPEED = Math.max(1, Math.min(600, Number(params.get('sim')) || 1));
const QUIET = params.get('quiet') === '1';

const LOG_COLORS = {
  positive: '#a8dcb0', food: '#f6c66a', play: '#f8a8c6', sleep: '#c3aef0',
  warn: '#f5a98f', cold: '#9cd0ee', system: '#8d80a0', away: '#c3aef0', default: '#d8cfe6',
};
const MOOD_EMOJI = { happy: '😊', content: '🙂', grumpy: '😒', miserable: '😞', dying: '🫠', lonely: '🥺', dead: '💀' };

// ===== DOM =====
const $ = (id) => document.getElementById(id);
const el = {
  moodChip: $('moodChip'), petName: $('petName'), petSub: $('petSub'), statbars: $('statbars'),
  statusPill: $('statusPill'),
  deathOverlay: $('deathOverlay'), deathTitle: $('deathTitle'), deathSub: $('deathSub'),
  deathGraveBtn: $('deathGraveBtn'), deathHatchBtn: $('deathHatchBtn'),
  logLines: $('logLines'), actionList: $('actionList'),
  graveBtn: $('graveBtn'), releaseBtn: $('releaseBtn'),
  hatchOverlay: $('hatchOverlay'), nameInput: $('nameInput'), hatchBtn: $('hatchBtn'),
  graveOverlay: $('graveOverlay'), graveCloseBtn: $('graveCloseBtn'),
  graveSubtitle: $('graveSubtitle'), graveList: $('graveList'),
};

// ===== Log =====
function addLog(msg, color) {
  const d = new Date();
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const line = document.createElement('div');
  const t = document.createElement('span');
  t.className = 'log-time';
  t.textContent = time + ' ';
  const m = document.createElement('span');
  m.style.color = color || LOG_COLORS.default;
  m.textContent = msg;
  line.append(t, m);
  el.logLines.appendChild(line);
  while (el.logLines.children.length > TUNING.logMaxLines) el.logLines.removeChild(el.logLines.firstChild);
  el.logLines.scrollTop = el.logLines.scrollHeight;
}

function logEvents(evs, pet) {
  for (const e of evs) {
    switch (e.kind) {
      case 'hot': addLog(`🥵 ${pet.name} is panting from the heat!`, LOG_COLORS.warn); break;
      case 'cold': addLog(`🥶 ${pet.name} is shivering!`, LOG_COLORS.cold); break;
      case 'wokeRested': addLog(`😊 ${pet.name} wakes up refreshed!`, LOG_COLORS.positive); break;
      case 'playDone': addLog(`🎮 ${pet.name} had a great time playing!`, LOG_COLORS.play); break;
      case 'autoSleep': addLog(`😴 ${pet.name} yawns and curls up to sleep…`, LOG_COLORS.sleep); break;
      case 'autoPlay': addLog(`${pet.name} ${gameLine(pet.favorite)} (their favorite!)`, LOG_COLORS.play); break;
      case 'death': addLog(deathMsg(pet.name, e.cause), LOG_COLORS.warn); break;
    }
  }
}

// ===== Actions =====
const state = { pet: null };
let lastChatter = Date.now();

function touch(pet, now) { pet.lastInteraction = now; }

function wake(pet, now) {
  if (!pet.sleeping) return;
  const elapsed = (now - pet.sleepStart) / 1000;
  if (elapsed > TUNING.sleepInterruptMinS && pet.energy > 0) {
    pet.sleeping = false;
    pet.energy = Math.min(100, pet.energy + elapsed * 0.5);
    addLog(`😫 ${pet.name}'s sleep was interrupted!`, LOG_COLORS.warn);
  }
}

function act(fn) {
  const pet = state.pet;
  if (!pet || !pet.alive) return;
  fn(pet, Date.now());
  savePet(pet);
  render();
}

// Overeating only applies to foods that actually fill (the treat spoils the
// appetite instead, so it's safe — even useful — on a stuffed blobby).
const feedCmd = (food) => act((p, now) => {
  wake(p, now); touch(p, now);
  if (food.hunger > 0 && p.hunger >= TUNING.vomitAt) {
    p.hunger = Math.max(0, p.hunger - 30); p.fun = Math.max(0, p.fun - 20); p.energy = Math.max(0, p.energy - 10);
    addLog(`🤢 ${p.name} overeats and throws up!`, LOG_COLORS.warn);
    return;
  }
  p.hunger = Math.min(100, Math.max(0, p.hunger + food.hunger));
  p.fun = Math.min(100, Math.max(0, p.fun + food.fun));
  p.energy = Math.min(100, Math.max(0, p.energy + food.energy));
  addLog(food.line(p.name), LOG_COLORS.food);
});

const playCmd = () => act((p, now) => {
  touch(p, now);
  if (p.sleeping) { wake(p, now); return; }
  if (p.energy < TUNING.tooTiredToPlay) { addLog(`${p.name} is too tired to play.`, LOG_COLORS.system); return; }
  if (!p.playing) {
    p.playing = true; p.playStart = now;
    p.playGame = GAMES[Math.floor(Math.random() * GAMES.length)];
    addLog(`${p.name} ${gameLine(p.playGame)}`, LOG_COLORS.play);
  }
});

const sleepCmd = () => act((p, now) => {
  touch(p, now);
  if (!p.sleeping) {
    p.sleeping = true; p.sleepStart = now;
    addLog(`😴 ${p.name} settles down for a nap…`, LOG_COLORS.sleep);
  }
});

const petCmd = () => act((p, now) => {
  touch(p, now);
  p.fun = Math.min(100, p.fun + TUNING.petFunGain);
  addLog(`💝 ${p.name} loves the attention!`, LOG_COLORS.play);
});

const warmCmd = () => act((p, now) => {
  touch(p, now);
  p.temp = Math.min(100, p.temp + TUNING.warmCoolBy);
  addLog(`🔥 ${p.name} warms up.`, LOG_COLORS.warn);
});

const coolCmd = () => act((p, now) => {
  touch(p, now);
  p.temp = Math.max(0, p.temp - TUNING.warmCoolBy);
  addLog(`❄️ ${p.name} cools down.`, LOG_COLORS.cold);
});

const ACTIONS = [
  { label: 'Feed', desc: 'choose a meal', emoji: '🍔', bg: '#fdeecd',
    submenu: FOODS.map((f) => ({ label: f.label, desc: f.desc, emoji: f.emoji, onClick: () => feedCmd(f) })),
    disabled: (p) => !p || !p.alive },
  { label: 'Play', desc: '+fun, tires them out', emoji: '🎾', bg: '#fbdce9', onClick: playCmd, disabled: (p) => !p || !p.alive || p.playing },
  { label: 'Sleep', desc: '30s nap, +energy', emoji: '🌙', bg: '#e8def8', onClick: sleepCmd, disabled: (p) => !p || !p.alive || p.sleeping },
  { label: 'Pet', desc: '+fun, cures loneliness', emoji: '💝', bg: '#fbdce9', onClick: petCmd, disabled: (p) => !p || !p.alive },
  { label: 'Warm', desc: '+20 temp', emoji: '🔥', bg: '#fde3d5', onClick: warmCmd, disabled: (p) => !p || !p.alive },
  { label: 'Cool', desc: '−20 temp', emoji: '❄️', bg: '#d9ecf8', onClick: coolCmd, disabled: (p) => !p || !p.alive },
];

// ===== Sidebar / statbars construction =====
const STAT_DEFS = [
  { key: 'hunger', label: 'Hunger', color: () => '#f6c66a' },
  { key: 'energy', label: 'Energy', color: () => '#c3aef0' },
  { key: 'fun', label: 'Fun', color: () => '#f8a8c6' },
  { key: 'temp', label: 'Temp', color: (p) => (p.temp > 70 ? '#f5a98f' : p.temp < 30 ? '#9cd0ee' : '#b9d6a8') },
];
const statRefs = [];
const actionRefs = [];

function buildStatbars() {
  for (const def of STAT_DEFS) {
    const bar = document.createElement('div');
    bar.className = 'statbar';
    const labels = document.createElement('div');
    labels.className = 'statbar-labels';
    const name = document.createElement('span');
    name.textContent = def.label;
    const txt = document.createElement('span');
    txt.className = 'statbar-txt';
    labels.append(name, txt);
    const track = document.createElement('div');
    track.className = 'statbar-track';
    const fill = document.createElement('div');
    fill.className = 'statbar-fill';
    const stripes = document.createElement('div');
    stripes.className = 'statbar-stripes';
    track.append(fill, stripes);
    bar.append(labels, track);
    el.statbars.appendChild(bar);
    statRefs.push({ def, fill, txt });
  }
}

function actionButton(a, small) {
  const btn = document.createElement('button');
  btn.className = small ? 'action-btn sub-btn' : 'action-btn';
  const icon = document.createElement('span');
  icon.className = 'action-icon';
  if (a.bg) icon.style.background = a.bg;
  icon.textContent = a.emoji;
  const text = document.createElement('span');
  text.className = 'action-text';
  const label = document.createElement('span');
  label.className = 'action-label';
  label.textContent = a.label;
  const desc = document.createElement('span');
  desc.className = 'action-desc';
  desc.textContent = a.desc;
  text.append(label, desc);
  btn.append(icon, text);
  return btn;
}

function buildActions() {
  for (const a of ACTIONS) {
    const btn = actionButton(a, false);
    el.actionList.appendChild(btn);
    let submenu = null;
    if (a.submenu) {
      submenu = document.createElement('div');
      submenu.className = 'submenu';
      submenu.hidden = true;
      for (const sub of a.submenu) {
        const subBtn = actionButton(sub, true);
        subBtn.addEventListener('click', () => { sub.onClick(); submenu.hidden = true; });
        submenu.appendChild(subBtn);
      }
      el.actionList.appendChild(submenu);
      btn.addEventListener('click', () => { submenu.hidden = !submenu.hidden; });
    } else {
      btn.addEventListener('click', a.onClick);
    }
    actionRefs.push({ def: a, btn, submenu });
  }
}

// ===== Render =====
function ageLabel(pet, now) {
  const ms = now - pet.birth;
  const d = Math.floor(ms / 86400000), h = Math.floor((ms % 86400000) / 3600000), m = Math.floor((ms % 3600000) / 60000);
  return d > 0 ? `${d}d ${h}h old` : h > 0 ? `${h}h ${m}m old` : `${m}m old`;
}

function render() {
  const pet = state.pet;
  const now = Date.now();
  const alive = !!pet && pet.alive;
  const md = pet ? mood(pet, now) : 'content';
  const lonely = pet ? isLonely(pet, now) : false;
  const sleeping = alive && pet.sleeping;
  const playing = alive && pet.playing;

  el.petName.textContent = pet ? pet.name : '…';
  el.petSub.textContent = pet ? `${lonely && alive ? 'feeling lonely' : md} · ${ageLabel(pet, now)}` : 'waiting to hatch';
  el.moodChip.textContent = pet ? MOOD_EMOJI[lonely && alive ? 'lonely' : md] : '🥚';
  el.moodChip.style.background = alive ? '#fdeef4' : '#efe9f2';

  for (const { def, fill, txt } of statRefs) {
    const v = pet ? pet[def.key] : 0;
    fill.style.width = `${v}%`;
    fill.style.background = pet ? def.color(pet) : '#f1eae2';
    txt.textContent = pet ? `${Math.round(v)}%` : '–';
  }

  window.MLBlob.render({ pet, alive, mood: md, lonely, sleeping, playing });

  el.statusPill.textContent = pet ? statusLine(pet, now) : 'A new friend is on the way…';

  el.deathOverlay.hidden = !(pet && !alive);
  if (pet && !alive) {
    el.deathTitle.textContent = `${pet.name} has passed away`;
    el.deathSub.textContent = `Cause: ${pet.cause || ''} · lived ${ageLabel(pet, now)}`;
  }

  for (const { def, btn, submenu } of actionRefs) {
    const dis = def.disabled(pet);
    btn.disabled = dis;
    if (submenu && dis) submenu.hidden = true;
  }
  el.graveBtn.textContent = `🪦 Graveyard (${loadGraveyard().length})`;
}

// ===== Graveyard modal =====
function openGrave() {
  const graves = loadGraveyard().slice().reverse();
  el.graveSubtitle.textContent = graves.length
    ? `${graves.length} pet${graves.length !== 1 ? 's' : ''} remembered`
    : 'may they rest in pastel peace';
  el.graveList.textContent = '';
  if (!graves.length) {
    const empty = document.createElement('div');
    empty.className = 'grave-empty';
    empty.innerHTML = 'No pets have died yet.<br>Take good care of your current one!';
    el.graveList.appendChild(empty);
  }
  for (const g of graves) {
    const row = document.createElement('div');
    row.className = 'grave-row';
    const dot = document.createElement('div');
    dot.className = 'grave-dot';
    dot.style.background = g.color || DEAD_COLOR;
    const info = document.createElement('div');
    info.className = 'grave-info';
    const name = document.createElement('div');
    name.className = 'grave-name';
    name.textContent = g.name;
    const detail = document.createElement('div');
    detail.className = 'grave-detail';
    detail.textContent = `loved ${g.favorite} · lived ${g.lived_days} day${g.lived_days !== 1 ? 's' : ''}`;
    info.append(name, detail);
    const cause = document.createElement('div');
    cause.className = 'grave-cause';
    cause.textContent = g.cause;
    row.append(dot, info, cause);
    el.graveList.appendChild(row);
  }
  el.graveOverlay.hidden = false;
}

// ===== Hatch / release =====
function hatchPet() {
  const name = (el.nameInput.value || 'Blob').trim() || 'Blob';
  const now = Date.now();
  const pet = {
    name,
    color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
    favorite: GAMES[Math.floor(Math.random() * GAMES.length)],
    hunger: 50, energy: 50, fun: 50, temp: 50, alive: true, cause: null,
    sleeping: false, playing: false, sleepStart: 0, playStart: 0, playGame: null,
    birth: now, lastUpdate: now, lastInteraction: now,
  };
  savePet(pet);
  state.pet = pet;
  el.hatchOverlay.hidden = true;
  addLog(`🐣 ${name} is born! They love playing ${pet.favorite}.`, LOG_COLORS.positive);
  render();
}

function releasePet() {
  const pet = state.pet;
  if (!pet) return;
  if (window.confirm(`Really release ${pet.name}? This can't be undone.`)) {
    try { localStorage.removeItem('mlpet.state'); } catch (e) {}
    state.pet = null;
    addLog(`${pet.name} has been released. 👋`, LOG_COLORS.system);
    el.nameInput.value = '';
    el.hatchOverlay.hidden = false;
    el.nameInput.focus();
    render();
  }
}

// ===== Live tick =====
function tick() {
  // A hidden tab is "away": don't tick, let catch-up handle it on return (decisions.md)
  if (document.hidden) return;
  const pet = state.pet;
  if (!pet || !pet.alive) { render(); return; }
  const now = Date.now();
  const evs = stepSim(pet, 1 * SIM_SPEED, now, false);
  logEvents(evs, pet);
  if (!QUIET && pet.alive && !pet.sleeping && !pet.playing
      && Math.random() < TUNING.chatterPerTick && now - lastChatter > TUNING.chatterGapMs) {
    addLog(`💭 ${statusLine(pet, now)}`, LOG_COLORS.system);
    lastChatter = now;
  }
  savePet(pet);
  render();
}

function catchUp(announce) {
  const pet = state.pet;
  if (!pet) return;
  const wasAlive = pet.alive;
  const away = simulateAway(pet);
  if (away && announce) addLog(away, LOG_COLORS.away);
  if (wasAlive && !pet.alive) addLog(`${pet.name} passed away while you were gone… (${pet.cause})`, LOG_COLORS.warn);
  render();
}

// ===== Init =====
buildStatbars();
buildActions();

el.graveBtn.addEventListener('click', openGrave);
el.deathGraveBtn.addEventListener('click', openGrave);
el.graveCloseBtn.addEventListener('click', () => { el.graveOverlay.hidden = true; });
el.graveOverlay.addEventListener('click', (e) => { if (e.target === el.graveOverlay) el.graveOverlay.hidden = true; });
el.releaseBtn.addEventListener('click', releasePet);
el.hatchBtn.addEventListener('click', hatchPet);
el.nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') hatchPet(); });
el.deathHatchBtn.addEventListener('click', () => { el.nameInput.value = ''; el.hatchOverlay.hidden = false; el.nameInput.focus(); });

document.addEventListener('visibilitychange', () => { if (!document.hidden) catchUp(true); });

state.pet = loadPet();
if (state.pet) {
  const pet = state.pet;
  const away = simulateAway(pet);
  addLog(`welcome back! ${pet.name} missed you.`, LOG_COLORS.positive);
  if (away) addLog(away, LOG_COLORS.away);
  if (!pet.alive) addLog(`${pet.name} passed away while you were gone… (${pet.cause})`, LOG_COLORS.warn);
} else {
  el.hatchOverlay.hidden = false;
  el.nameInput.focus();
}
render();
setInterval(tick, 1000);

})();
