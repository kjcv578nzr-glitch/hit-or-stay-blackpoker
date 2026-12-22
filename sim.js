import { createMatch, startRound, apply, pickWinners, distribute, anteFor } from "./public/engine.js";
import { decide } from "./public/ai.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function testRanking() {
  const limit = 10;
  const exact = pickWinners(
    [
      { seat: 0, sum: 10, count: 3 },
      { seat: 1, sum: 9, count: 6 },
    ],
    limit,
  );
  assert(exact.reason === "exact" && exact.seats[0] === 0, "exact limit should beat a lower total");

  const cards = pickWinners(
    [
      { seat: 0, sum: 8, count: 3 },
      { seat: 1, sum: 8, count: 5 },
    ],
    limit,
  );
  assert(cards.reason === "more-cards" && cards.seats[0] === 1, "more cards should win a tied total");

  const tie = pickWinners(
    [
      { seat: 0, sum: 8, count: 4 },
      { seat: 2, sum: 8, count: 4 },
      { seat: 3, sum: 7, count: 6 },
    ],
    limit,
  );
  assert(tie.reason === "tie" && tie.seats.length === 2, "equal total and count should split");

  const bust = pickWinners(
    [
      { seat: 0, sum: 11, count: 4 },
      { seat: 1, sum: 14, count: 5 },
    ],
    limit,
  );
  assert(bust.reason === "bust-split" && bust.seats.length === 2, "all-bust should split");

  const saved = pickWinners(
    [
      { seat: 0, sum: 12, count: 4 },
      { seat: 1, sum: 6, count: 3 },
    ],
    limit,
  );
  assert(saved.seats.length === 1 && saved.seats[0] === 1, "a bust should lose to any legal total");
}

function testSplit() {
  const gains = distribute(11, [0, 2], 1, 5);
  assert(gains.get(2) === 6 && gains.get(0) === 5, "odd chip should go to the seat closer to first");
  const even = distribute(10, [0, 3], 0, 5);
  assert(even.get(0) === 5 && even.get(3) === 5, "even split should match");
  assert(anteFor(1) === 1 && anteFor(10) === 1 && anteFor(11) === 2 && anteFor(21) === 3, "ante steps every 10 rounds");
}

function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function playGame(seed, stack) {
  const match = createMatch({
    names: ["Ada", "Vesper", "Rook", "Nyx", "Calder"],
    rng: mulberry32(seed),
    stack,
  });
  startRound(match);
  let guard = 0;
  while (match.phase !== "over") {
    if (++guard > 20000) throw new Error(`seed ${seed} did not finish after ${match.round} rounds`);
    if (match.phase === "showdown") apply(match, 0, { type: "next" });
    else apply(match, match.turn, decide(match, match.turn));
  }
  const alive = match.players.filter((player) => !player.eliminated);
  assert(alive.length === 1, `seed ${seed} ended with ${alive.length} players`);
  assert(alive[0].chips === match.bank, `seed ${seed} winner does not hold the bank`);
  return match.round;
}

testRanking();
testSplit();
const rounds = [];
for (let seed = 1; seed <= 25; seed += 1) rounds.push(playGame(seed, 30));
for (let seed = 101; seed <= 110; seed += 1) rounds.push(playGame(seed, 12));
const average = Math.round(rounds.reduce((sum, value) => sum + value, 0) / rounds.length);
console.log(`ok ${rounds.length} matches, average ${average} rounds, longest ${Math.max(...rounds)}`);
