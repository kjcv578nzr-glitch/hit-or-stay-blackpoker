import { handSum } from "./engine.js";

const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

let seen = null;

function quiet() {
  return { deal: new Map(), flip: new Map(), flights: [], flightDelay: 0, folds: [], roll: false, showdown: false, flipEnd: 0, sumPop: false, busy: 0 };
}

function snapshot(match) {
  const up = new Set();
  const ids = new Set();
  for (const player of match.players) {
    for (const card of player.cards) {
      ids.add(card.id);
      if (card.faceUp) up.add(card.id);
    }
  }
  return {
    match,
    id: match.id,
    round: match.round,
    phase: match.phase,
    chips: match.players.map((player) => player.chips),
    inHand: match.players.map((player) => player.inHand),
    up,
    ids,
    sum: handSum(match.players[match.you ?? 0].cards),
  };
}

/** Diff the match against the last frame drawn. Call before rendering so card markup can be tagged. */
export function plan(match, pace) {
  const fx = quiet();
  if (!match || reduced.matches) return fx;
  // Online, every server update is a fresh object, so frames of the same match are matched by id.
  const same = seen && (seen.match === match || (match.id != null && seen.id === match.id));
  const base = same
    ? seen
    : {
      round: 0,
      phase: "lobby",
      chips: match.players.map((player) => player.chipsAtStart),
      inHand: match.players.map(() => false),
      up: new Set(),
      ids: new Set(),
      sum: 0,
    };
  const newRound = base.round !== match.round;
  const ids = newRound ? new Set() : base.ids;
  const up = newRound ? new Set() : base.up;
  const count = match.players.length;
  const order = Array.from({ length: count }, (_, step) => (match.first + step) % count);
  const longest = Math.max(0, ...match.players.map((player) => player.cards.length));
  let dealt = 0;
  let flipped = 0;
  for (let index = 0; index < longest; index += 1) {
    for (const seat of order) {
      const card = match.players[seat].cards[index];
      if (!card) continue;
      if (!ids.has(card.id)) fx.deal.set(card.id, { delay: dealt++ * 55 * pace, flip: card.faceUp });
      else if (card.faceUp && !up.has(card.id)) fx.flip.set(card.id, flipped++ * 90 * pace);
    }
  }
  const dealEnd = dealt ? (dealt - 1) * 55 * pace + 480 * pace : 0;
  fx.flipEnd = flipped ? (flipped - 1) * 90 * pace + 540 * pace : 0;
  fx.roll = newRound;
  fx.showdown = match.phase === "showdown" && base.phase !== "showdown";
  fx.flightDelay = fx.showdown ? fx.flipEnd + 150 * pace : 0;
  match.players.forEach((player, seat) => {
    const delta = player.chips - base.chips[seat];
    if (delta) fx.flights.push({ seat, delta });
    if (!newRound && base.inHand[seat] && !player.inHand && !player.eliminated) fx.folds.push(seat);
  });
  fx.sumPop = !newRound && handSum(match.players[match.you ?? 0].cards) !== base.sum;
  const flightEnd = fx.flights.length ? fx.flightDelay + 900 * pace : 0;
  fx.busy = Math.max(dealEnd, fx.flipEnd, flightEnd, fx.roll ? 720 * pace : 0);
  return fx;
}

export function remember(match) {
  seen = match ? snapshot(match) : null;
}

export function cardAttrs(card) {
  return card.id == null ? "" : ` data-card="${card.id}"`;
}

