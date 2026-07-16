# MLBlobby
Static page based tiny Tamagotchi clone. Vanilla HTML/CSS/JS, all persistence in `localStorage`.

Open `index.html` in a browser (or serve the repo root with any static file server) and hatch a blobby.

- `design.md` — design reference (aesthetic, layout, mechanics)
- `decisions.md` — running log of project decisions and open questions
- `MLPetV2.py` — the original terminal Tamagotchi the mechanics come from
- `Web Tamagotchi Clone Project/` — the original DC-runtime prototype, kept as reference
- `norns/` — MLBabel / napkin norn reference code for the future "talk to your blobby" feature

Dev tweaks via URL params: `?sim=N` (1–600× decay speed multiplier; activity timers stay real-time) and `?quiet=1` (mute chatter). Example: `index.html?sim=600&quiet=1` for testing deaths.
