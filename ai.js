import { bettingInfo, handSum, unseenValues } from "./engine.js";

function medianCard(cards) {
  const hidden = cards.filter((card) => !card.faceUp);
  const pool = hidden.length ? hidden : cards;
  const sorted = [...pool].sort((a, b) => a.value - b.value || a.id - b.id);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

function decideBet(state, seat) {
  const player = state.players[seat];
  const sum = handSum(player.cards);
  const gap = state.limit - sum;
  const { toCall, maxBump } = bettingInfo(state, seat);
  const roll = state.rng();
  const raiseBy = (amount) => {
    const bump = Math.min(amount, maxBump);
    if (bump < 1) return { type: "call" };
    return { type: "raise", amount: bump };
  };

  if (gap === 0 || (gap === 1 && player.cards.length >= 4)) {
    if (roll < 0.78) return raiseBy(gap === 0 ? 3 : 2);
    return { type: "call" };
  }

  if (gap < 0) {
    const unseen = unseenValues(state, seat);
    const negatives = unseen.filter((value) => value < 0).length;
    const canSave = unseen.some((value) => sum + value <= state.limit) || negatives >= -gap;
    if (toCall === 0) return roll < 0.3 && canSave ? raiseBy(1) : { type: "call" };
    if (canSave && toCall <= 2) return { type: "call" };
    if (roll < 0.1) return { type: "call" };
    return { type: "fold" };
  }

  const early = state.street === 1;
  if (gap <= 2) {
    if (toCall === 0 && roll < 0.6) return raiseBy(2);
    if (toCall <= 4) return { type: "call" };
    if (toCall <= 8 && roll < 0.45) return { type: "call" };
    return { type: "fold" };
  }

  if (gap <= 5 || early) {
    if (toCall === 0) return { type: "call" };
    if (toCall <= (early ? 3 : 2)) return { type: "call" };
    if (early && gap <= 6 && toCall <= 2) return { type: "call" };
    return { type: "fold" };
  }

  if (toCall === 0) return { type: "call" };
  if (toCall === 1 && roll < 0.45) return { type: "call" };
  return { type: "fold" };
}

function decideHit(state, seat) {
  if (state.deck.length === 0) return { type: "stay" };
  const player = state.players[seat];
  const sum = handSum(player.cards);
  const gap = state.limit - sum;
  const unseen = unseenValues(state, seat);
  if (unseen.length === 0) return { type: "stay" };

  if (gap < 0) {
    if (unseen.some((value) => value <= gap)) return { type: "hit" };
    const negatives = unseen.filter((value) => value < 0).length;
    if (negatives > 0 && -gap <= negatives) return { type: "hit" };
    return { type: "stay" };
  }
  if (gap === 0) return { type: "stay" };

  const improving = unseen.filter((value) => value > 0 && value <= gap).length;
  const chance = improving / unseen.length;
  if (gap >= 4 && chance >= 0.16) return { type: "hit" };
  if (gap >= 2 && chance >= 0.32) return { type: "hit" };
  if (gap === 1 && chance >= 0.42) return { type: "hit" };
  return { type: "stay" };
}

export function decide(state, seat) {
  if (state.phase === "reveal") {
    return { type: "reveal", cardId: medianCard(state.players[seat].cards).id };
  }
  if (state.phase === "bet1" || state.phase === "bet2") return decideBet(state, seat);
  if (state.phase === "hit") return decideHit(state, seat);
  return { type: "stay" };
}
