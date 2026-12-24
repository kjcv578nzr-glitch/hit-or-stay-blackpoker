import { DurableObject } from "cloudflare:workers";
import { decide } from "../public/ai.js";
import { randomAvatar, sanitizeAvatar } from "../public/avatar.js";
import { apply, bettingInfo, createMatch, startRound } from "../public/engine.js";

const BOT_NAMES = ["Vesper", "Rook", "Nyx", "Calder", "Sable"];
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const MAX_SEATS = 5;
const TURN_MS = 30_000;
const AWAY_TURN_MS = 8_000;
const BOT_MS = 1_100;
const NEW_ROUND_MS = 1_600;
const SHOWDOWN_MS = 7_000;
const WAIT_MS = 10 * 60_000;
const IDLE_MS = 10 * 60_000;
const LOBBY_TTL_MS = 30 * 60_000;
const START_CHIPS = 30;
const ALL_CROWNS = ["crown-gold", "crown-silver", "crown-bronze", "crown-diamond", "crown-emerald"];

function weekInfo(now = Date.now()) {
  const d = new Date(now);
  const day = (d.getUTCDay() + 6) % 7;
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
  return { id: new Date(start).toISOString().slice(0, 10), start, endsAt: start + 7 * 86_400_000 };
}

function crownForRank(rank) {
  if (rank === 1) return "crown-gold";
  if (rank === 2) return "crown-silver";
  if (rank === 3) return "crown-bronze";
  if (rank >= 4 && rank <= 7) return "crown-diamond";
  if (rank >= 8 && rank <= 10) return "crown-emerald";
  return null;
}

function cleanPlayerId(value) {
  return typeof value === "string" && /^[\w-]{8,64}$/.test(value) ? value : null;
}

function rng() {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
}

function newCode() {
  let code = "";
  for (let i = 0; i < 5; i += 1) code += CODE_CHARS[Math.floor(rng() * CODE_CHARS.length)];
  return code;
}

function cleanName(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 18) || "Guest";
}

function cleanSeats(value) {
  const seats = Math.floor(Number(value));
  return Number.isInteger(seats) ? Math.min(MAX_SEATS, Math.max(3, seats)) : 5;
}

function cleanStack(value) {
  return Number(value) === 12 ? 12 : 30;
}

function cleanAction(action) {
  if (!action || typeof action !== "object") return null;
  const { type } = action;
  if (type === "reveal") return { type, cardId: Math.floor(Number(action.cardId)) };
  if (type === "raise") return { type, amount: Math.floor(Number(action.amount)) };
  if (["call", "fold", "hit", "stay"].includes(type)) return { type };
  return null;
}

/** What the table does for a human who runs out of time: show a card, check or fold, stay. */
function timeoutAction(match, seat) {
  if (match.phase === "reveal") return { type: "reveal" };
  if (match.phase === "hit") return { type: "stay" };
  return bettingInfo(match, seat).toCall === 0 ? { type: "call" } : { type: "fold" };
}

