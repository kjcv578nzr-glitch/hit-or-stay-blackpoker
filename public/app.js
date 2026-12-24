import { decide } from "./ai.js";
import {
  CATALOG,
  SLOTS,
  avatarMarkup,
  plainAvatar,
  randomAvatar,
  sameAvatar,
  sanitizeAvatar,
} from "./avatar.js";
import {
  DECK_SPEC,
  apply,
  bettingInfo,
  createMatch,
  formatValue,
  handSum,
  startRound,
  unseenCounts,
} from "./engine.js";
import { cardAttrs, plan, play, remember } from "./motion.js";
import { cleanCode, createRoom, fetchLeaderboard, joinRoom, listRooms, pingPresence, playerId, resetInventory, syncProfile } from "./net.js";

const BOTS = ["Vesper", "Rook", "Nyx", "Calder"];
const app = document.querySelector("#app");

const LOOK_KEY = "blackpoker-avatar";
const NAME_KEY = "blackpoker-name";

const ui = {
  name: "You",
  count: 5,
  stack: 30,
  delay: 680,
  rules: false,
  avatar: plainAvatar(),
  lookMode: "plain",
  gallery: [],
  joinCode: "",
  notice: "",
  rooms: null,
  roomsError: "",
  board: null,
  boardError: "",
  profile: null,
  bet: 1,
  online: null,
  busy: false,
};

let match = null;
let online = null;
let token = 0;
let timer = 0;
let fx = plan(null, 1);

