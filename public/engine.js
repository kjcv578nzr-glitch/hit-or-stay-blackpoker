/** Hit or Stay: BlackPoker — table rules. */

export const DECK_SPEC = [
  { value: 7, count: 1 },
  { value: 6, count: 2 },
  { value: 5, count: 3 },
  { value: 4, count: 4 },
  { value: 3, count: 5 },
  { value: 2, count: 6 },
  { value: 1, count: 7 },
  { value: -1, count: 7 },
];

export function anteFor(round) {
  return 1 + Math.floor((round - 1) / 10);
}

export function handSum(cards) {
  return cards.reduce((sum, card) => sum + card.value, 0);
}

export function createMatch({ names, rng = Math.random, stack = 30 }) {
  const players = names.map((name, seat) => ({
    seat,
    name,
    isHuman: seat === 0,
    chips: stack,
    eliminated: false,
    cards: [],
    inHand: false,
    played: false,
    streetBet: 0,
    acted: false,
    stayed: false,
    didReveal: false,
    lastAction: "",
    won: 0,
    chipsAtStart: stack,
    outRound: 0,
  }));
  return {
    players,
    rng,
    stack,
    bank: stack * names.length,
    round: 0,
    first: 0,
    pot: 0,
    ante: 1,
    limit: 5,
    deck: [],
    phase: "lobby",
    street: 0,
    turn: -1,
    currentBet: 0,
    cap: 0,
    log: [],
    result: null,
    champion: null,
    betActions: 0,
    awarded: 0,
  };
}

function buildDeck() {
  const cards = [];
  let id = 1;
  for (const { value, count } of DECK_SPEC) {
    for (let i = 0; i < count; i += 1) cards.push({ id: id++, value, faceUp: false });
  }
  return cards;
}

