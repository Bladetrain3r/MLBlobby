/* MLBlobby scene rendering — everything that touches the blob SVG lives here.
   Future home of mood idle-animations and age-unlocked cosmetics (decisions.md).
   Exposed as window.MLBlob. */
(() => {
'use strict';

const $ = (id) => document.getElementById(id);
const el = {
  blobAnim: $('blobAnim'), blobBody: $('blobBody'),
  cheekL: $('cheekL'), cheekR: $('cheekR'),
  eyesOpen: $('eyesOpen'), eyesSleep: $('eyesSleep'), eyesDead: $('eyesDead'),
  mouth: $('mouth'), tear: $('tear'), sweat: $('sweat'), zzz: $('zzz'), ball: $('ball'),
};

const MOUTHS = {
  content: 'M92,116 Q100,123 108,116',
  dead: 'M90,120 L110,120',
  sleeping: 'M94,118 Q100,122 106,118',
  bigSmile: 'M86,112 Q100,128 114,112',
  flat: 'M90,119 L110,119',
  frown: 'M88,123 Q100,111 112,123',
};

// view: { pet, alive, mood, lonely, sleeping, playing }
function render(view) {
  const { pet, alive, mood, lonely, sleeping, playing } = view;

  const color = pet ? (alive ? pet.color : window.MLSim.DEAD_COLOR) : '#f8a8c6';
  for (const shape of document.querySelectorAll('.blob-fill')) shape.setAttribute('fill', color);

  el.blobAnim.classList.toggle('playing', playing);
  el.blobAnim.classList.toggle('sleeping', sleeping);
  el.blobAnim.classList.toggle('dead', !!pet && !alive);
  el.blobBody.classList.toggle('shiver', alive && pet.temp < 30);

  let mouthD = MOUTHS.content;
  if (pet && !alive) mouthD = MOUTHS.dead;
  else if (sleeping) mouthD = MOUTHS.sleeping;
  else if (playing || mood === 'happy') mouthD = MOUTHS.bigSmile;
  else if (mood === 'grumpy') mouthD = MOUTHS.flat;
  else if (mood === 'lonely' || mood === 'miserable' || mood === 'dying') mouthD = MOUTHS.frown;
  el.mouth.setAttribute('d', mouthD);

  el.eyesOpen.classList.toggle('hide', !(pet && alive && !sleeping));
  el.eyesSleep.classList.toggle('hide', !sleeping);
  el.eyesDead.classList.toggle('hide', !(pet && !alive));

  const cheeks = alive && (mood === 'happy' || playing) ? '0.7' : '0.35';
  el.cheekL.setAttribute('opacity', cheeks);
  el.cheekR.setAttribute('opacity', cheeks);

  el.tear.classList.toggle('hide', !(alive && (lonely || mood === 'miserable' || mood === 'dying')));
  el.sweat.classList.toggle('hide', !(alive && pet.temp > 70));
  el.zzz.classList.toggle('hide', !sleeping);
  el.ball.classList.toggle('hide', !playing);
}

window.MLBlob = { render };

})();
