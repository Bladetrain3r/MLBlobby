/* MLBlobby — vanilla JS implementation. Mechanics per design.md + decisions.md.
   One simulation core (stepSim) drives both the live tick and offline catch-up. */
(() => {
'use strict';

// ===== Dev tweaks (?sim=N multiplies decay 1-600x, ?quiet=1 mutes chatter) =====
const params = new URLSearchParams(location.search);
const SIM_SPEED = Math.max(1, Math.min(600, Number(params.get('sim')) || 1));
const QUIET = params.get('quiet') === '1';

const PALETTE = ['#f8a8c6', '#9cd0ee', '#a8dcb0', '#f6c66a', '#c3aef0', '#f5a98f', '#8fd9d0'];
const GAMES = ['fetch', 'puzzle', 'chase'];
const DEAD_COLOR = '#c9c2cf';
const LOG_COLORS = {
  positive: '#a8dcb0', food: '#f6c66a', play: '#f8a8c6', sleep: '#c3aef0',
  warn: '#f5a98f', cold: '#9cd0ee', system: '#8d80a0', away: '#c3aef0', default: '#d8cfe6',
};
const MOOD_EMOJI = { happy: '😊', content: '🙂', grumpy: '😒', miserable: '😞', dying: '🫠', lonely: '🥺', dead: '💀' };

// All timing/balance numbers live here. Decay is 10x slower than the prototype
// (20x slower than terminal MLPetV2) — target lifespan is days-to-weeks (decisions.md).
const TUNING = {
  decay: { hunger: 0.0015, energy: 0.001, fun: 0.0025 }, // per second
  tempExtra: 0.0075,          // added decay while temp >70 (energy) or <30 (hunger)
  tempDrift: 0.1,             // per second toward 50
  lonelyAfterMs: 15 * 60 * 1000,
  sleepMs: 30_000, sleepEnergyGain: 40, sleepCoolBy: 5, sleepMinTemp: 30, sleepInterruptMinS: 5,
  playMs: 20_000, playFunGain: 30, playEnergyCost: 15, playHungerCost: 10, playWarmBy: 5, playMaxTemp: 80,
  feedHungerGain: 30, feedEnergyGain: 10, vomitAt: 90,
  petFunGain: 10, warmCoolBy: 20,
  autoSleepBelow: 15, autoPlayFunBelow: 20, autoPlayEnergyAbove: 30, tooTiredToPlay: 10,
  awayRate: 0.25, awayMinMs: 120_000, awayChunkMs: 60_000,
  brokenHeartPerS: 0.005,
  tempMsgPerS: 0.008,
  chatterPerTick: 0.02, chatterGapMs: 30_000,
  logMaxLines: 120, graveyardMax: 100,
};

// ===== Persistence (keys shared with the prototype — pets carry over) =====
function loadPet() { try { return JSON.parse(localStorage.getItem('mlpet.state') || 'null'); } catch (e) { return null; } }
function savePet(pet) { pet.lastUpdate = Date.now(); try { localStorage.setItem('mlpet.state', JSON.stringify(pet)); } catch (e) {} }
function loadGraveyard() { try { return JSON.parse(localStorage.getItem('mlpet.graveyard') || '[]'); } catch (e) { return []; } }
function saveGraveyard(g) { try { localStorage.setItem('mlpet.graveyard', JSON.stringify(g.slice(-TUNING.graveyardMax))); } catch (e) {} }

// ===== Simulation core =====
function isLonely(pet, now) { return now - pet.lastInteraction > TUNING.lonelyAfterMs; }

function mood(pet, now) {
  if (!pet.alive) return 'dead';
  if (isLonely(pet, now)) return 'lonely';
  const avg = (pet.hunger + pet.energy + pet.fun + pet.temp) / 4;
  if (avg > 70) return 'happy';
  if (avg > 50) return 'content';
  if (avg > 30) return 'grumpy';
  if (avg > 10) return 'miserable';
  return 'dying';
}

function kill(pet, cause, now) {
  pet.alive = false; pet.cause = cause; pet.sleeping = false; pet.playing = false;
  const g = loadGraveyard();
  const lived = Math.max(1, Math.floor((now - pet.birth) / 86400000));
  g.push({ name: pet.name, died: new Date(now).toISOString(), lived_days: lived, cause, favorite: pet.favorite, color: pet.color });
  saveGraveyard(g);
}

// Advance the pet by dtS seconds of stat time, with activity timers judged against
// `now` (wall clock — virtual during offline catch-up). Offline mode decays at
// awayRate, ignores loneliness, and emits no chatter events. Returns event objects;
// the live tick turns them into log lines, the away-sim tallies them.
function stepSim(pet, dtS, now, offline) {
  const ev = [];
  if (!pet.alive) return ev;

  const rate = offline ? TUNING.awayRate : 1;
  let hd = TUNING.decay.hunger, ed = TUNING.decay.energy, fd = TUNING.decay.fun;
  if (pet.temp > 70) {
    ed += TUNING.tempExtra;
    if (!offline && Math.random() < TUNING.tempMsgPerS * dtS) ev.push({ kind: 'hot' });
  } else if (pet.temp < 30) {
    hd += TUNING.tempExtra;
    if (!offline && Math.random() < TUNING.tempMsgPerS * dtS) ev.push({ kind: 'cold' });
  }
  const lonely = !offline && isLonely(pet, now);
  if (lonely) fd *= 2;

  pet.hunger = Math.max(0, pet.hunger - hd * dtS * rate);
  pet.energy = Math.max(0, pet.energy - ed * dtS * rate);
  pet.fun = Math.max(0, pet.fun - fd * dtS * rate);
  const drift = TUNING.tempDrift * dtS * rate;
  if (pet.temp > 50) pet.temp = Math.max(50, pet.temp - drift);
  else if (pet.temp < 50) pet.temp = Math.min(50, pet.temp + drift);

  // Ongoing activities finish on real-time clocks (virtual clock while offline)
  if (pet.sleeping && now - pet.sleepStart >= TUNING.sleepMs) {
    pet.sleeping = false;
    pet.energy = Math.min(100, pet.energy + TUNING.sleepEnergyGain);
    pet.temp = Math.max(TUNING.sleepMinTemp, pet.temp - TUNING.sleepCoolBy);
    ev.push({ kind: 'wokeRested' });
  }
  if (pet.playing && now - pet.playStart >= TUNING.playMs) {
    pet.playing = false;
    pet.fun = Math.min(100, pet.fun + TUNING.playFunGain);
    pet.energy = Math.max(0, pet.energy - TUNING.playEnergyCost);
    pet.hunger = Math.max(0, pet.hunger - TUNING.playHungerCost);
    pet.temp = Math.min(TUNING.playMaxTemp, pet.temp + TUNING.playWarmBy);
    ev.push({ kind: 'playDone' });
  }

  // Auto-actions, skipped when too depressed (fun 0 + lonely)
  if (!(pet.fun <= 0 && lonely) && !pet.sleeping && !pet.playing) {
    if (pet.energy < TUNING.autoSleepBelow) {
      pet.sleeping = true; pet.sleepStart = now;
      ev.push({ kind: 'autoSleep' });
    } else if (pet.fun < TUNING.autoPlayFunBelow && pet.energy > TUNING.autoPlayEnergyAbove) {
      pet.playing = true; pet.playStart = now; pet.playGame = pet.favorite;
      ev.push({ kind: 'autoPlay' });
    }
  }

  let cause = null;
  if (pet.hunger <= 0) cause = 'starvation';
  else if (pet.energy <= 0 && !pet.sleeping) cause = 'exhaustion';
  else if (pet.temp <= 10) cause = 'hypothermia';
  else if (pet.temp >= 90) cause = 'heatstroke';
  else if (pet.fun <= 0 && lonely && Math.random() < TUNING.brokenHeartPerS * dtS) cause = 'a broken heart';
  if (cause) { kill(pet, cause, now); ev.push({ kind: 'death', cause }); }
  return ev;
}

// Catch up a pet across time we weren't ticking (page closed OR tab hidden).
// Returns a summary string for the log, or null if the gap was too short.
function simulateAway(pet) {
  const now = Date.now();
  const awayMs = now - (pet.lastUpdate || now);
  if (awayMs < TUNING.awayMinMs || !pet.alive) return null;
  let vnow = pet.lastUpdate, slept = 0, played = 0;
  while (vnow < now && pet.alive) {
    const step = Math.min(TUNING.awayChunkMs, now - vnow);
    vnow += step;
    for (const e of stepSim(pet, step / 1000, vnow, true)) {
      if (e.kind === 'autoSleep') slept++;
      else if (e.kind === 'autoPlay') played++;
    }
  }
  pet.sleeping = false; pet.playing = false;
  savePet(pet);
  const hrs = awayMs / 3600000;
  const dur = hrs >= 1 ? `${hrs.toFixed(1)}h` : `${Math.round(awayMs / 60000)}m`;
  const extra = [];
  if (slept) extra.push(`napped ${slept}×`);
  if (played) extra.push(`played ${pet.favorite} ${played}×`);
  return `while you were away (${dur})${extra.length ? ': ' + extra.join(', ') : ', not much happened.'}`;
}

// ===== Status / flavor text =====
function gameLine(g) {
  return { fetch: '🎾 starts chasing a ball!', puzzle: '🧩 focuses on a puzzle toy!', chase: '🏃 runs around wildly!' }[g];
}

function deathMsg(name, cause) {
  return {
    'starvation': `💀 ${name} has died from starvation…`,
    'exhaustion': `💀 ${name} has died from exhaustion…`,
    'hypothermia': `💀 ${name} froze to death…`,
    'heatstroke': `💀 ${name} died of heatstroke…`,
    'a broken heart': `💔 ${name} died of loneliness…`,
  }[cause] || `💀 ${name} has died…`;
}

function statusLine(pet, now) {
  if (!pet) return '';
  if (!pet.alive) return `${pet.name} is dead. :(`;
  if (pet.sleeping) return `${pet.name} is sleeping… (${Math.max(0, Math.ceil((TUNING.sleepMs - (now - pet.sleepStart)) / 1000))}s)`;
  if (pet.playing) return `${pet.name} is playing ${pet.playGame}… (${Math.max(0, Math.ceil((TUNING.playMs - (now - pet.playStart)) / 1000))}s)`;
  const p = [];
  if (isLonely(pet, now)) p.push('lonely');
  if (pet.hunger < 20) p.push('starving'); else if (pet.hunger < 40) p.push('hungry'); else if (pet.hunger > 80) p.push('stuffed');
  if (pet.energy < 20) p.push('exhausted'); else if (pet.energy < 40) p.push('tired'); else if (pet.energy > 80) p.push('hyperactive');
  if (pet.fun < 20) p.push('bored'); else if (pet.fun > 80) p.push('ecstatic');
  if (pet.temp < 20) p.push('freezing'); else if (pet.temp > 80) p.push('overheating');
  return p.length ? `${pet.name} is ${p.join(' and ')}` : `${pet.name} is doing okay`;
}

// ===== DOM =====
const $ = (id) => document.getElementById(id);
const el = {
  moodChip: $('moodChip'), petName: $('petName'), petSub: $('petSub'), statbars: $('statbars'),
  blobAnim: $('blobAnim'), blobBody: $('blobBody'),
  cheekL: $('cheekL'), cheekR: $('cheekR'),
  eyesOpen: $('eyesOpen'), eyesSleep: $('eyesSleep'), eyesDead: $('eyesDead'),
  mouth: $('mouth'), tear: $('tear'), sweat: $('sweat'), zzz: $('zzz'), ball: $('ball'),
  statusPill: $('statusPill'),
  deathOverlay: $('deathOverlay'), deathTitle: $('deathTitle'), deathSub: $('deathSub'),
  deathGraveBtn: $('deathGraveBtn'), deathHatchBtn: $('deathHatchBtn'),
  logLines: $('logLines'), actionList: $('actionList'),
  graveBtn: $('graveBtn'), releaseBtn: $('releaseBtn'),
  hatchOverlay: $('hatchOverlay'), nameInput: $('nameInput'), hatchBtn: $('hatchBtn'),
  graveOverlay: $('graveOverlay'), graveModal: $('graveModal'), graveCloseBtn: $('graveCloseBtn'),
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

const feedCmd = () => act((p, now) => {
  wake(p, now); touch(p, now);
  if (p.hunger >= TUNING.vomitAt) {
    p.hunger = Math.max(0, p.hunger - 30); p.fun = Math.max(0, p.fun - 20); p.energy = Math.max(0, p.energy - 10);
    addLog(`🤢 ${p.name} overeats and throws up!`, LOG_COLORS.warn);
    return;
  }
  p.hunger = Math.min(100, p.hunger + TUNING.feedHungerGain);
  p.energy = Math.min(100, p.energy + TUNING.feedEnergyGain);
  addLog(`🍔 ${p.name} munches happily!`, LOG_COLORS.food);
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
  { label: 'Feed', desc: '+hunger, +energy', emoji: '🍔', bg: '#fdeecd', onClick: feedCmd, disabled: (p) => !p || !p.alive },
  { label: 'Play', desc: '+fun, tires them out', emoji: '🎾', bg: '#fbdce9', onClick: playCmd, disabled: (p) => !p || !p.alive || p.playing },
  { label: 'Sleep', desc: '30s nap, +energy', emoji: '🌙', bg: '#e8def8', onClick: sleepCmd, disabled: (p) => !p || !p.alive || p.sleeping },
  { label: 'Pet', desc: '+fun, cures loneliness', emoji: '💝', bg: '#fbdce9', onClick: petCmd, disabled: (p) => !p || !p.alive },
  { label: 'Warm', desc: '+20 temp', emoji: '🔥', bg: '#fde3d5', onClick: warmCmd, disabled: (p) => !p || !p.alive },
  { label: 'Cool', desc: '−20 temp', emoji: '❄️', bg: '#d9ecf8', onClick: coolCmd, disabled: (p) => !p || !p.alive },
];

// ===== Render =====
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

function buildActions() {
  for (const a of ACTIONS) {
    const btn = document.createElement('button');
    btn.className = 'action-btn';
    btn.addEventListener('click', a.onClick);
    const icon = document.createElement('span');
    icon.className = 'action-icon';
    icon.style.background = a.bg;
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
    el.actionList.appendChild(btn);
    actionRefs.push({ def: a, btn });
  }
}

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

  // header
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

  // blob
  const color = pet ? (alive ? pet.color : DEAD_COLOR) : '#f8a8c6';
  for (const shape of document.querySelectorAll('.blob-fill')) shape.setAttribute('fill', color);
  el.blobAnim.classList.toggle('playing', playing);
  el.blobAnim.classList.toggle('sleeping', sleeping);
  el.blobAnim.classList.toggle('dead', !!pet && !alive);
  el.blobBody.classList.toggle('shiver', alive && pet.temp < 30);

  // face
  let mouthD = 'M92,116 Q100,123 108,116'; // content: small smile
  if (pet && !alive) mouthD = 'M90,120 L110,120';
  else if (sleeping) mouthD = 'M94,118 Q100,122 106,118';
  else if (playing || md === 'happy') mouthD = 'M86,112 Q100,128 114,112';
  else if (md === 'grumpy') mouthD = 'M90,119 L110,119';
  else if (md === 'lonely' || md === 'miserable' || md === 'dying') mouthD = 'M88,123 Q100,111 112,123';
  el.mouth.setAttribute('d', mouthD);

  el.eyesOpen.classList.toggle('hide', !(pet && alive && !sleeping));
  el.eyesSleep.classList.toggle('hide', !sleeping);
  el.eyesDead.classList.toggle('hide', !(pet && !alive));
  const cheeks = alive && (md === 'happy' || playing) ? '0.7' : '0.35';
  el.cheekL.setAttribute('opacity', cheeks);
  el.cheekR.setAttribute('opacity', cheeks);
  el.tear.classList.toggle('hide', !(alive && (lonely || md === 'miserable' || md === 'dying')));
  el.sweat.classList.toggle('hide', !(alive && pet.temp > 70));
  el.zzz.classList.toggle('hide', !sleeping);
  el.ball.classList.toggle('hide', !playing);

  el.statusPill.textContent = pet ? statusLine(pet, now) : 'A new friend is on the way…';

  // death overlay
  el.deathOverlay.hidden = !(pet && !alive);
  if (pet && !alive) {
    el.deathTitle.textContent = `${pet.name} has passed away`;
    el.deathSub.textContent = `Cause: ${pet.cause || ''} · lived ${ageLabel(pet, now)}`;
  }

  for (const { def, btn } of actionRefs) btn.disabled = def.disabled(pet);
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