function shuffle(cards, rng) {
  const deck = [...cards];
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function log(state, msg) {
  state.log.push({ round: state.round, msg });
  if (state.log.length > 140) state.log.shift();
}

function invariant(state) {
  const total = state.pot + state.players.reduce((sum, player) => sum + player.chips, 0);
  if (total !== state.bank) {
    throw new Error(`Chip total drifted to ${total}, expected ${state.bank}`);
  }
  for (const player of state.players) {
    if (player.chips < 0 || !Number.isInteger(player.chips)) {
      throw new Error(`Bad stack for ${player.name}: ${player.chips}`);
    }
  }
}

function nextIndex(state, from, pred) {
  const count = state.players.length;
  for (let step = 1; step <= count; step += 1) {
    const seat = (from + step) % count;
    if (pred(state.players[seat], seat)) return seat;
  }
  return -1;
}

function firstMatching(state, pred) {
  const count = state.players.length;
  for (let step = 0; step < count; step += 1) {
    const seat = (state.first + step) % count;
    if (pred(state.players[seat], seat)) return seat;
  }
  return -1;
}

export function unseenCounts(state, seat) {
  const counts = {};
  for (const { value, count } of DECK_SPEC) counts[value] = count;
  const viewer = state.players[seat];
  if (!viewer) return counts;
  for (const card of viewer.cards) counts[card.value] -= 1;
  for (const player of state.players) {
    if (player === viewer) continue;
    for (const card of player.cards) {
      if (card.faceUp) counts[card.value] -= 1;
    }
  }
  return counts;
}

export function unseenValues(state, seat) {
  const counts = unseenCounts(state, seat);
  const values = [];
  for (const value of Object.keys(counts)) {
    const numeric = Number(value);
    for (let i = 0; i < counts[value]; i += 1) values.push(numeric);
  }
  return values;
}

export function bettingInfo(state, seat) {
  const player = state.players[seat];
  const toCall = Math.max(0, state.currentBet - player.streetBet);
  const maxStreet = Math.min(state.cap, player.streetBet + player.chips);
  const maxBump = Math.max(0, maxStreet - state.currentBet);
  return { toCall, maxBump, cap: state.cap, streetBet: player.streetBet };
}

export function pickWinners(entries, limit) {
  const scored = entries.map((entry) => ({ ...entry, bust: entry.sum > limit }));
  const under = scored.filter((entry) => !entry.bust);
  if (under.length === 0) {
    return { seats: scored.map((entry) => entry.seat), reason: "bust-split" };
  }
  const bestGap = Math.min(...under.map((entry) => limit - entry.sum));
  const tied = under.filter((entry) => limit - entry.sum === bestGap);
  const mostCards = Math.max(...tied.map((entry) => entry.count));
  const top = tied.filter((entry) => entry.count === mostCards);
  let reason = "closest";
  if (top.length > 1) reason = "tie";
  else if (tied.length > 1) reason = "more-cards";
  else if (bestGap === 0) reason = "exact";
  return { seats: top.map((entry) => entry.seat), reason, bestGap };
}

export function distribute(pot, seats, first, count) {
  const gains = new Map(seats.map((seat) => [seat, 0]));
  if (seats.length === 0 || pot <= 0) return gains;
  const share = Math.floor(pot / seats.length);
  let remainder = pot - share * seats.length;
  const ordered = [...seats].sort(
    (a, b) => ((a - first + count) % count) - ((b - first + count) % count),
  );
  for (const seat of ordered) {
    let gain = share;
    if (remainder > 0) {
      gain += 1;
      remainder -= 1;
    }
    gains.set(seat, gain);
  }
  return gains;
}

function resetHand(player) {
  player.cards = [];
  player.streetBet = 0;
  player.acted = false;
  player.stayed = false;
  player.didReveal = false;
  player.lastAction = "";
  player.won = 0;
  player.inHand = false;
  player.played = false;
}

export function startRound(state) {
  for (const player of state.players) {
    if (player.chips <= 0) player.eliminated = true;
  }
  const alive = state.players.filter((player) => !player.eliminated);
  if (alive.length <= 1) {
    state.phase = "over";
    state.champion = alive[0]?.name ?? "";
    state.turn = -1;
    return;
  }

  state.round += 1;
  state.ante = anteFor(state.round);
  state.pot = 0;
  state.awarded = 0;
  state.result = null;
  state.currentBet = 0;
  state.street = 0;
  state.betActions = 0;
  state.deck = shuffle(buildDeck(), state.rng);
  // Ids are handed out after the shuffle so a hidden card's id says nothing about its value.
  state.deck.forEach((card, index) => {
    card.id = state.round * 100 + index + 1;
  });
  state.limit = 5 + Math.floor(state.rng() * 8);

  if (state.round === 1) {
    const seats = state.players.filter((player) => !player.eliminated).map((player) => player.seat);
    state.first = seats[Math.floor(state.rng() * seats.length)];
  } else {
    const next = nextIndex(state, state.first, (player) => !player.eliminated);
    state.first = next === -1 ? state.first : next;
  }

  for (const player of state.players) {
    resetHand(player);
    if (player.eliminated) continue;
    player.played = true;
    player.inHand = true;
    player.chipsAtStart = player.chips;
    const posted = Math.min(player.chips, state.ante);
    player.chips -= posted;
    state.pot += posted;
  }

  const order = [];
  for (let step = 0; step < state.players.length; step += 1) {
    const seat = (state.first + step) % state.players.length;
    if (state.players[seat].inHand) order.push(seat);
  }
  for (let pass = 0; pass < 3; pass += 1) {
    for (const seat of order) {
      const card = state.deck.pop();
      if (!card) throw new Error("Deck ran out while dealing");
      card.faceUp = false;
      state.players[seat].cards.push(card);
    }
  }

  state.phase = "reveal";
  state.turn = state.first;
  log(state, `Round ${state.round}. Limit ${state.limit}. Ante ${state.ante}.`);
  log(state, `${state.players[state.first].name} acts first.`);
  invariant(state);
}

function pay(state, player, amount) {
  const chips = Math.max(0, amount);
  if (chips > player.chips) throw new Error(`${player.name} cannot pay ${chips}`);
  player.chips -= chips;
  player.streetBet += chips;
  state.pot += chips;
  return chips;
}

function award(state, seats) {
  state.awarded = state.pot;
  for (const player of state.players) player.won = 0;
  const gains = distribute(state.pot, seats, state.first, state.players.length);
  for (const [seat, chips] of gains) {
    state.players[seat].chips += chips;
    state.players[seat].won = chips;
  }
  state.pot = 0;
  return gains;
}

function namesOf(state, seats) {
  return seats.map((seat) => state.players[seat].name).join(", ");
}

function finishUncontested(state, seat) {
  const winner = state.players[seat];
  award(state, [seat]);
  winner.lastAction = "Takes pot";
  state.phase = "showdown";
  state.turn = -1;
  state.result = {
    kind: "fold",
    title: `${winner.name} takes the pot`,
    detail: "Everyone else folded.",
    seats: [seat],
    reason: "fold",
  };
  log(state, `${winner.name} wins uncontested.`);
}

function beginShowdown(state) {
  const contenders = state.players.filter((player) => player.inHand);
  for (const player of contenders) {
    for (const card of player.cards) card.faceUp = true;
  }
  const picked = pickWinners(
    contenders.map((player) => ({
      seat: player.seat,
      sum: handSum(player.cards),
      count: player.cards.length,
    })),
    state.limit,
  );
  award(state, picked.seats);
  const winnerNames = namesOf(state, picked.seats);
  let title = `${winnerNames} wins`;
  let detail = "";
  if (picked.reason === "bust-split") {
    title = picked.seats.length === 1 ? `${winnerNames} wins` : "Split pot";
    detail = "Every remaining player busted, so the pot is split.";
  } else if (picked.reason === "tie") {
    title = "Split pot";
    detail = "Same total and the same number of cards. Any odd chip goes to the player closest to first-to-act.";
  } else if (picked.reason === "more-cards") {
    const winner = state.players[picked.seats[0]];
    detail = `${winner.name} matches the total and wins with more cards.`;
  } else if (picked.reason === "exact") {
    detail = `Exact ${state.limit}.`;
  } else {
    const winner = state.players[picked.seats[0]];
    detail = `${handSum(winner.cards)} is closest to ${state.limit} without going over.`;
  }
  for (const player of contenders) {
    const sum = handSum(player.cards);
    if (picked.seats.includes(player.seat)) player.lastAction = player.won > 0 ? `+${player.won}` : "Tie";
    else if (sum > state.limit) player.lastAction = "Bust";
    else player.lastAction = `${sum}`;
  }
  state.phase = "showdown";
  state.turn = -1;
  state.result = { kind: "show", title, detail, seats: picked.seats, reason: picked.reason };
  log(state, `${title}. ${detail}`);
}

function beginHit(state) {
  for (const player of state.players) {
    if (!player.inHand) continue;
    player.stayed = false;
  }
  state.phase = "hit";
  state.street = 0;
  if (state.deck.length === 0 || !state.players.some((player) => player.inHand && !player.stayed)) {
    log(state, "No cards left to hit.");
    beginStreet(state, 2);
    return;
  }
  state.turn = firstMatching(state, (player) => player.inHand);
  log(state, "Hit or stay.");
}

function beginStreet(state, street) {
  const live = state.players.filter((player) => player.inHand);
  if (live.length <= 1) {
    finishUncontested(state, live[0].seat);
    return;
  }
  state.street = street;
  state.currentBet = 0;
  state.betActions = 0;
  const aliveChips = state.players.filter((player) => !player.eliminated).map((player) => player.chips);
  state.cap = aliveChips.length ? Math.min(...aliveChips) : 0;
  for (const player of state.players) {
    player.streetBet = 0;
    player.acted = false;
  }
  if (state.cap <= 0) {
    log(state, street === 1 ? "No chips left to bet. On to hit or stay." : "No chips left to bet. Showdown.");
    if (street === 1) beginHit(state);
    else beginShowdown(state);
    return;
  }
  state.phase = street === 1 ? "bet1" : "bet2";
  state.turn = firstMatching(state, (player) => player.inHand);
  log(state, street === 1 ? "First betting round." : "Second betting round.");
  log(state, `Bet cap is ${state.cap}, the shortest stack still in the match.`);
}

function bettingSettled(state) {
  return state.players
    .filter((player) => player.inHand)
    .every((player) => player.acted && (player.streetBet === state.currentBet || player.chips === 0));
}

function afterBet(state, seat) {
  const live = state.players.filter((player) => player.inHand);
  if (live.length <= 1) {
    finishUncontested(state, live[0].seat);
    return;
  }
  if (bettingSettled(state)) {
    if (state.street === 1) beginHit(state);
    else beginShowdown(state);
    return;
  }
  let next = nextIndex(state, seat, (player) => player.inHand);
  for (let guard = 0; guard < state.players.length; guard += 1) {
    const player = state.players[next];
    const needsAction = !player.acted || (player.streetBet !== state.currentBet && player.chips > 0);
    if (needsAction) {
      state.turn = next;
      return;
    }
    next = nextIndex(state, next, (candidate) => candidate.inHand);
  }
  if (state.street === 1) beginHit(state);
  else beginShowdown(state);
}

function applyReveal(state, seat, action) {
  const player = state.players[seat];
  if (player.didReveal) return;
  const card = player.cards.find((item) => item.id === action.cardId && !item.faceUp)
    ?? player.cards.find((item) => !item.faceUp);
  if (!card) return;
  card.faceUp = true;
  player.didReveal = true;
  player.lastAction = `Show ${formatValue(card.value)}`;
  log(state, `${player.name} reveals ${formatValue(card.value)}.`);
  const next = nextIndex(state, seat, (candidate) => candidate.inHand && !candidate.didReveal);
  if (next === -1) beginStreet(state, 1);
  else state.turn = next;
}

function applyCall(state, seat) {
  const player = state.players[seat];
  const { toCall } = bettingInfo(state, seat);
  const payable = Math.min(toCall, player.chips, Math.max(0, state.cap - player.streetBet));
  if (payable < toCall && player.chips > payable && state.cap - player.streetBet > payable) {
    throw new Error("Betting cap left a player unable to call");
  }
  pay(state, player, payable);
  player.acted = true;
  if (toCall === 0) {
    player.lastAction = "Check";
    log(state, `${player.name} checks.`);
  } else {
    player.lastAction = `Call ${payable}`;
    log(state, `${player.name} calls ${payable}.`);
  }
  afterBet(state, seat);
}

function applyRaise(state, seat, amount) {
  const player = state.players[seat];
  const info = bettingInfo(state, seat);
  let bump = Math.floor(Number(amount));
  if (!Number.isInteger(bump) || bump < 1) bump = 1;
  if (info.maxBump < 1) {
    applyCall(state, seat);
    return;
  }
  bump = Math.min(bump, info.maxBump);
  pay(state, player, info.toCall + bump);
  state.currentBet = player.streetBet;
  if (state.currentBet > state.cap) throw new Error("Raise broke the short-stack cap");
  player.acted = true;
  player.lastAction = `Raise to ${state.currentBet}`;
  for (const other of state.players) {
    if (other.inHand && other !== player) other.acted = false;
  }
  log(state, `${player.name} raises to ${state.currentBet}.`);
  afterBet(state, seat);
}

function applyFold(state, seat) {
  const player = state.players[seat];
  player.inHand = false;
  player.acted = true;
  player.lastAction = "Fold";
  log(state, `${player.name} folds.`);
  afterBet(state, seat);
}

function applyHit(state, seat, taking) {
  const player = state.players[seat];
  if (!taking || state.deck.length === 0) {
    player.stayed = true;
    player.lastAction = "Stay";
    if (player.isHuman) log(state, `${player.name} stays on ${handSum(player.cards)}.`);
    else log(state, `${player.name} stays.`);
  } else {
    const card = state.deck.pop();
    card.faceUp = true;
    player.cards.push(card);
    player.stayed = false;
    player.lastAction = `Hit ${formatValue(card.value)}`;
    if (player.isHuman) {
      const sum = handSum(player.cards);
      log(state, `${player.name} hits ${formatValue(card.value)}. Total ${sum}${sum > state.limit ? " bust" : ""}.`);
    } else {
      const showing = player.cards.filter((item) => item.faceUp).reduce((sum, item) => sum + item.value, 0);
      const note = showing > state.limit ? " Showing over." : "";
      log(state, `${player.name} hits ${formatValue(card.value)}.${note}`);
    }
  }
  const pending = state.players.some((candidate) => candidate.inHand && !candidate.stayed);
  if (!pending || state.deck.length === 0) {
    if (state.deck.length === 0 && pending) log(state, "The deck is empty.");
    beginStreet(state, 2);
    return;
  }
  state.turn = nextIndex(state, seat, (candidate) => candidate.inHand && !candidate.stayed);
}

function continueMatch(state) {
  for (const player of state.players) {
    if (!player.eliminated && player.chips <= 0) {
      player.eliminated = true;
      player.outRound = state.round;
      player.inHand = false;
      log(state, `${player.name} is eliminated.`);
    }
  }
  const alive = state.players.filter((player) => !player.eliminated);
  if (alive.length <= 1) {
    state.phase = "over";
    state.champion = alive[0]?.name ?? "";
    state.turn = -1;
    log(state, `${state.champion} wins the match.`);
    return;
  }
  startRound(state);
}

export function formatValue(value) {
  return value < 0 ? "−1" : String(value);
}

export function apply(state, seat, action) {
  if (!action || state.phase === "over" || state.phase === "lobby") return;
  if (action.type === "next") {
    if (state.phase !== "showdown") return;
    continueMatch(state);
    invariant(state);
    return;
  }
  if (seat !== state.turn) return;
  state.betActions += state.phase === "bet1" || state.phase === "bet2" ? 1 : 0;
  if (state.betActions > 600) throw new Error("Betting round did not end");

  if (state.phase === "reveal" && action.type === "reveal") applyReveal(state, seat, action);
  else if ((state.phase === "bet1" || state.phase === "bet2") && action.type === "fold") applyFold(state, seat);
  else if ((state.phase === "bet1" || state.phase === "bet2") && action.type === "call") applyCall(state, seat);
  else if ((state.phase === "bet1" || state.phase === "bet2") && action.type === "raise") applyRaise(state, seat, action.amount);
  else if (state.phase === "hit" && (action.type === "hit" || action.type === "stay")) {
    applyHit(state, seat, action.type === "hit");
  }
  invariant(state);
}