function esc(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

/** The match being drawn: the server's view of it when online, the local match otherwise. */
function current() {
  return online ? online.view : match;
}

function me(state) {
  return state.you ?? 0;
}

function sumClass(sum, limit) {
  if (sum > limit) return "bad";
  if (sum === limit) return "perfect";
  if (limit - sum <= 2) return "close";
  return "";
}

function secondsLeft(at) {
  return Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

function formatClock(at) {
  const s = secondsLeft(at);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function countdownHtml() {
  if (!online?.deadlineAt) return "";
  return `<span class="countdown" data-deadline="${online.deadlineAt}">${formatClock(online.deadlineAt)}</span>`;
}

function cardHtml(card, { mine = false, interactive = false } = {}) {
  const attrs = cardAttrs(card);
  if (!mine && !card.faceUp) return `<div class="card back"${attrs} aria-label="Hidden card"></div>`;
  const label = formatValue(card.value);
  const cls = ["card", card.value < 0 ? "neg" : "", interactive ? "pick" : ""].filter(Boolean).join(" ");
  const tag = mine ? (card.faceUp ? "<i>Open</i>" : "<i>Hole</i>") : "";
  const inner = `<span class="v">${label}</span>${tag}`;
  if (interactive) {
    return `<button type="button" class="${cls}"${attrs} data-act="reveal" data-id="${card.id}" aria-label="Reveal ${label}">${inner}</button>`;
  }
  return `<div class="${cls}"${attrs} aria-label="${label}">${inner}</div>`;
}

function coach(state) {
  const you = state.players[me(state)];
  if (state.phase === "over") return `${state.champion} holds every chip.`;
  if (state.phase === "showdown") return "Closest total at or under the limit wins. A tied total goes to the longer hand.";
  if (you.eliminated) return "You are out. The table plays on until one stack remains.";
  const actor = state.players[state.turn];
  if (actor && actor.seat !== me(state)) {
    if (state.phase === "reveal") return `${actor.name} is choosing a card to reveal.`;
    if (state.phase === "hit") return `${actor.name} is deciding whether to hit.`;
    return `${actor.name} is acting on the bet.`;
  }
  if (state.phase === "reveal") return "Turn one card face up. The other two stay hidden until showdown.";
  if (state.phase === "hit") {
    const sum = handSum(you.cards);
    if (sum > state.limit) return "You are over the limit. A −1 can pull the total back under.";
    if (sum === state.limit) return "You are exactly on the limit. Stay to lock it.";
    return "Hit takes one face-up card. Stay locks this total.";
  }
  return "Nobody can put in more than the shortest stack still in the match.";
}

function seatHtml(player, state) {
  const acting = state.turn === player.seat && ["reveal", "bet1", "bet2", "hit"].includes(state.phase);
  const winner = state.result?.seats?.includes(player.seat) && (state.phase === "showdown" || state.phase === "over");
  const cls = [
    "seat",
    acting ? "turn" : "",
    player.eliminated ? "out" : "",
    !player.eliminated && !player.inHand && player.played ? "folded" : "",
    winner ? "winner" : "",
  ].filter(Boolean).join(" ");
  const flag = player.seat === state.first ? "First" : player.eliminated ? `Out r${player.outRound || ""}` : "";
  const winBadge = winner
    ? `<span class="win-badge">${state.result.seats.length > 1 ? "Split Pot" : "Winner"}</span>`
    : "";
  const tag = player.away ? `<span class="seat-tag away">Away</span>` : online && player.bot ? `<span class="seat-tag">Bot</span>` : "";
  let cards = "";
  if (!player.eliminated && player.cards.length) {
    const openCards = player.cards.filter((card) => card.faceUp);
    const holeCards = player.cards.filter((card) => !card.faceUp);
    const openHtml = openCards.length
      ? openCards.map((card) => cardHtml(card)).join("")
      : `<span class="row-empty">—</span>`;
    const holeHtml = holeCards.map((card) => cardHtml({ faceUp: false, id: card.id })).join("");
    cards = `<div class="card-group"><span class="row-label">Open</span><div class="cards">${openHtml}</div></div>`
      + (holeCards.length ? `<div class="card-group"><span class="row-label">Hole</span><div class="cards">${holeHtml}</div></div>` : "");
  }
  const openSum = player.cards.filter((card) => card.faceUp).reduce((sum, card) => sum + card.value, 0);
  const holes = player.cards.filter((card) => !card.faceUp).length;
  let line = "";
  if (player.eliminated) line = "Eliminated";
  else if (!player.inHand && player.played && state.phase !== "showdown") line = "Folded";
  else if (state.phase === "showdown" || state.phase === "over") {
    if (player.inHand) {
      const sum = handSum(player.cards);
      line = sum > state.limit ? `Bust ${sum}` : `Total ${sum}`;
    } else line = "Folded";
  } else if (holes === player.cards.length) line = `${holes} hidden`;
  else line = `Showing ${openSum}${holes ? ` · ${holes} hidden` : ""}`;
  const bust = state.phase === "showdown" && player.inHand && handSum(player.cards) > state.limit;
  const clock = acting && online && !player.bot ? ` ${countdownHtml()}` : "";
  const status = acting
    ? `<span class="thinking">Thinking<i></i><i></i><i></i></span>${clock}`
    : esc(player.lastAction || "");
  return `<article class="${cls}" data-seat="${player.seat}"${bust ? " data-bust" : ""}>
    <div class="seat-top"><span class="who"><span class="avatar">${avatarMarkup(player.avatar)}</span><span class="name">${esc(player.name)}</span>${tag}</span><span class="chips" data-chips-seat="${player.seat}">Chips: <b>${player.chips}</b></span></div>
    <div class="statline"><span class="meta">${winBadge || esc(flag)}</span><span class="bubble">${status}</span></div>
    <div class="card-groups">${cards}</div>
    <div class="bubble">${esc(line)}</div>
  </article>`;
}

function unseenHtml(state) {
  const counts = unseenCounts(state, me(state));
  return DECK_SPEC.slice().reverse().map(({ value }) => {
    const count = counts[value] ?? 0;
    return `<div class="${value < 0 ? "neg" : ""}"><b>${formatValue(value)}</b><span>${count}</span></div>`;
  }).join("");
}

function recapHtml(state) {
  if (!state.result || (state.phase !== "showdown" && state.phase !== "over")) return "";
  const rows = state.players.filter((player) => player.played).map((player) => {
    const net = player.chips - player.chipsAtStart;
    const win = state.result.seats.includes(player.seat);
    let detail = "Folded";
    if (player.inHand) {
      const sum = handSum(player.cards);
      const values = player.cards.map((card) => formatValue(card.value)).join(" · ");
      detail = sum > state.limit ? `Bust ${sum} · ${values}` : `${sum} · ${values}`;
    }
    const netLabel = `${net > 0 ? "+" : ""}${net}`;
    const summary = player.inHand ? `${detail}` : "Folded";
    return `<div class="row ${win ? "win" : ""}">
      <span><b>${esc(player.name)}</b> ${esc(summary)}</span>
      <span class="net ${net > 0 ? "up" : net < 0 ? "down" : ""}">${netLabel}</span>
    </div>`;
  }).join("");
  return `<section class="panel recap">
    <h2>${esc(state.result.title)}</h2>
    <p class="lede">${esc(state.result.detail)} Nets are for this round.</p>
    <div class="rows">${rows}</div>
  </section>`;
}

function actionsHtml(state) {
  const seat = me(state);
  const you = state.players[seat];
  const yourTurn = state.turn === seat && !you.eliminated;
  if (state.phase === "over") {
    if (!online) return `<button class="btn primary" data-act="again">Play again</button>`;
    if (online.you?.host) return `<button class="btn primary" data-act="again">Play again</button>`;
    return `<button class="btn" disabled>Waiting for the host</button>`;
  }
  if (state.phase === "showdown") {
    if (online) return `<button class="btn" disabled>Next round in ${countdownHtml()}</button>`;
    return `<button class="btn primary" data-act="next">Next round</button>`;
  }
  if (!yourTurn) return `<button class="btn" disabled>Waiting</button>`;
  const clock = online ? `<span class="coach">Time left ${countdownHtml()}</span>` : "";
  if (state.phase === "reveal") return `<span class="coach">Click one of your cards.</span>${clock}`;
  if (state.phase === "hit") {
    return `<div class="action-row">
      <button class="btn primary" data-act="hit">Hit</button>
      <button class="btn" data-act="stay">Stay</button>
    </div><span class="coach">H hit · S stay</span>${clock}`;
  }
  const info = bettingInfo(state, seat);
  const callLabel = info.toCall === 0 ? "Check" : `Call ${info.toCall}`;
  const bet = Math.min(info.maxBump, Math.max(1, Math.floor(Number(ui.bet) || 1)));
  ui.bet = bet;
  const raiseBox = info.maxBump >= 1
    ? `<div class="bet-row">
        <input id="bet-range" type="range" min="1" max="${info.maxBump}" value="${bet}" aria-label="Raise amount" />
        <input id="bet-amt" type="number" min="1" max="${info.maxBump}" value="${bet}" aria-label="Raise chips" />
        <button class="btn" id="bet-go" data-act="raise-custom">${info.toCall === 0 ? "Bet" : "Raise"} +${bet}</button>
        ${info.maxBump > 1 ? `<button class="btn tiny" data-act="raise" data-amount="${info.maxBump}">Max ${info.maxBump}</button>` : ""}
      </div>`
    : "";
  return `<div class="action-row">
      <button class="btn danger" data-act="fold">Fold</button>
      <button class="btn primary" data-act="call">${callLabel}</button>
    </div>${raiseBox}<span class="coach">F fold · C ${info.toCall === 0 ? "check" : "call"} · R +1</span>${clock}`;
}

function topActionsHtml() {
  if (online) {
    return `<span class="room-chip">Room <b>${esc(online.code)}</b></span>
        <button class="btn tiny" data-act="copy-link">Invite link</button>
        <button class="btn tiny" data-act="rules">Rules</button>
        <button class="btn tiny" data-act="leave">Leave table</button>`;
  }
  return `<button class="btn tiny ${ui.delay > 400 ? "on" : ""}" data-act="speed" data-delay="680">Watch</button>
        <button class="btn tiny ${ui.delay <= 400 ? "on" : ""}" data-act="speed" data-delay="200">Quick</button>
        <button class="btn tiny" data-act="rules">Rules</button>
        <button class="btn tiny" data-act="again">New game</button>
        <button class="btn tiny" data-act="leave">Leave table</button>`;
}

function gameHtml(state) {
  const seat = me(state);
  const you = state.players[seat];
  const yourSum = you.cards.length ? handSum(you.cards) : null;
  const yourTurn = state.turn === seat && !you.eliminated && state.phase !== "showdown" && state.phase !== "over";
  const interactive = state.phase === "reveal" && yourTurn;
  const openCards = you.cards.filter((card) => card.faceUp);
  const holeCards = you.cards.filter((card) => !card.faceUp);
  const yourOpenHtml = openCards.length
    ? openCards.map((card) => cardHtml(card, { mine: true })).join("")
    : `<span class="row-empty">None yet</span>`;
  const yourHoleHtml = holeCards.map((card) => cardHtml(card, { mine: true, interactive })).join("");
  const yourCards = you.cards.length
    ? `<div class="hand-groups">
        <div class="hand-group">
          <span class="row-label">Open</span>
          <div class="hand-row">${yourOpenHtml}</div>
        </div>
        ${holeCards.length ? `<div class="hand-group">
          <span class="row-label">Hole</span>
          <div class="hand-row">${yourHoleHtml}</div>
        </div>` : ""}
      </div>`
    : `<span class="coach">No cards this round.</span>`;
  const count = state.players.length;
  const opponents = Array.from({ length: count - 1 }, (_, step) => state.players[(seat + step + 1) % count])
    .map((player) => seatHtml(player, state))
    .join("");
  const log = state.log.slice(-18).map((entry) => `<li><span class="rn">R${entry.round}</span> ${esc(entry.msg)}</li>`).join("");
  const showingAward = state.phase === "showdown" || state.phase === "over";
  const youWon = showingAward && state.result?.seats?.includes(seat);
  const youBust = state.phase === "showdown" && you.inHand && handSum(you.cards) > state.limit;
  const limitNote = state.phase === "bet1" || state.phase === "bet2"
    ? `Cap ${state.cap} · to match ${state.currentBet}`
    : `Ante ${state.ante} · ${state.players.filter((player) => !player.eliminated).length} left`;
  const champion = state.phase === "over"
    ? `<section class="recap"><h2>${esc(state.champion)} wins the match</h2><p class="lede">One stack left after ${state.round} rounds.</p></section>`
    : "";
  return `<header class="top">
      <div class="brand">
        <div class="eyebrow">BlackPoker</div>
        <h1>Hit <span>or</span> Stay</h1>
        <p class="tag">Round ${state.round} · closest to the limit takes the pot</p>
      </div>
      <div class="top-actions">${topActionsHtml()}</div>
    </header>
    ${connectionHtml()}
    <div class="arena">
      <section class="felt">
        <div class="opp-grid">${opponents}</div>
        <div class="plaque">
          <div class="plaque-row">
            <div class="die" aria-label="Limit ${state.limit}"><span>Limit:</span><strong>${state.limit}</strong></div>
            <div class="pot" aria-label="Pot ${showingAward ? state.awarded : state.pot}">Pot:<b>${showingAward ? state.awarded : state.pot}</b></div>
          </div>
          <div class="capline">${esc(limitNote)}</div>
        </div>
      </section>
      <aside class="side">
        ${recapHtml(state)}
        <section class="panel">
          <h3>Table</h3>
          <ul class="log">${log}</ul>
        </section>
        <section class="panel">
          <h3>Unseen cards</h3>
          <div class="unseen">${unseenHtml(state)}</div>
        </section>
      </aside>
    </div>
    <section class="dock ${yourTurn ? "turn" : ""} ${youWon ? "winner" : ""}" data-seat="${seat}"${youBust ? " data-bust" : ""}>
      ${champion}
      <div class="dock-grid">
        <div class="you-id">
        <div class="avatar avatar-lg">${avatarMarkup(you.avatar)}</div>
        <div class="you-total">
          <span>${youWon ? `<span class="win-badge">${state.result.seats.length > 1 ? "Split Pot" : "Winner"}</span> ` : ""}${esc(you.name)} · <span class="chips" data-chips-seat="${seat}">Chips: <b>${you.chips}</b></span></span>
          <strong class="total-line ${yourSum === null ? "" : sumClass(yourSum, state.limit)}">Total: ${yourSum === null ? "—" : yourSum}</strong>
          ${seat === state.first ? "<span>You act first</span>" : ""}
          <span class="chips">Limit: <b>${state.limit}</b></span>
        </div>
        </div>
        <div>
          ${yourCards}
          <p class="coach">${esc(coach(state))}</p>
        </div>
        <div class="actions">${actionsHtml(state)}</div>
      </div>
    </section>
    ${ui.rules ? rulesHtml() : ""}`;
}

function rulesHtml() {
  const rows = DECK_SPEC.map((card) => `<tr><td>${formatValue(card.value)}</td><td>${card.count}</td></tr>`).join("");
  return `<div class="rules-back" data-act="close-rules">
    <article class="panel rules" data-act="sheet">
      <h2>How the table plays</h2>
      <p>Three to five players. Each starts with the stack the table chose. Last stack standing wins.</p>
      <table><thead><tr><th>Card</th><th>Copies</th></tr></thead><tbody>${rows}</tbody></table>
      <ol class="steps">
        <li>Everyone posts the ante. It starts at 1 and rises by 1 every 10 rounds.</li>
        <li>An 8-sided roll from 5 to 12 sets the limit. Three cards each. You reveal one.</li>
        <li>Bet, then hit or stay, then bet again. A hit is dealt face up. You may hit more than once. −1 lowers your total.</li>
        <li>Busts lose. Closest to the limit wins. The same total goes to whoever has more cards. If that is tied too, or everyone busts, the pot splits. An odd chip goes to the tied player nearest first-to-act.</li>
        <li>A betting round cannot go above the shortest stack still in the match. Folded players still count toward that cap.</li>
        <li>Online, each turn has a 30 second clock. If it runs out the table reveals a card, checks or folds, or stays for you.</li>
      </ol>
      <p class="fine">Piece bonuses from the show are left out. If everyone else folds, the last player takes the pot without showing. This is a personal demo and is not affiliated with the show.</p>
      <button class="btn" data-act="close-rules">Close</button>
    </article>
  </div>`;
}

function slotRow(slot) {
  const unlocks = new Set(ui.profile?.unlocks ?? []);
  const buttons = CATALOG[slot].map((item) => {
    const locked = Boolean(item.reward && !unlocks.has(item.id));
    const on = ui.avatar[slot] === item.id ? "on" : "";
    const text = locked ? `${item.label} (${item.reward})` : item.label;
    return `<button class="btn tiny ${on}" data-act="look-slot" data-slot="${slot}" data-id="${item.id}" ${locked ? "disabled" : ""}>${esc(text)}</button>`;
  }).join("");
  const label = { skin: "Skin", hair: "Hair", hairColor: "Hair color", eyes: "Eyes", shirt: "Shirt", accessory: "Item" }[slot];
  return `<div class="slot"><span>${label}</span><div class="choices">${buttons}</div></div>`;
}

function studioHtml() {
  const gallery = ui.lookMode === "random"
    ? `<div class="looks">${ui.gallery.map((look, index) => `<button class="look-pick ${sameAvatar(look, ui.avatar) ? "on" : ""}" data-act="look-gallery" data-index="${index}">${avatarMarkup(look)}</button>`).join("")}</div>`
    : "";
  const custom = ui.lookMode === "custom" ? SLOTS.map(slotRow).join("") : "";
  return `<div class="studio">
      <div class="studio-top">
        <div class="avatar avatar-lg">${avatarMarkup(ui.avatar)}</div>
        <div class="choices">
          <button class="btn tiny ${ui.lookMode === "plain" ? "on" : ""}" data-act="look-mode" data-mode="plain">Plain</button>
          <button class="btn tiny ${ui.lookMode === "random" ? "on" : ""}" data-act="look-mode" data-mode="random">Random looks</button>
          <button class="btn tiny ${ui.lookMode === "custom" ? "on" : ""}" data-act="look-mode" data-mode="custom">Create</button>
        </div>
      </div>
      ${gallery}
      ${custom}
    </div>`;
}

function roomListHtml() {
  if (ui.roomsError) return `<p class="coach">${esc(ui.roomsError)}</p>`;
  if (!ui.rooms) return `<p class="coach">Looking for tables…</p>`;
  if (ui.rooms.length === 0) return `<p class="coach">No open tables right now. Create one and it shows up here.</p>`;
  return ui.rooms.map((room) => `<div class="room-row">
      <span class="avatar">${avatarMarkup(room.avatar)}</span>
      <span class="room-info"><b>${esc(room.host)}'s table</b><small>${room.players} of ${room.seats} seated · ${room.stack} chips</small></span>
      <button class="btn tiny" data-act="join-room" data-code="${esc(room.code)}">Join</button>
    </div>`).join("");
}

function formatWeekLeft(endsAt) {
  const ms = Math.max(0, endsAt - Date.now());
  const days = Math.floor(ms / 86_400_000);
  const hours = Math.floor((ms % 86_400_000) / 3_600_000);
  if (days > 0) return `${days}d ${hours}h`;
  const mins = Math.floor((ms % 3_600_000) / 60_000);
  return `${hours}h ${mins}m`;
}

function rewardLabel(item) {
  return {
    "crown-gold": "Gold Crown",
    "crown-silver": "Silver Crown",
    "crown-bronze": "Bronze Crown",
    "crown-diamond": "Diamond Crown",
    "crown-emerald": "Emerald Crown",
  }[item] || "";
}

function formatTally(score) {
  const value = Number(score) || 0;
  if (value > 0) return `+${value}`;
  if (value < 0) return `−${-value}`;
  return "0";
}

function profileHtml() {
  const p = ui.profile;
  if (!p) return "";
  const debt = p.resets > 0 ? ` · ${p.resets} reset${p.resets > 1 ? "s" : ""}` : "";
  const resetBtn = p.inventory < 30
    ? `<button class="btn tiny primary" data-act="reset-chips">Reset to 30 chips</button>`
    : "";
  const resetNote = p.inventory < 30
    ? "Reset puts your inventory back to 30. Your tally stays the same."
    : "You can reset whenever your inventory is under 30. Your tally stays the same.";
  return `<div class="profile-bar">
    <div class="profile-stats">
      <span>Inventory: <b>${p.inventory}</b> chips</span>
      <span>Tally: <b>${formatTally(p.score)}</b>${debt}</span>
      <span>Rank: <b>#${p.rank}</b></span>
    </div>
    ${resetBtn}
    <p class="reset-note">${resetNote}</p>
  </div>`;
}

function leaderboardHtml() {
  if (ui.boardError) return `<p class="coach">${esc(ui.boardError)}</p>`;
  if (!ui.board) return `<p class="coach">Loading weekly leaderboard…</p>`;
  if (ui.board.top.length === 0) return `<p class="coach">No players ranked yet this week. Play a round to claim #1.</p>`;
  return ui.board.top.map((entry) => {
    const badge = entry.reward ? `<span class="crown-badge ${entry.reward}">${esc(rewardLabel(entry.reward))}</span>` : "";
    const resets = entry.resets > 0 ? ` · ${entry.resets} reset${entry.resets > 1 ? "s" : ""}` : "";
    return `<div class="lb-row ${entry.you ? "you" : ""}">
      <span class="lb-rank">#${entry.rank}</span>
      <span class="avatar">${avatarMarkup(entry.avatar)}</span>
      <span class="room-info"><b>${esc(entry.name)}${entry.you ? " (you)" : ""}</b><small>Inventory: ${entry.inventory}${resets}</small></span>
      ${badge}
      <span class="lb-score">${formatTally(entry.score)}</span>
    </div>`;
  }).join("");
}

function playerCountHtml() {
  if (ui.online == null) return "";
  const label = ui.online === 1 ? "1 player online" : `${ui.online} players online`;
  return `<span class="player-count" title="People on the site right now">${esc(label)}</span>`;
}

function noticeHtml() {
  return ui.notice ? `<div class="notice" role="status">${esc(ui.notice)}</div>` : "";
}

function menuHtml() {
  const counts = [3, 4, 5].map((count) => `<button class="btn ${ui.count === count ? "on" : ""}" data-act="count" data-count="${count}">${count} players</button>`).join("");
  const stacks = [12, 30].map((stack) => `<button class="btn ${ui.stack === stack ? "on" : ""}" data-act="stack" data-stack="${stack}">${stack === 30 ? "30 chips, match rules" : "12 chips, quicker"}</button>`).join("");
  return `<header class="top">
      <div class="brand">
        <div class="eyebrow">BlackPoker</div>
        <h1>Hit <span>or</span> Stay</h1>
        <p class="tag">Closest to the limit takes the pot.</p>
      </div>
      <div class="top-actions">
        ${playerCountHtml()}
        <button class="btn" data-act="rules">Rules</button>
      </div>
    </header>
    ${noticeHtml()}
    <div class="menu">
      <section class="panel">
        <h2>Take a seat</h2>
        <p class="lede">You get three cards, show one, then bet, hit or stay, and bet again. Go over the limit and the hand is a bust. A −1 can drag you back under.</p>
        <label class="field" for="pname">Your name</label>
        <input id="pname" type="text" maxlength="18" value="${esc(ui.name)}" />
        <div class="choices" style="margin-top:16px">${counts}</div>
        <div class="choices">${stacks}</div>
        <div class="choices">
          <button class="btn primary" data-act="start">Practise against bots</button>
          <button class="btn" data-act="create-room" data-public="0" ${ui.busy ? "disabled" : ""}>Create private room</button>
          <button class="btn" data-act="create-room" data-public="1" ${ui.busy ? "disabled" : ""}>Create public table</button>
        </div>
        <p class="fine">Rooms use the player count and chips above. Seats nobody takes are filled with bots when the host starts.</p>
      </section>
      <section class="panel">
        <h2>Your profile &amp; look</h2>
        ${profileHtml()}
        <p class="lede">Everyone starts plain with 30 chips. Weekly top 10 unlock crown items for your avatar.</p>
        ${studioHtml()}
      </section>
      <section class="panel wide">
        <div class="list-head">
          <h2>Weekly leaderboard</h2>
          <div class="choices" style="margin:0">
            ${ui.board ? `<span class="meta">Resets in ${esc(formatWeekLeft(ui.board.endsAt))}</span>` : ""}
            <button class="btn tiny" data-act="refresh-board">Refresh</button>
          </div>
        </div>
        <p class="fine" style="margin:4px 0 12px">Only chips above 30 count toward the tally. Rewards at week end: 1st Gold · 2nd Silver · 3rd Bronze · 4th–7th Diamond · 8th–10th Emerald Crown.</p>
        <div id="lb-list" class="lb-list">${leaderboardHtml()}</div>
      </section>
      <section class="panel wide">
        <h2>Play online</h2>
        <div class="online-grid">
          <div>
            <label class="field" for="jcode">Join with a code</label>
            <div class="join-row">
              <input id="jcode" type="text" maxlength="5" autocomplete="off" spellcheck="false" placeholder="ABCDE" value="${esc(ui.joinCode)}" />
              <button class="btn primary" data-act="join-code">Join</button>
            </div>
          </div>
          <div>
            <div class="list-head"><span class="field">Open tables</span><button class="btn tiny" data-act="refresh-rooms">Refresh</button></div>
            <div id="room-list" class="room-list">${roomListHtml()}</div>
          </div>
        </div>
      </section>
    </div>
    ${ui.rules ? rulesHtml() : ""}`;
}

function connectionHtml() {
  if (!online || online.status === "open") return "";
  const text = online.status === "connecting" ? "Connecting to the table…" : "Connection lost. Reconnecting…";
  return `<div class="notice" role="status">${text}</div>`;
}

function roomHtml() {
  const room = online.room;
  const host = online.you?.host;
  const header = `<header class="top">
      <div class="brand">
        <div class="eyebrow">BlackPoker</div>
        <h1>Hit <span>or</span> Stay</h1>
        <p class="tag">Waiting room</p>
      </div>
      <div class="top-actions">
        <button class="btn tiny" data-act="rules">Rules</button>
        <button class="btn tiny" data-act="leave">Leave</button>
      </div>
    </header>`;
  if (!room) return `${header}${connectionHtml()}`;
  const seats = room.members.map((member) => `<div class="room-seat">
      <span class="avatar">${avatarMarkup(member.avatar)}</span>
      <span class="room-info"><b>${esc(member.name)}${member.you ? " (you)" : ""}</b><small>${member.host ? "Host" : "Player"}${member.connected ? "" : " · away"}</small></span>
    </div>`);
  for (let seat = room.members.length; seat < room.seats; seat += 1) {
    seats.push(`<div class="room-seat open"><span class="avatar"></span><span class="room-info"><b>Open seat</b><small>A bot sits here if nobody joins</small></span></div>`);
  }
  const bots = Math.max(0, room.seats - room.members.length);
  const hostName = room.members.find((member) => member.host)?.name ?? "the host";
  const controls = host
    ? `<span class="field">Table size</span>
      <div class="choices">${[3, 4, 5].map((count) => `<button class="btn tiny ${room.seats === count ? "on" : ""}" data-act="room-seats" data-count="${count}" ${count < room.members.length ? "disabled" : ""}>${count} seats</button>`).join("")}</div>
      <span class="field">Chips</span>
      <div class="choices">${[12, 30].map((stack) => `<button class="btn tiny ${room.stack === stack ? "on" : ""}" data-act="room-stack" data-stack="${stack}">${stack} chips</button>`).join("")}</div>
      <span class="field">Who can join</span>
      <div class="choices">
        <button class="btn tiny ${room.public ? "" : "on"}" data-act="room-public" data-public="0">Invite only</button>
        <button class="btn tiny ${room.public ? "on" : ""}" data-act="room-public" data-public="1">Listed in the lobby</button>
      </div>
      <button class="btn primary" data-act="room-start">${bots ? `Start with ${bots} bot${bots > 1 ? "s" : ""}` : "Start the game"}</button>`
    : `<p class="coach">Waiting for ${esc(hostName)} to start. ${room.stack} chips, ${room.seats} seats.</p>`;
  const waitNote = room.public && online.deadlineAt
    ? ` Bots fill empty seats in ${countdownHtml()} if no one joins.`
    : "";
  return `${header}
    ${connectionHtml()}
    ${noticeHtml()}
    <div class="menu">
      <section class="panel">
        <span class="field">Room code</span>
        <div class="room-code">${esc(room.code)}</div>
        <p class="lede">${room.public ? "Listed in the lobby, so anyone can join." : "Invite only. Share the code or the link."}${waitNote}</p>
        <div class="choices"><button class="btn tiny" data-act="copy-link">Copy invite link</button></div>
        <div class="room-seats">${seats.join("")}</div>
        ${controls}
      </section>
      <section class="panel">
        <h2>Your look</h2>
        <p class="lede">Changes show up for everyone in the room.</p>
        ${studioHtml()}
      </section>
    </div>
    ${ui.rules ? rulesHtml() : ""}`;
}

function pace() {
  if (online) return 1;
  return ui.delay <= 400 ? 0.55 : 1;
}

function render() {
  const state = current();
  fx = plan(state, pace());
  let html;
  if (online) html = state ? gameHtml(state) : roomHtml();
  else html = match ? gameHtml(match) : menuHtml();
  app.innerHTML = `<div class="shell">${html}</div>`;
  const log = app.querySelector(".log");
  if (log) log.scrollTop = log.scrollHeight;
  if (state) play(app, fx, pace());
  remember(state);
}

function pump() {
  render();
  if (!match) return;
  if (match.phase === "showdown" || match.phase === "over") return;
  const actor = match.players[match.turn];
  if (!actor || actor.isHuman) return;
  const stamp = ++token;
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (stamp !== token || !match) return;
    try {
      apply(match, match.turn, decide(match, match.turn));
      pump();
    } catch (error) {
      console.error(error);
      render();
    }
  }, ui.delay + fx.busy);
}

function cleanName() {
  const name = (ui.name || "").trim().slice(0, 18) || "You";
  ui.name = name;
  localStorage.setItem(NAME_KEY, name);
  return name;
}

function startMatch() {
  clearTimeout(timer);
  token += 1;
  ui.rules = false;
  ui.notice = "";
  const name = cleanName();
  const names = [name, ...BOTS.slice(0, ui.count - 1)];
  match = createMatch({ names, stack: ui.stack });
  match.you = 0;
  match.players.forEach((player, index) => {
    player.avatar = index === 0 ? sanitizeAvatar(ui.avatar) : plainAvatar();
  });
  saveAvatar();
  startRound(match);
  pump();
}

function onAct(action) {
  if (online) {
    if (action.type !== "next") online.conn.send({ type: "act", action });
    return;
  }
  if (!match) return;
  if (action.type === "next") {
    if (match.phase !== "showdown") return;
  } else if (match.phase === "over" || match.turn !== 0) return;
  const stamp = ++token;
  clearTimeout(timer);
  try {
    apply(match, 0, action);
    if (stamp === token) pump();
  } catch (error) {
    console.error(error);
    render();
  }
}

function setRoomParam(code) {
  const url = new URL(location.href);
  if (code) url.searchParams.set("room", code);
  else url.searchParams.delete("room");
  history.replaceState(null, "", url);
}

function toast(message) {
  let el = document.querySelector(".toast");
  if (!el) {
    el = document.createElement("div");
    el.className = "toast";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 2600);
}

function helloPayload() {
  return { name: cleanName(), avatar: sanitizeAvatar(ui.avatar) };
}

function enterRoom(code) {
  leaveRoom();
  clearTimeout(timer);
  token += 1;
  match = null;
  ui.notice = "";
  ui.rules = false;
  const session = { code, room: null, you: null, view: null, status: "connecting", deadlineAt: 0, conn: null };
  online = session;
  session.conn = joinRoom(code, helloPayload, (event) => {
    if (online !== session) return;
    if (event.type === "status") {
      if (session.status !== event.status) {
        session.status = event.status;
        render();
      }
      return;
    }
    if (event.type === "error") {
      if (event.fatal) {
        leaveRoom();
        ui.notice = event.message;
        render();
        refreshRooms();
      } else toast(event.message);
      return;
    }
    if (event.type === "state") {
      session.room = event.room;
      session.you = event.you;
      session.view = event.view;
      session.deadlineAt = event.room.deadlineIn ? Date.now() + event.room.deadlineIn : 0;
      render();
    }
  });
  setRoomParam(code);
  render();
}

function leaveRoom() {
  if (!online) return;
  online.conn?.close();
  online = null;
  setRoomParam(null);
}

async function refreshRooms() {
  if (online || match) return;
  try {
    ui.rooms = await listRooms();
    ui.roomsError = "";
  } catch {
    ui.roomsError = "Could not reach the lobby. Online play needs the hosted site or wrangler dev.";
  }
  const list = document.querySelector("#room-list");
  if (list && !online && !match) list.innerHTML = roomListHtml();
}

async function refreshBoard() {
  if (online || match) return;
  try {
    const data = await fetchLeaderboard();
    ui.board = data;
    ui.boardError = "";
    if (data.me) ui.profile = data.me;
  } catch {
    ui.boardError = "Could not load the weekly leaderboard.";
  }
  if (!online && !match) render();
}

async function syncMe() {
  try {
    ui.profile = await syncProfile(cleanName(), sanitizeAvatar(ui.avatar));
  } catch {
    // Offline or static preview
  }
}

async function newRoom(isPublic) {
  if (ui.busy) return;
  cleanName();
  saveAvatar();
  ui.busy = true;
  ui.notice = "";
  render();
  try {
    const code = await createRoom({ public: isPublic, seats: ui.count, stack: ui.stack });
    ui.busy = false;
    enterRoom(code);
  } catch (error) {
    ui.busy = false;
    ui.notice = error.message;
    render();
  }
}

function joinCode(value) {
  const code = cleanCode(value);
  if (code.length !== 5) {
    ui.notice = "Room codes are five letters or numbers.";
    render();
    return;
  }
  cleanName();
  saveAvatar();
  enterRoom(code);
}

function copyInvite() {
  if (!online) return;
  const link = `${location.origin}/?room=${online.code}`;
  navigator.clipboard?.writeText(link).then(
    () => toast("Invite link copied."),
    () => toast(link),
  );
}

function lookChanged() {
  saveAvatar();
  syncMe();
  if (online?.room?.status === "waiting") online.conn.send({ type: "hello", id: playerId(), ...helloPayload() });
  render();
}

app.addEventListener("input", (event) => {
  if (event.target.id === "pname") ui.name = event.target.value;
  if (event.target.id === "jcode") {
    ui.joinCode = cleanCode(event.target.value);
    if (event.target.value !== ui.joinCode) event.target.value = ui.joinCode;
  }
  if (event.target.id === "bet-range" || event.target.id === "bet-amt") {
    const max = Number(event.target.max) || 1;
    const val = Math.min(max, Math.max(1, Math.floor(Number(event.target.value) || 1)));
    ui.bet = val;
    const range = app.querySelector("#bet-range");
    const num = app.querySelector("#bet-amt");
    const btn = app.querySelector("#bet-go");
    if (range && range !== event.target) range.value = String(val);
    if (num && num !== event.target) num.value = String(val);
    if (btn) btn.textContent = btn.textContent.replace(/\+\d+/, `+${val}`);
  }
});

app.addEventListener("keydown", (event) => {
  if (event.target.id === "jcode" && event.key === "Enter") joinCode(event.target.value);
});

app.addEventListener("click", (event) => {
  const target = event.target.closest("[data-act]");
  if (!target || target.disabled) return;
  const act = target.dataset.act;
  if (act === "sheet") {
    event.stopPropagation();
    return;
  }
  if (act === "rules") {
    ui.rules = true;
    render();
    return;
  }
  if (act === "close-rules") {
    ui.rules = false;
    render();
    return;
  }
  if (act === "count") {
    ui.count = Number(target.dataset.count);
    render();
    return;
  }
  if (act === "stack") {
    ui.stack = Number(target.dataset.stack);
    render();
    return;
  }
  if (act === "speed") {
    ui.delay = Number(target.dataset.delay);
    render();
    return;
  }
  if (act === "look-mode") {
    const mode = target.dataset.mode;
    ui.lookMode = mode;
    if (mode === "plain") ui.avatar = plainAvatar();
    if (mode === "random") {
      ui.gallery = [0, 1, 2, 3].map(() => randomAvatar());
      ui.avatar = sanitizeAvatar(ui.gallery[0]);
    }
    lookChanged();
    return;
  }
  if (act === "look-gallery") {
    const look = ui.gallery[Number(target.dataset.index)];
    if (look) ui.avatar = sanitizeAvatar(look);
    lookChanged();
    return;
  }
  if (act === "look-slot") {
    ui.lookMode = "custom";
    ui.avatar = sanitizeAvatar({ ...ui.avatar, [target.dataset.slot]: target.dataset.id });
    lookChanged();
    return;
  }
  if (act === "create-room") {
    newRoom(target.dataset.public === "1");
    return;
  }
  if (act === "join-code") {
    joinCode(app.querySelector("#jcode")?.value ?? ui.joinCode);
    return;
  }
  if (act === "join-room") {
    cleanName();
    saveAvatar();
    enterRoom(cleanCode(target.dataset.code));
    return;
  }
  if (act === "refresh-rooms") {
    refreshRooms();
    return;
  }
  if (act === "refresh-board") {
    refreshBoard();
    return;
  }
  if (act === "reset-chips") {
    resetInventory().then(
      (profile) => {
        ui.profile = profile;
        toast("Inventory reset to 30 chips.");
        refreshBoard();
      },
      (error) => toast(error.message),
    );
    return;
  }
  if (act === "copy-link") {
    copyInvite();
    return;
  }
  if (act === "leave") {
    if (online) {
      online.conn?.send({ type: "leave" });
      leaveRoom();
    } else if (match) {
      clearTimeout(timer);
      token += 1;
      match = null;
    }
    render();
    refreshRooms();
    setTimeout(refreshBoard, 250);
    return;
  }
  if (act === "room-seats") {
    online?.conn.send({ type: "settings", seats: Number(target.dataset.count) });
    return;
  }
  if (act === "room-stack") {
    online?.conn.send({ type: "settings", stack: Number(target.dataset.stack) });
    return;
  }
  if (act === "room-public") {
    online?.conn.send({ type: "settings", public: target.dataset.public === "1" });
    return;
  }
  if (act === "room-start") {
    online?.conn.send({ type: "start" });
    return;
  }
  if (act === "start" || act === "again") {
    if (online) online.conn.send({ type: "start" });
    else startMatch();
    return;
  }
  if (act === "reveal") onAct({ type: "reveal", cardId: Number(target.dataset.id) });
  else if (act === "raise") onAct({ type: "raise", amount: Number(target.dataset.amount) });
  else if (act === "raise-custom") onAct({ type: "raise", amount: ui.bet });
  else if (act === "call" || act === "fold" || act === "hit" || act === "stay" || act === "next") onAct({ type: act });
});

document.addEventListener("keydown", (event) => {
  const state = current();
  if (!state || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target.matches("input, textarea")) return;
  const key = event.key.toLowerCase();
  if (key === "escape" && ui.rules) {
    ui.rules = false;
    render();
    return;
  }
  if (!online && state.phase === "showdown" && (key === "enter" || key === " ")) {
    event.preventDefault();
    onAct({ type: "next" });
    return;
  }
  if (state.turn !== me(state)) return;
  if (state.phase === "hit" && key === "h") onAct({ type: "hit" });
  if (state.phase === "hit" && key === "s") onAct({ type: "stay" });
  if ((state.phase === "bet1" || state.phase === "bet2") && key === "f") onAct({ type: "fold" });
  if ((state.phase === "bet1" || state.phase === "bet2") && key === "c") onAct({ type: "call" });
  if ((state.phase === "bet1" || state.phase === "bet2") && key === "r") onAct({ type: "raise", amount: 1 });
});

setInterval(() => {
  for (const el of document.querySelectorAll("[data-deadline]")) {
    el.textContent = formatClock(Number(el.dataset.deadline));
  }
}, 250);

setInterval(refreshRooms, 6000);

async function beatPresence() {
  try {
    const count = await pingPresence();
    if (ui.online !== count) {
      ui.online = count;
      if (!online && !match) {
        const chip = document.querySelector(".player-count");
        if (chip) chip.outerHTML = playerCountHtml();
        else render();
      }
    }
  } catch {
    // The count is optional; the menu still works without it.
  }
}

beatPresence();
setInterval(beatPresence, 20_000);

function saveAvatar() {
  localStorage.setItem(LOOK_KEY, JSON.stringify(sanitizeAvatar(ui.avatar)));
}

function loadAvatar() {
  try {
    return sanitizeAvatar(JSON.parse(localStorage.getItem(LOOK_KEY)));
  } catch {
    return plainAvatar();
  }
}

ui.avatar = loadAvatar();
ui.lookMode = sameAvatar(ui.avatar, plainAvatar()) ? "plain" : "custom";
ui.name = localStorage.getItem(NAME_KEY) || ui.name;

const invited = cleanCode(new URLSearchParams(location.search).get("room"));
if (invited.length === 5) {
  syncMe();
  enterRoom(invited);
} else {
  render();
  refreshRooms();
  syncMe().then(refreshBoard);
}