function uniqueNames(names) {
  const used = new Set();
  return names.map((name) => {
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = `${name.slice(0, 15)} ${n}`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/rooms" && request.method === "GET") {
      const rooms = await env.LOBBY.getByName("lobby").list();
      return Response.json({ rooms }, { headers: { "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/api/presence" && request.method === "GET") {
      const count = await env.LOBBY.getByName("lobby").onlineCount();
      return Response.json({ count }, { headers: { "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/api/presence" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const id = cleanPlayerId(body.id);
      if (!id) return Response.json({ error: "Missing player id." }, { status: 400 });
      const count = await env.LOBBY.getByName("lobby").touch(id);
      return Response.json({ count }, { headers: { "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/api/leaderboard" && request.method === "GET") {
      const id = cleanPlayerId(url.searchParams.get("id"));
      const data = await env.LEADERBOARD.getByName("global").board(id);
      return Response.json(data, { headers: { "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/api/profile/sync" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const id = cleanPlayerId(body.id);
      if (!id) return Response.json({ error: "Missing player id." }, { status: 400 });
      const profile = await env.LEADERBOARD.getByName("global").syncProfile(id, body.name, body.avatar);
      return Response.json(profile, { headers: { "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/api/profile/reset" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const id = cleanPlayerId(body.id);
      if (!id) return Response.json({ error: "Missing player id." }, { status: 400 });
      const result = await env.LEADERBOARD.getByName("global").resetChips(id);
      if (result.error) return Response.json(result, { status: 400 });
      return Response.json(result, { headers: { "Cache-Control": "no-store" } });
    }
    if (url.pathname === "/api/rooms" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const code = newCode();
        if (await env.ROOMS.getByName(code).create(code, body)) return Response.json({ code });
      }
      return Response.json({ error: "Could not create a room. Try again." }, { status: 503 });
    }
    const socket = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})\/ws$/);
    if (socket) {
      if (request.headers.get("Upgrade") !== "websocket") {
        return Response.json({ error: "Expected a WebSocket upgrade." }, { status: 426 });
      }
      return env.ROOMS.getByName(socket[1]).fetch(request);
    }
    if (url.pathname.startsWith("/api/")) return Response.json({ error: "Not found." }, { status: 404 });
    return env.ASSETS.fetch(request);
  },
};

/** Directory of public tables that are still waiting for players. */
export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS rooms (code TEXT PRIMARY KEY, info TEXT NOT NULL, updated INTEGER NOT NULL)",
      );
      ctx.storage.sql.exec(
        "CREATE TABLE IF NOT EXISTS presence (id TEXT PRIMARY KEY, seen INTEGER NOT NULL)",
      );
    });
  }

  touch(id) {
    const now = Date.now();
    this.ctx.storage.sql.exec(
      "INSERT INTO presence (id, seen) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET seen = excluded.seen",
      id,
      now,
    );
    return this.onlineCount();
  }

  onlineCount() {
    const cutoff = Date.now() - 45_000;
    this.ctx.storage.sql.exec("DELETE FROM presence WHERE seen < ?", cutoff);
    return this.ctx.storage.sql.exec("SELECT COUNT(*) AS n FROM presence").toArray()[0]?.n ?? 0;
  }

  update(code, info) {
    this.ctx.storage.sql.exec(
      "INSERT INTO rooms (code, info, updated) VALUES (?, ?, ?) ON CONFLICT(code) DO UPDATE SET info = excluded.info, updated = excluded.updated",
      code,
      JSON.stringify(info),
      Date.now(),
    );
  }

  remove(code) {
    this.ctx.storage.sql.exec("DELETE FROM rooms WHERE code = ?", code);
  }

  list() {
    this.ctx.storage.sql.exec("DELETE FROM rooms WHERE updated < ?", Date.now() - LOBBY_TTL_MS);
    return this.ctx.storage.sql
      .exec("SELECT info FROM rooms ORDER BY updated DESC LIMIT 30")
      .toArray()
      .map((row) => JSON.parse(row.info));
  }
}

/**
 * One table. Holds the full match, including the deck and every hole card, and sends each
 * player a view with other players' hidden cards stripped out.
 */
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    ctx.blockConcurrencyWhile(async () => {
      this.room = (await ctx.storage.get("room")) ?? null;
      if (this.room?.match) this.room.match.rng = rng;
    });
  }

  async create(code, options = {}) {
    if (this.room) return false;
    this.room = {
      code,
      public: Boolean(options.public),
      seats: cleanSeats(options.seats),
      stack: cleanStack(options.stack),
      status: "waiting",
      host: null,
      members: [],
      seatIds: [],
      match: null,
      matchId: 0,
      deadline: 0,
      idleSince: Date.now(),
    };
    await this.save();
    await this.schedule();
    return true;
  }

  async fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id: null });
    if (!this.room) {
      server.send(JSON.stringify({ type: "error", fatal: true, message: "That room does not exist or has closed." }));
      server.close(4004, "Room not found");
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (!this.room || typeof raw !== "string" || raw.length > 4096) return;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === "hello") {
      await this.hello(ws, msg);
      return;
    }
    const { id } = ws.deserializeAttachment() ?? {};
    if (!id) return;
    if (msg.type === "settings") await this.settings(id, msg);
    else if (msg.type === "start") await this.start(id);
    else if (msg.type === "act") await this.act(ws, id, cleanAction(msg.action));
    else if (msg.type === "leave") await this.leave(ws, id);
  }

  async webSocketClose(ws) {
    await this.drop(ws);
  }

  async webSocketError(ws) {
    await this.drop(ws);
  }

  async alarm() {
    const room = this.room;
    if (!room) return;
    const now = Date.now();
    if (this.connectedIds().size === 0) {
      if (now - room.idleSince >= IDLE_MS) {
        await this.ctx.storage.deleteAll();
        this.room = null;
        await this.lobby().remove(room.code);
        return;
      }
      await this.ctx.storage.setAlarm(room.idleSince + IDLE_MS);
      return;
    }
    if (room.status === "waiting") {
      if (!room.public || !room.deadline) return;
      if (now < room.deadline - 50) {
        await this.ctx.storage.setAlarm(room.deadline);
        return;
      }
      const host = this.hostId();
      if (host) await this.start(host);
      return;
    }
    if (room.status !== "playing" || !room.match) return;
    if (now < room.deadline - 50) {
      await this.ctx.storage.setAlarm(room.deadline);
      return;
    }
    const match = room.match;
    const round = match.round;
    if (match.phase === "showdown") {
      apply(match, 0, { type: "next" });
    } else {
      const seat = match.turn;
      const human = room.seatIds[seat];
      apply(match, seat, human ? timeoutAction(match, seat) : decide(match, seat));
      if (human) match.players[seat].lastAction += " (timed out)";
    }
    await this.changed(round);
  }

  async hello(ws, msg) {
    const room = this.room;
    const id = typeof msg.id === "string" && /^[\w-]{8,64}$/.test(msg.id) ? msg.id : null;
    if (!id) {
      this.fail(ws, "Missing player id.");
      return;
    }
    const name = cleanName(msg.name);
    const avatar = sanitizeAvatar(msg.avatar);
    let member = room.members.find((item) => item.id === id);
    if (!member) {
      if (room.status !== "waiting") {
        this.fail(ws, "That game has already started.");
        return;
      }
      if (room.members.length >= MAX_SEATS) {
        this.fail(ws, "That table is full.");
        return;
      }
      member = { id, name, avatar };
      room.members.push(member);
      if (room.seats < room.members.length) room.seats = room.members.length;
    } else if (room.status === "waiting") {
      member.name = name;
      member.avatar = avatar;
    }
    if (!room.host || !room.members.some((item) => item.id === room.host)) room.host = id;
    for (const other of this.ctx.getWebSockets()) {
      if (other !== ws && other.deserializeAttachment()?.id === id) {
        this.send(other, { type: "error", fatal: true, message: "You opened this table in another tab." });
        other.serializeAttachment({ id: null });
        other.close(4001, "Replaced");
      }
    }
    ws.serializeAttachment({ id });
    if (room.status === "playing" && room.match && this.isHumanTurn(id)) {
      room.deadline = Math.max(room.deadline, Date.now() + AWAY_TURN_MS);
    }
    this.syncWaitDeadline();
    await this.commit();
  }

  async settings(id, msg) {
    const room = this.room;
    if (room.status !== "waiting" || id !== this.hostId()) return;
    if (msg.seats !== undefined) room.seats = Math.max(room.members.length, cleanSeats(msg.seats));
    if (msg.stack !== undefined) room.stack = cleanStack(msg.stack);
    if (msg.public !== undefined) room.public = Boolean(msg.public);
    this.syncWaitDeadline();
    await this.commit();
  }

  async start(id) {
    const room = this.room;
    if (room.status === "playing" || id !== this.hostId()) return;
    const online = this.connectedIds();
    room.members = room.members.filter((member) => online.has(member.id));
    if (room.members.length === 0) return;
    room.host = id;
    const seats = Math.max(room.seats, room.members.length);
    const humanNames = room.members.map((member) => member.name);
    const taken = new Set(humanNames.map((name) => name.toLowerCase()));
    const bots = BOT_NAMES.filter((name) => !taken.has(name.toLowerCase())).slice(0, seats - room.members.length);
    const names = uniqueNames([...humanNames, ...bots]);
    const match = createMatch({ names, rng, stack: room.stack });
    match.players.forEach((player, seat) => {
      // Every seat is treated as an opponent by the engine so the log never prints a hidden total.
      player.isHuman = false;
      player.avatar = seat < room.members.length ? room.members[seat].avatar : randomAvatar(rng);
    });
    room.seatIds = [...room.members.map((member) => member.id), ...bots.map(() => null)];
    room.matchId += 1;
    room.scoredRound = 0;
    room.match = match;
    room.status = "playing";
    startRound(match);
    await this.changed(0);
  }

  async act(ws, id, action) {
    const room = this.room;
    if (!action || room.status !== "playing" || !room.match) return;
    const seat = room.seatIds.indexOf(id);
    if (seat < 0 || room.match.turn !== seat) return;
    const round = room.match.round;
    try {
      apply(room.match, seat, action);
    } catch (error) {
      console.error(JSON.stringify({ message: "apply failed", code: room.code, error: String(error) }));
      this.send(ws, { type: "error", message: "That move could not be played." });
      return;
    }
    await this.changed(round);
  }

  async leave(ws, id) {
    const room = this.room;
    if (!room) return;
    ws.serializeAttachment({ id: null });
    if (room.status === "waiting") {
      room.members = room.members.filter((member) => member.id !== id);
      if (room.host === id) room.host = room.members[0]?.id ?? null;
      if (this.connectedIds(ws).size === 0) room.idleSince = Date.now();
      this.syncWaitDeadline();
      await this.commit();
      try { ws.close(1000, "Left"); } catch {}
      return;
    }
    const seat = room.seatIds.indexOf(id);
    if (seat >= 0 && room.match) {
      const match = room.match;
      const player = match.players[seat];
      const round = match.round;
      if (player.played && room.scoredRound !== match.round) {
        await this.env.LEADERBOARD.getByName("global").recordRound([{
          id,
          name: player.name,
          avatar: player.avatar,
          delta: player.chips - player.chipsAtStart,
        }]);
      }
      room.seatIds[seat] = null;
      room.members = room.members.filter((member) => member.id !== id);
      if (room.host === id) room.host = room.members[0]?.id ?? null;
      if (match.phase !== "showdown" && match.phase !== "over" && player.inHand) {
        if (match.turn === seat) {
          apply(match, seat, timeoutAction(match, seat));
        }
        player.inHand = false;
      }
      player.eliminated = true;
      player.lastAction = "Left table";
      match.log.push({ round: match.round, msg: `${player.name} left the table with ${player.chips} chips.` });
      if (this.connectedIds(ws).size === 0) room.idleSince = Date.now();
      await this.changed(round);
    } else {
      if (this.connectedIds(ws).size === 0) room.idleSince = Date.now();
      await this.commit();
    }
    try { ws.close(1000, "Left"); } catch {}
  }

  async drop(ws) {
    const room = this.room;
    if (!room) return;
    const { id } = ws.deserializeAttachment() ?? {};
    ws.serializeAttachment({ id: null });
    if (!id) return;
    const online = this.connectedIds(ws);
    if (online.has(id)) return;
    if (room.status === "waiting") {
      room.members = room.members.filter((member) => member.id !== id);
      if (room.host === id) room.host = room.members[0]?.id ?? null;
    }
    if (online.size === 0) room.idleSince = Date.now();
    if (room.status === "playing" && this.isHumanTurn(id)) {
      room.deadline = Math.min(room.deadline, Date.now() + AWAY_TURN_MS);
    }
    this.syncWaitDeadline();
    await this.commit();
  }

  syncWaitDeadline() {
    const room = this.room;
    if (room.status !== "waiting") return;
    if (room.public && room.members.length === 1) {
      if (!room.deadline) room.deadline = Date.now() + WAIT_MS;
    } else {
      room.deadline = 0;
    }
  }

  /** After the match moves: set the next deadline, then persist and push. */
  async changed(previousRound) {
    const room = this.room;
    const match = room.match;
    if (match.phase === "showdown" && room.scoredRound !== match.round) {
      room.scoredRound = match.round;
      const entries = match.players
        .filter((player) => player.played && room.seatIds[player.seat])
        .map((player) => ({
          id: room.seatIds[player.seat],
          name: player.name,
          avatar: player.avatar,
          delta: player.chips - player.chipsAtStart,
        }));
      if (entries.length) {
        await this.env.LEADERBOARD.getByName("global").recordRound(entries);
      }
    }
    if (match.phase === "over") {
      room.status = "over";
      room.deadline = 0;
    } else {
      room.deadline = Date.now() + this.delayFor(match, match.round !== previousRound);
    }
    await this.commit();
  }

  delayFor(match, newRound) {
    if (match.phase === "showdown") return SHOWDOWN_MS;
    const id = this.room.seatIds[match.turn];
    const lead = newRound ? NEW_ROUND_MS : 0;
    if (!id) return lead + BOT_MS;
    return lead + (this.connectedIds().has(id) ? TURN_MS : AWAY_TURN_MS);
  }

  async commit() {
    await this.save();
    this.broadcast();
    await this.schedule();
    await this.publish();
  }

  async save() {
    const { match } = this.room;
    await this.ctx.storage.put("room", { ...this.room, match: match ? { ...match, rng: undefined } : null });
  }

  async schedule() {
    const room = this.room;
    if (this.connectedIds().size === 0) {
      await this.ctx.storage.setAlarm(room.idleSince + IDLE_MS);
    } else if ((room.status === "playing" || room.status === "waiting") && room.deadline) {
      await this.ctx.storage.setAlarm(room.deadline);
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }

  async publish() {
    const room = this.room;
    const lobby = this.lobby();
    const open = room.public && room.status === "waiting" && room.members.length > 0 && room.members.length < MAX_SEATS;
    if (!open) {
      await lobby.remove(room.code);
      return;
    }
    const host = room.members.find((member) => member.id === this.hostId());
    await lobby.update(room.code, {
      code: room.code,
      host: host?.name ?? "Someone",
      avatar: host?.avatar ?? null,
      players: room.members.length,
      seats: room.seats,
      stack: room.stack,
    });
  }

  lobby() {
    return this.env.LOBBY.getByName("lobby");
  }

  connectedIds(except = null) {
    const ids = new Set();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const id = ws.deserializeAttachment()?.id;
      if (id) ids.add(id);
    }
    return ids;
  }

  hostId() {
    const room = this.room;
    const online = this.connectedIds();
    if (room.host && online.has(room.host)) return room.host;
    return room.members.find((member) => online.has(member.id))?.id ?? room.host;
  }

  isHumanTurn(id) {
    const match = this.room.match;
    return Boolean(match) && match.turn >= 0 && this.room.seatIds[match.turn] === id && match.phase !== "showdown";
  }

  broadcast() {
    const online = this.connectedIds();
    const host = this.hostId();
    for (const ws of this.ctx.getWebSockets()) {
      const id = ws.deserializeAttachment()?.id;
      if (id) this.send(ws, this.stateFor(id, online, host));
    }
  }

  stateFor(id, online, host) {
    const room = this.room;
    const seat = room.seatIds.indexOf(id);
    return {
      type: "state",
      you: { host: id === host, seat: room.status === "waiting" ? -1 : seat },
      room: {
        code: room.code,
        public: room.public,
        seats: room.seats,
        stack: room.stack,
        status: room.status,
        deadlineIn: room.deadline ? Math.max(0, room.deadline - Date.now()) : 0,
        members: room.members.map((member) => ({
          name: member.name,
          avatar: member.avatar,
          host: member.id === host,
          you: member.id === id,
          connected: online.has(member.id),
        })),
      },
      view: room.status === "waiting" || seat < 0 ? null : this.viewFor(seat, online),
    };
  }

  viewFor(seat, online) {
    const room = this.room;
    const { rng: _rng, deck, ...rest } = room.match;
    return {
      ...rest,
      id: room.matchId,
      you: seat,
      deckCount: deck.length,
      players: room.match.players.map((player) => {
        const id = room.seatIds[player.seat];
        return {
          ...player,
          bot: !id,
          away: Boolean(id) && !online.has(id),
          cards: player.seat === seat
            ? player.cards
            : player.cards.map((card) => (card.faceUp ? card : { id: card.id, faceUp: false })),
        };
      }),
    };
  }

  send(ws, data) {
    try {
      ws.send(JSON.stringify(data));
    } catch {
      // The socket closed between listing and sending; drop() will clean it up.
    }
  }

  fail(ws, message) {
    this.send(ws, { type: "error", fatal: true, message });
    ws.close(4000, "Rejected");
  }
}

/**
 * Weekly chip leaderboard, player inventory, reset tracking, and crown reward unlocks.
 */
export class Leaderboard extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
      ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS players (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          avatar TEXT NOT NULL,
          inventory INTEGER NOT NULL,
          score INTEGER NOT NULL,
          resets INTEGER NOT NULL,
          week TEXT NOT NULL,
          updated INTEGER NOT NULL
        )
      `);
      ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS unlocks (
          player_id TEXT NOT NULL,
          item TEXT NOT NULL,
          week TEXT NOT NULL,
          PRIMARY KEY (player_id, item)
        )
      `);
    });
  }

  ensureWeek() {
    const current = weekInfo();
    const row = this.ctx.storage.sql.exec("SELECT value FROM meta WHERE key = 'week'").toArray()[0];
    if (!row) {
      this.ctx.storage.sql.exec("INSERT INTO meta (key, value) VALUES ('week', ?)", current.id);
      return current;
    }
    if (row.value !== current.id) {
      const prevWeek = row.value;
      const top = this.ctx.storage.sql
        .exec("SELECT id FROM players WHERE week = ? ORDER BY score DESC, inventory DESC, updated ASC LIMIT 10", prevWeek)
        .toArray();
      top.forEach((entry, index) => {
        const crown = crownForRank(index + 1);
        if (crown) {
          this.ctx.storage.sql.exec(
            "INSERT OR IGNORE INTO unlocks (player_id, item, week) VALUES (?, ?, ?)",
            entry.id,
            crown,
            prevWeek,
          );
        }
      });
      this.ctx.storage.sql.exec(
        "UPDATE players SET inventory = ?, score = ?, resets = 0, week = ?",
        START_CHIPS,
        START_CHIPS,
        current.id,
      );
      this.ctx.storage.sql.exec("UPDATE meta SET value = ? WHERE key = 'week'", current.id);
    }
    return current;
  }

  unlocksFor(id) {
    return this.ctx.storage.sql
      .exec("SELECT item FROM unlocks WHERE player_id = ?", id)
      .toArray()
      .map((row) => row.item);
  }

  ensurePlayer(id, name, avatar, weekId) {
    const existing = this.ctx.storage.sql.exec("SELECT * FROM players WHERE id = ?", id).toArray()[0];
    const now = Date.now();
    if (!existing) {
      const safeName = cleanName(name);
      const safeAvatar = JSON.stringify(sanitizeAvatar(avatar));
      this.ctx.storage.sql.exec(
        "INSERT INTO players (id, name, avatar, inventory, score, resets, week, updated) VALUES (?, ?, ?, ?, ?, 0, ?, ?)",
        id,
        safeName,
        safeAvatar,
        START_CHIPS,
        START_CHIPS,
        weekId,
        now,
      );
      return { id, name: safeName, avatar: safeAvatar, inventory: START_CHIPS, score: START_CHIPS, resets: 0, week: weekId, updated: now };
    }
    return existing;
  }

  syncProfile(id, name, avatar) {
    const current = this.ensureWeek();
    this.ensurePlayer(id, name, avatar, current.id);
    const safeName = cleanName(name);
    const safeAvatar = JSON.stringify(sanitizeAvatar(avatar));
    this.ctx.storage.sql.exec(
      "UPDATE players SET name = ?, avatar = ?, updated = ? WHERE id = ?",
      safeName,
      safeAvatar,
      Date.now(),
      id,
    );
    return this.profileFor(id, current);
  }

  recordRound(entries) {
    const current = this.ensureWeek();
    const now = Date.now();
    for (const entry of entries) {
      const id = cleanPlayerId(entry.id);
      if (!id) continue;
      const row = this.ensurePlayer(id, entry.name, entry.avatar, current.id);
      const delta = Math.trunc(Number(entry.delta) || 0);
      const inventory = Math.max(0, row.inventory + delta);
      const score = row.score + delta;
      this.ctx.storage.sql.exec(
        "UPDATE players SET name = ?, avatar = ?, inventory = ?, score = ?, updated = ? WHERE id = ?",
        cleanName(entry.name),
        JSON.stringify(sanitizeAvatar(entry.avatar)),
        inventory,
        score,
        now,
        id,
      );
    }
  }

  resetChips(id) {
    const current = this.ensureWeek();
    const row = this.ensurePlayer(id, "Guest", null, current.id);
    if (row.inventory >= START_CHIPS) {
      return { error: "You can only reset when your inventory is under 30." };
    }
    this.ctx.storage.sql.exec(
      "UPDATE players SET inventory = ?, resets = resets + 1, updated = ? WHERE id = ?",
      START_CHIPS,
      Date.now(),
      id,
    );
    return this.profileFor(id, current);
  }

  profileFor(id, current) {
    const row = this.ctx.storage.sql.exec("SELECT * FROM players WHERE id = ?", id).toArray()[0];
    if (!row) return null;
    const ahead = this.ctx.storage.sql
      .exec(
        "SELECT COUNT(*) AS n FROM players WHERE week = ? AND (score > ? OR (score = ? AND inventory > ?) OR (score = ? AND inventory = ? AND updated < ?))",
        current.id,
        row.score,
        row.score,
        row.inventory,
        row.score,
        row.inventory,
        row.updated,
      )
      .toArray()[0]?.n ?? 0;
    const unlocks = this.unlocksFor(id);
    if (row.name.toLowerCase() === "mew") {
      for (const crown of ALL_CROWNS) {
        if (!unlocks.includes(crown)) unlocks.push(crown);
      }
    }
    return {
      id: row.id,
      name: row.name,
      inventory: row.inventory,
      score: row.score - START_CHIPS,
      resets: row.resets,
      rank: ahead + 1,
      unlocks,
    };
  }

  board(id) {
    const current = this.ensureWeek();
    const rows = this.ctx.storage.sql
      .exec("SELECT id, name, avatar, inventory, score, resets FROM players WHERE week = ? ORDER BY score DESC, inventory DESC, updated ASC LIMIT 10", current.id)
      .toArray();
    const top = rows.map((row, index) => ({
      rank: index + 1,
      name: row.name,
      avatar: JSON.parse(row.avatar),
      inventory: row.inventory,
      score: row.score - START_CHIPS,
      resets: row.resets,
      reward: crownForRank(index + 1),
      you: Boolean(id && row.id === id),
    }));
    const me = id ? this.profileFor(id, current) : null;
    return { week: current.id, endsAt: current.endsAt, top, me };
  }
}
