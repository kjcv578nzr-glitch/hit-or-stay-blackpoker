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

const BOTS = ["Vesper", "Rook", "Nyx", "Calder"];
const app = document.querySelector("#app");

const LOOK_KEY = "blackpoker-avatar";

const ui = {
  name: "You",
  count: 5,
  stack: 30,
  delay: 680,
  rules: false,
  avatar: plainAvatar(),
  lookMode: "plain",
  gallery: [],
};

let match = null;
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

function sumClass(sum, limit) {
  if (sum > limit) return "bad";
  if (sum === limit) return "perfect";
  if (limit - sum <= 2) return "close";
  return "";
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
  const you = state.players[0];
  if (state.phase === "over") return `${state.champion} holds every chip.`;
  if (state.phase === "showdown") return "Closest total at or under the limit wins. A tied total goes to the longer hand.";
  if (you.eliminated) return "You are out. The table plays on until one stack remains.";
  const actor = state.players[state.turn];
  if (!actor?.isHuman) {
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
  const status = acting
    ? `<span class="thinking">Thinking<i></i><i></i><i></i></span>`
    : esc(player.lastAction || "");
  return `<article class="${cls}" data-seat="${player.seat}"${bust ? " data-bust" : ""}>
    <div class="seat-top"><span class="who"><span class="avatar">${avatarMarkup(player.avatar)}</span><span class="name">${esc(player.name)}</span></span><span class="chips" data-chips-seat="${player.seat}">Chips: <b>${player.chips}</b></span></div>
    <div class="statline"><span class="meta">${winBadge || esc(flag)}</span><span class="bubble">${status}</span></div>
    <div class="card-groups">${cards}</div>
    <div class="bubble">${esc(line)}</div>
  </article>`;
}

function unseenHtml(state) {
  const counts = unseenCounts(state, 0);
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
  const you = state.players[0];
  const yourTurn = state.turn === 0 && !you.eliminated;
  if (state.phase === "over") {
    return `<button class="btn primary" data-act="again">Play again</button>`;
  }
  if (state.phase === "showdown") return `<button class="btn primary" data-act="next">Next round</button>`;
  if (!yourTurn) return `<button class="btn" disabled>Waiting</button>`;
  if (state.phase === "reveal") return `<span class="coach">Click one of your cards.</span>`;
  if (state.phase === "hit") {
    return `<div class="action-row">
      <button class="btn primary" data-act="hit">Hit</button>
      <button class="btn" data-act="stay">Stay</button>
    </div><span class="coach">H hit · S stay</span>`;
  }
  const info = bettingInfo(state, 0);
  const callLabel = info.toCall === 0 ? "Check" : `Call ${info.toCall}`;
  const raises = [];
  if (info.maxBump >= 1) raises.push(`<button class="btn" data-act="raise" data-amount="1">+1</button>`);
  if (info.maxBump >= 5) raises.push(`<button class="btn" data-act="raise" data-amount="5">+5</button>`);
  if (info.maxBump > 1) raises.push(`<button class="btn" data-act="raise" data-amount="${info.maxBump}">Max ${info.maxBump}</button>`);
  return `<div class="action-row">
      <button class="btn danger" data-act="fold">Fold</button>
      <button class="btn primary" data-act="call">${callLabel}</button>
      ${raises.join("")}
    </div><span class="coach">F fold · C ${info.toCall === 0 ? "check" : "call"} · R +1</span>`;
}

function gameHtml(state) {
  const you = state.players[0];
  const yourSum = you.cards.length ? handSum(you.cards) : null;
  const yourTurn = state.turn === 0 && !you.eliminated && state.phase !== "showdown" && state.phase !== "over";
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
  const opponents = state.players.filter((player) => !player.isHuman).map((player) => seatHtml(player, state)).join("");
  const log = state.log.slice(-18).map((entry) => `<li><span class="rn">R${entry.round}</span> ${esc(entry.msg)}</li>`).join("");
  const showingAward = state.phase === "showdown" || state.phase === "over";
  const youWon = showingAward && state.result?.seats?.includes(0);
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
      <div class="top-actions">
        <button class="btn tiny ${ui.delay > 400 ? "on" : ""}" data-act="speed" data-delay="680">Watch</button>
        <button class="btn tiny ${ui.delay <= 400 ? "on" : ""}" data-act="speed" data-delay="200">Quick</button>
        <button class="btn tiny" data-act="rules">Rules</button>
        <button class="btn tiny" data-act="again">New game</button>
      </div>
    </header>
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
    <section class="dock ${yourTurn ? "turn" : ""} ${youWon ? "winner" : ""}" data-seat="0"${youBust ? " data-bust" : ""}>
      ${champion}
      <div class="dock-grid">
        <div class="you-id">
        <div class="avatar avatar-lg">${avatarMarkup(you.avatar)}</div>
        <div class="you-total">
          <span>${youWon ? `<span class="win-badge">${state.result.seats.length > 1 ? "Split Pot" : "Winner"}</span> ` : ""}${esc(you.name)} · <span class="chips" data-chips-seat="0">Chips: <b>${you.chips}</b></span></span>
          <strong class="${yourSum === null ? "" : sumClass(yourSum, state.limit)}">${yourSum === null ? "—" : yourSum}</strong>
          <span>${you.seat === state.first ? "You act first · " : ""}Your total</span>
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
      <p>Five players, or fewer if you set a smaller table. Each starts with the stack you chose. Last stack standing wins.</p>
      <table><thead><tr><th>Card</th><th>Copies</th></tr></thead><tbody>${rows}</tbody></table>
      <ol class="steps">
        <li>Everyone posts the ante. It starts at 1 and rises by 1 every 10 rounds.</li>
        <li>An 8-sided roll from 5 to 12 sets the limit. Three cards each. You reveal one.</li>
        <li>Bet, then hit or stay, then bet again. A hit is dealt face up. You may hit more than once. −1 lowers your total.</li>
        <li>Busts lose. Closest to the limit wins. The same total goes to whoever has more cards. If that is tied too, or everyone busts, the pot splits. An odd chip goes to the tied player nearest first-to-act.</li>
        <li>A betting round cannot go above the shortest stack still in the match. Folded players still count toward that cap.</li>
      </ol>
      <p class="fine">Piece bonuses from the show are left out. If everyone else folds, the last player takes the pot without showing. This is a personal demo and is not affiliated with the show.</p>
      <button class="btn" data-act="close-rules">Close</button>
    </article>
  </div>`;
}

function slotRow(slot) {
  const buttons = CATALOG[slot].map((item) => {
    const on = ui.avatar[slot] === item.id ? "on" : "";
    return `<button class="btn tiny ${on}" data-act="look-slot" data-slot="${slot}" data-id="${item.id}">${esc(item.label)}</button>`;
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

function menuHtml() {
  const counts = [3, 4, 5].map((count) => `<button class="btn ${ui.count === count ? "on" : ""}" data-act="count" data-count="${count}">${count} players</button>`).join("");
  const stacks = [12, 30].map((stack) => `<button class="btn ${ui.stack === stack ? "on" : ""}" data-act="stack" data-stack="${stack}">${stack === 30 ? "30 chips, match rules" : "12 chips, quicker"}</button>`).join("");
  return `<header class="top">
      <div class="brand">
        <div class="eyebrow">BlackPoker</div>
        <h1>Hit <span>or</span> Stay</h1>
        <p class="tag">A browser table. Closest to the limit takes the pot.</p>
      </div>
      <div class="top-actions"><button class="btn" data-act="rules">Rules</button></div>
    </header>
    <div class="menu">
      <section class="panel">
        <h2>Take a seat</h2>
        <p class="lede">You get three cards, show one, then bet, hit or stay, and bet again. Go over the limit and the hand is a bust. A −1 can drag you back under.</p>
        <label class="field" for="pname">Your name</label>
        <input id="pname" type="text" maxlength="18" value="${esc(ui.name)}" />
        <div class="choices" style="margin-top:16px">${counts}</div>
        <div class="choices">${stacks}</div>
        <button class="btn primary" data-act="start">Deal the first hand</button>
      </section>
      <section class="panel">
        <h2>Your look</h2>
        <p class="lede">Everyone starts plain. Build a look, or pick one of four generated portraits. Items sit on top of the base, so the same face can wear something new later.</p>
        ${studioHtml()}
      </section>
    </div>
    ${ui.rules ? rulesHtml() : ""}`;
}

function pace() {
  return ui.delay <= 400 ? 0.55 : 1;
}

function render() {
  fx = plan(match, pace());
  app.innerHTML = `<div class="shell">${match ? gameHtml(match) : menuHtml()}</div>`;
  const log = app.querySelector(".log");
  if (log) log.scrollTop = log.scrollHeight;
  if (match) play(app, fx, pace());
  remember(match);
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

function startMatch() {
  clearTimeout(timer);
  token += 1;
  ui.rules = false;
  const name = (ui.name || "").trim().slice(0, 18) || "You";
  ui.name = name;
  const names = [name, ...BOTS.slice(0, ui.count - 1)];
  match = createMatch({ names, stack: ui.stack });
  match.players.forEach((player, index) => {
    player.avatar = index === 0 ? sanitizeAvatar(ui.avatar) : plainAvatar();
  });
  saveAvatar();
  startRound(match);
  pump();
}

function onAct(action) {
  if (!match) return;
  if (action.type === "next") {
    if (match.phase !== "showdown") return;
  } else if (match.phase === "over") return;
  else if (match.turn !== 0 || match.players[0].eliminated && action.type !== "next") {
    if (!(action.type === "next" && match.phase === "showdown")) return;
  }
  const stamp = ++token;
  clearTimeout(timer);
  try {
    apply(match, action.type === "next" ? 0 : 0, action);
    if (stamp === token) pump();
  } catch (error) {
    console.error(error);
    render();
  }
}

app.addEventListener("input", (event) => {
  if (event.target.id === "pname") ui.name = event.target.value;
});

app.addEventListener("click", (event) => {
  const target = event.target.closest("[data-act]");
  if (!target) return;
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
    saveAvatar();
    render();
    return;
  }
  if (act === "look-gallery") {
    const look = ui.gallery[Number(target.dataset.index)];
    if (look) ui.avatar = sanitizeAvatar(look);
    saveAvatar();
    render();
    return;
  }
  if (act === "look-slot") {
    ui.lookMode = "custom";
    ui.avatar = sanitizeAvatar({ ...ui.avatar, [target.dataset.slot]: target.dataset.id });
    saveAvatar();
    render();
    return;
  }
  if (act === "start" || act === "again") {
    startMatch();
    return;
  }
  if (act === "reveal") onAct({ type: "reveal", cardId: Number(target.dataset.id) });
  else if (act === "raise") onAct({ type: "raise", amount: Number(target.dataset.amount) });
  else if (act === "call" || act === "fold" || act === "hit" || act === "stay" || act === "next") onAct({ type: act });
});

document.addEventListener("keydown", (event) => {
  if (!match || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target.matches("input, textarea")) return;
  const key = event.key.toLowerCase();
  if (key === "escape" && ui.rules) {
    ui.rules = false;
    render();
    return;
  }
  if (match.phase === "showdown" && (key === "enter" || key === " ")) {
    event.preventDefault();
    onAct({ type: "next" });
    return;
  }
  if (match.turn !== 0) return;
  if (match.phase === "hit" && key === "h") onAct({ type: "hit" });
  if (match.phase === "hit" && key === "s") onAct({ type: "stay" });
  if ((match.phase === "bet1" || match.phase === "bet2") && key === "f") onAct({ type: "fold" });
  if ((match.phase === "bet1" || match.phase === "bet2") && key === "c") onAct({ type: "call" });
  if ((match.phase === "bet1" || match.phase === "bet2") && key === "r") onAct({ type: "raise", amount: 1 });
});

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

render();
