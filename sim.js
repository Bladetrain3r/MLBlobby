/* MLBlobby simulation core — tuning, persistence, and the shared step function.
   No DOM access in this file. Exposed as window.MLSim (classic scripts, not
   modules, so index.html works over file://). */
(() => {
'use strict';

const PALETTE = ['#f8a8c6', '#9cd0ee', '#a8dcb0', '#f6c66a', '#c3aef0', '#f5a98f', '#8fd9d0'];
const GAMES = ['fetch', 'puzzle', 'chase'];
const DEAD_COLOR = '#c9c2cf';

// Foods: hunger is fullness (100 = full). The treat is empty calories — it
// spoils the appetite (−hunger) in exchange for joy (decisions.md).
const FOODS = [
  { key: 'dry', label: 'Dry food', emoji: '🥣', desc: '+40 hunger, −5 fun', hunger: 40, fun: -5, energy: 10,
    line: (n) => `🥣 ${n} crunches through a bowl of dry food.` },
  { key: 'wet', label: 'Wet food', emoji: '🍲', desc: '+25 hunger, +10 fun', hunger: 25, fun: 10, energy: 5,
    line: (n) => `🍲 ${n} slurps down the wet food happily!` },
  { key: 'treat', label: 'Treat', emoji: '🍪', desc: '−10 hunger, +15 fun', hunger: -10, fun: 15, energy: 0,
    line: (n) => `🍪 ${n} scoffs the treat — pure delight!` },
];

// All timing/balance numbers live here. Decay is 10x slower than the prototype
// (20x slower than terminal MLPetV2) — target lifespan is days-to-weeks (decisions.md).
const TUNING = {
  decay: { hunger: 0.0015, energy: 0.001, fun: 0.0025 }, // per second
  tempExtra: 0.0075,          // added decay while temp >70 (energy) or <30 (hunger)
  tempDrift: 0.1,             // per second toward 50
  lonelyAfterMs: 15 * 60 * 1000,
  sleepMs: 30_000, sleepEnergyGain: 40, sleepCoolBy: 5, sleepMinTemp: 30, sleepInterruptMinS: 5,
  playMs: 20_000, playFunGain: 30, playEnergyCost: 15, playHungerCost: 10, playWarmBy: 5, playMaxTemp: 80,
  vomitAt: 90,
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

// ===== Simulation =====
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

// ===== Flavor text =====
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

window.MLSim = {
  PALETTE, GAMES, FOODS, DEAD_COLOR, TUNING,
  loadPet, savePet, loadGraveyard, saveGraveyard,
  isLonely, mood, stepSim, simulateAway,
  gameLine, deathMsg, statusLine,
};

})();
