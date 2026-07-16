# Decisions

Running log of project decisions. Newest at the bottom. Open questions live at the end.

## 2026-07-16 — Vanilla JS, no DC runtime

The prototype (`Web Tamagotchi Clone Project/`) runs on the DC runtime (`support.js`),
which pulls React from unpkg at runtime. The real implementation is plain HTML/CSS/JS
(`index.html`, `style.css`, `app.js` at repo root) — no framework, no CDN scripts,
no build step. Google Fonts stays (it's a static site, not an offline app).
The prototype folder is kept as-is for reference.

## 2026-07-16 — Single simulation core

Live ticking and offline catch-up share one function (`stepSim(pet, dt, now, offline)`).
The prototype duplicated the logic in `tick()` and `simulateAway()` in slightly
divergent forms; every future mechanic (locations, illness, traits) must decay/apply
in both paths, so they are now the same path. Offline differences are flags, not
separate code: 25% decay rate, loneliness off, no chatter/log messages (events are
tallied into the away summary instead).

Side effect of unification: broken-heart death can no longer fire offline (it requires
loneliness, which is offline-off). The prototype was inconsistent about this; now it's
deliberate — pets don't die of loneliness while you're away, only of neglect.

## 2026-07-16 — Decay slowed 10× from prototype

Target play pattern is a blobby that lives days-to-weeks with a couple of check-ins a
day, not a desk toy that dies over lunch. Rates are 10× slower than the prototype
(which was already 2× slower than terminal MLPetV2):

| | terminal | prototype | now (per second) | full→empty (live) | full→empty (away @25%) |
|---|---|---|---|---|---|
| hunger | 0.03 | 0.015 | **0.0015** | ~18.5h | ~3 days |
| energy | 0.02 | 0.01 | **0.001** | ~28h (auto-sleep covers it) | ~4.6 days |
| fun | 0.05 | 0.025 | **0.0025** | ~11h (~5.5h lonely) | ~46h |

Temperature-extreme decay penalties scaled down 10× with them (0.075 → 0.0075) so
temp stays a nuisance, not a stat-dominating drain. Temp drift toward 50 stays at
0.1/s — homeostasis being fast is fine. Action effects, activity durations (30s
sleep / 20s play), thresholds, and death conditions are unchanged from the prototype.

Future illness/major-modifier states are the intended mechanism for temporarily
cranking decay back up.

## 2026-07-16 — Hidden tab counts as "away"

With multi-day pets, a tab left open in the background overnight would decay at full
live rate while a closed tab decays at 25% — backwards. Ticking pauses while
`document.hidden`; on return, the normal offline catch-up runs (away-rate decay,
away summary in the log). Absences under 2 minutes are ignored, same as the
away-sim threshold.

## 2026-07-16 — Parity fix: sleep interrupt requires energy > 0

Terminal MLPetV2 only grants interrupted-sleep partial energy when `energy > 0`;
the prototype dropped that check. Restored.

## 2026-07-16 — Persistence keys unchanged

`localStorage['mlpet.state']` and `localStorage['mlpet.graveyard']`, same shapes as
the prototype — an existing prototype pet carries over to the new page.

## 2026-07-16 — Dev tweaks via URL params

The DC props panel is gone, so: `?sim=N` (1–600× decay multiplier; activity timers
and loneliness stay real-time, same as prototype) and `?quiet=1` (mute chatter).

## 2026-07-16 — MLBabel scope (deferred, not started)

Babel will NOT integrate with commands/stats initially. The plan: the user gets a
text input and *speaks* to the blobby instead of (or alongside) petting; the blobby
consumes what it's told and dreams replies back — actual stochastic parroting, per
MLSwarm's napkin norns. Stat/mood coupling (e.g. entropy tied to mood) is a
maybe-later, to be decided when the feature is built. Port note: don't port
`_dimensional_fold` verbatim from `MLBabel_Experimental.py` — it has a missing-parens
bug (`return self._deep_scramble`) on the <3-fragments path.

## Open questions

- **Loneliness window** — 15 min without interaction is prototype-era tuning; at
  multi-day cadence the blobby is "lonely" at nearly every check-in (arguably
  charming, arguably nagging). Revisit alongside timing feel.
- **Feature order after this** (from planning discussion): food choices → locations
  → traits/illness → babel talk. Locations = background + decay modifiers; traits
  permanent, illness temporary, both as rate-modifier states on the shared sim core.
- **Away rate** — 25% inherited from prototype. With 10× slower base decay, is the
  extra 4× away discount still wanted, or should away ≈ live now?