function center(el) {
  const rect = el.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function cover(el, delay, duration) {
  const back = document.createElement("span");
  back.className = "card-cover";
  el.appendChild(back);
  const fade = back.animate(
    [{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0, offset: 0.5001 }, { opacity: 0 }],
    { duration, delay, fill: "both" },
  );
  fade.onfinish = () => back.remove();
  fade.oncancel = () => back.remove();
}

function deal(el, origin, { delay, flip }, pace) {
  const here = center(el);
  const dx = origin.x - here.x;
  const dy = origin.y - here.y;
  const duration = (flip ? 640 : 480) * pace;
  const turn = flip ? 180 : 0;
  el.animate(
    [
      { transform: `translate(${dx}px, ${dy}px) perspective(500px) rotateY(${turn}deg) rotate(-14deg) scale(0.5)`, opacity: 0 },
      { opacity: 1, offset: 0.2 },
      { transform: "translate(0px, 0px) perspective(500px) rotateY(0deg) rotate(0deg) scale(1)", opacity: 1 },
    ],
    { duration, delay, easing: "cubic-bezier(.2,.75,.25,1)", fill: "backwards" },
  );
  if (flip) cover(el, delay, duration);
}

function flip(el, delay, pace) {
  const duration = 540 * pace;
  el.animate(
    [
      { transform: "perspective(500px) rotateY(180deg) scale(1.08)" },
      { transform: "perspective(500px) rotateY(90deg) scale(1.14)", offset: 0.5 },
      { transform: "perspective(500px) rotateY(0deg) scale(1)" },
    ],
    { duration, delay, easing: "cubic-bezier(.3,.6,.3,1)", fill: "backwards" },
  );
  cover(el, delay, duration);
}

function flyChip(from, to, delay, pace, tone) {
  const chip = document.createElement("div");
  chip.className = `fly-chip ${tone}`;
  chip.style.left = `${from.x - 9}px`;
  chip.style.top = `${from.y - 9}px`;
  document.body.appendChild(chip);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const lift = -Math.min(90, Math.hypot(dx, dy) * 0.3);
  const run = chip.animate(
    [
      { transform: "translate(0px, 0px) scale(0.5) rotate(0deg)", opacity: 0 },
      { transform: `translate(${dx * 0.5}px, ${dy * 0.5 + lift}px) scale(1.1) rotate(200deg)`, opacity: 1, offset: 0.5 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.75) rotate(360deg)`, opacity: 0.15 },
    ],
    { duration: 600 * pace, delay, easing: "cubic-bezier(.35,.1,.25,1)", fill: "both" },
  );
  run.onfinish = () => chip.remove();
}

function floatDelta(el, delta, delay, pace) {
  const tag = document.createElement("div");
  tag.className = `float-delta ${delta > 0 ? "up" : "down"}`;
  tag.textContent = delta > 0 ? `+${delta}` : `−${-delta}`;
  const rect = el.getBoundingClientRect();
  tag.style.left = `${rect.left + rect.width / 2}px`;
  tag.style.top = `${rect.top}px`;
  document.body.appendChild(tag);
  const run = tag.animate(
    [
      { transform: "translate(-50%, 0px) scale(0.8)", opacity: 0 },
      { transform: "translate(-50%, -10px) scale(1.05)", opacity: 1, offset: 0.25 },
      { transform: "translate(-50%, -34px) scale(1)", opacity: 0 },
    ],
    { duration: 1100 * pace, delay, easing: "ease-out", fill: "both" },
  );
  run.onfinish = () => tag.remove();
}

function pulse(el, delay, pace, scale = 1.14) {
  el?.animate(
    [{ transform: "scale(1)" }, { transform: `scale(${scale})` }, { transform: "scale(1)" }],
    { duration: 340 * pace, delay, easing: "ease-out" },
  );
}

function rollDie(die, pace) {
  die.animate(
    [
      { transform: "rotate(-300deg) scale(0.35)", opacity: 0 },
      { transform: "rotate(20deg) scale(1.1)", opacity: 1, offset: 0.7 },
      { transform: "rotate(0deg) scale(1)" },
    ],
    { duration: 720 * pace, easing: "cubic-bezier(.2,.8,.3,1)" },
  );
  const face = die.querySelector("strong");
  if (!face) return;
  const final = face.textContent;
  let ticks = 0;
  const spin = setInterval(() => {
    ticks += 1;
    if (ticks > 8 || !face.isConnected) {
      clearInterval(spin);
      face.textContent = final;
      return;
    }
    face.textContent = String(5 + Math.floor(Math.random() * 8));
  }, 70 * pace);
}

function shake(el, delay, pace) {
  el.animate(
    [
      { transform: "translateX(0)" },
      { transform: "translateX(-7px)" },
      { transform: "translateX(6px)" },
      { transform: "translateX(-4px)" },
      { transform: "translateX(2px)" },
      { transform: "translateX(0)" },
    ],
    { duration: 460 * pace, delay, easing: "ease-in-out" },
  );
}

/** Run the planned effects against the freshly rendered DOM. */
export function play(root, fx, pace) {
  if (reduced.matches) return;
  const die = root.querySelector(".die");
  const pot = root.querySelector(".pot");
  const origin = die ? center(die) : { x: innerWidth / 2, y: innerHeight / 2 };
  if (fx.roll && die) rollDie(die, pace);

  for (const el of root.querySelectorAll("[data-card]")) {
    const id = Number(el.dataset.card);
    if (fx.deal.has(id)) deal(el, origin, fx.deal.get(id), pace);
    else if (fx.flip.has(id)) flip(el, fx.flip.get(id), pace);
  }

  for (const seat of fx.folds) {
    const groups = root.querySelector(`[data-seat="${seat}"] .card-groups`);
    groups?.animate(
      [
        { transform: "none", opacity: 1, filter: "none" },
        { transform: "translateY(10px) scale(0.94)", opacity: 0.35, filter: "grayscale(1)" },
      ],
      { duration: 420 * pace, easing: "ease-in" },
    );
  }

  if (pot) {
    let potHit = false;
    for (const { seat, delta } of fx.flights) {
      const stack = root.querySelector(`[data-chips-seat="${seat}"]`);
      if (!stack) continue;
      const toPot = delta < 0;
      const from = center(toPot ? stack : pot);
      const to = center(toPot ? pot : stack);
      const tokens = Math.min(Math.abs(delta), 7);
      for (let i = 0; i < tokens; i += 1) {
        flyChip(from, to, fx.flightDelay + i * 70 * pace, pace, toPot ? "bet" : "win");
      }
      const land = fx.flightDelay + (tokens - 1) * 70 * pace + 560 * pace;
      floatDelta(stack, delta, toPot ? fx.flightDelay : land - 200 * pace, pace);
      if (toPot) potHit = true;
      else pulse(stack, land, pace, 1.25);
    }
    if (potHit) pulse(pot, fx.flightDelay + 560 * pace, pace);
  }

  if (fx.showdown) {
    for (const el of root.querySelectorAll("[data-bust]")) shake(el, fx.flipEnd, pace);
  }
  if (fx.sumPop) pulse(root.querySelector(".you-total strong"), 0, pace, 1.22);
}
