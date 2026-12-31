// Eñe: a living ñ. The tilde shows what the assistant is doing and the eyes
// follow whatever the person is paying attention to.

const NS = 'http://www.w3.org/2000/svg';
const TILDE = { x: 62, y: 28, width: 116, points: 30 };
const EYE_Y = 101;

// swing: height of the wave. waves: how many fit. speed: cycles per second.
const MOODS = {
  idle: { swing: 11, waves: 1, speed: 0, tilt: 0 },
  listening: { swing: 13, waves: 1, speed: 0, tilt: -4 },
  thinking: { swing: 9, waves: 1.6, speed: 1, tilt: 0 },
  speaking: { swing: 7, waves: 1.3, speed: 0.7, tilt: 0 },
  error: { swing: 2, waves: 1, speed: 0, tilt: 13 },
};

const make = (name, attributes, parent) => {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  parent?.append(node);
  return node;
};

export function createMascot(root) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const svg = make('svg', { viewBox: '0 0 240 264', 'aria-hidden': 'true' });
  const tilde = make('path', { class: 'tilde' }, svg);
  make('path', { class: 'body', d: 'M35 264V78q0-17 17-17h68a85 85 0 0 1 85 85v118h-62V152a23 23 0 0 0-46 0v112z' }, svg);
  const eyes = [103, 143].map((x) => {
    const eye = make('g', { class: 'eye' }, svg);
    make('circle', { class: 'white', cx: x, cy: EYE_Y, r: 14 }, eye);
    const pupil = make('circle', { class: 'pupil', cx: x, cy: EYE_Y, r: 7.5 }, eye);
    return { eye, pupil, x };
  });
  root.replaceChildren(svg);

  let mood = 'idle';
  let energy = 0;
  let phase = 0;
  let target = null;
  let blinkAt = 2_000;
  let last = 0;
  const now = { swing: 11, waves: 1, tilt: 0, lookX: 0, lookY: 0 };

  const drawTilde = () => {
    let d = '';
    for (let i = 0; i <= TILDE.points; i++) {
      const t = i / TILDE.points;
      const x = TILDE.x + t * TILDE.width;
      const y = TILDE.y - Math.sin((t * now.waves - phase) * Math.PI * 2) * now.swing;
      d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
    }
    tilde.setAttribute('d', d);
    tilde.setAttribute('transform', `rotate(${now.tilt.toFixed(1)} 120 ${TILDE.y})`);
  };

  const gaze = () => {
    if (mood === 'thinking') return [0.35, -1];
    if (mood === 'error') return [0, 0.9];
    if (!target) return [0, 0];
    const box = svg.getBoundingClientRect();
    const dx = target.x - (box.left + box.width / 2);
    const dy = target.y - (box.top + box.height * 0.38);
    const distance = Math.hypot(dx, dy) || 1;
    const reach = Math.min(distance / 90, 1);
    return [(dx / distance) * reach, (dy / distance) * reach];
  };

  const drawEyes = (time) => {
    if (time > blinkAt + 130) blinkAt = time + 2_500 + Math.random() * 4_000;
    const closed = !calm.matches && time > blinkAt;
    for (const { eye, pupil, x } of eyes) {
      eye.setAttribute('transform', closed ? `translate(0 ${EYE_Y * 0.9}) scale(1 .1)` : '');
      pupil.setAttribute('cx', (x + now.lookX * 6).toFixed(1));
      pupil.setAttribute('cy', (EYE_Y + now.lookY * 6).toFixed(1));
    }
  };

  const frame = (time) => {
    const dt = Math.min((time - last) / 1_000, 0.05);
    last = time;
    const goal = MOODS[mood];
    const ease = calm.matches ? 1 : 1 - Math.exp(-dt * 9);
    energy *= Math.exp(-dt * 3.5);

    now.swing += (goal.swing + energy * 9 - now.swing) * ease;
    now.waves += (goal.waves - now.waves) * ease;
    now.tilt += (goal.tilt - now.tilt) * ease;
    const [lookX, lookY] = gaze();
    now.lookX += (lookX - now.lookX) * ease;
    now.lookY += (lookY - now.lookY) * ease;

    if (calm.matches) phase = 0;
    else if (goal.speed) phase = (phase + goal.speed * dt) % 1;
    else phase += (Math.round(phase) - phase) * ease;

    drawTilde();
    drawEyes(time);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  return {
    setMood(next) {
      mood = next;
      root.dataset.mood = next;
    },
    /** Makes the tilde jump a little: a keystroke, a piece of the answer. */
    pulse(amount = 0.5) {
      energy = Math.min(energy + amount, 1.4);
    },
    lookAt(x, y) {
      target = { x, y };
    },
    hop() {
      if (calm.matches) return;
      svg.animate(
        [
          { transform: 'scale(1, 1)' },
          { transform: 'scale(1.08, .88)', offset: 0.2 },
          { transform: 'translateY(-16%) scale(.95, 1.06)', offset: 0.5 },
          { transform: 'scale(1.06, .92)', offset: 0.82 },
          { transform: 'scale(1, 1)' },
        ],
        { duration: 520, easing: 'ease-out' },
      );
      this.pulse(1);
    },
  };
}
