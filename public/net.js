const ID_KEY = "blackpoker-id";

export function playerId() {
  let id = localStorage.getItem(ID_KEY);
  if (!id || !/^[\w-]{8,64}$/.test(id)) {
    id = crypto.randomUUID();
    localStorage.setItem(ID_KEY, id);
  }
  return id;
}

export function cleanCode(value) {
  return String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 5);
}

export async function pingPresence() {
  const response = await fetch("/api/presence", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: playerId() }),
  });
  if (!response.ok) throw new Error("Could not update player count.");
  return (await response.json()).count;
}

export async function listRooms() {
  const response = await fetch("/api/rooms", { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load tables.");
  return (await response.json()).rooms;
}

export async function createRoom(options) {
  const response = await fetch("/api/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(options),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.code) throw new Error(data.error || "Could not create a room.");
  return data.code;
}

export async function fetchLeaderboard() {
  const response = await fetch(`/api/leaderboard?id=${encodeURIComponent(playerId())}`, { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load leaderboard.");
  return response.json();
}

export async function syncProfile(name, avatar) {
  const response = await fetch("/api/profile/sync", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: playerId(), name, avatar }),
  });
  if (!response.ok) throw new Error("Could not sync profile.");
  return response.json();
}

export async function resetInventory() {
  const response = await fetch("/api/profile/reset", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: playerId() }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Could not reset chips.");
  return data;
}

/**
 * Keeps one socket open to a room, re-sending hello after every reconnect.
 * `onEvent` gets { type: "state" | "error" | "status", ... }.
 */
export function joinRoom(code, hello, onEvent) {
  let socket = null;
  let closed = false;
  let attempt = 0;
  let retry = 0;

  function open() {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    socket = new WebSocket(`${scheme}://${location.host}/api/rooms/${code}/ws`);
    onEvent({ type: "status", status: attempt ? "reconnecting" : "connecting" });
    socket.addEventListener("open", () => {
      attempt = 0;
      socket.send(JSON.stringify({ type: "hello", id: playerId(), ...hello() }));
      onEvent({ type: "status", status: "open" });
    });
    socket.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg.type === "error" && msg.fatal) closed = true;
      onEvent(msg);
    });
    socket.addEventListener("close", () => {
      if (closed) return;
      attempt += 1;
      onEvent({ type: "status", status: "reconnecting" });
      retry = setTimeout(open, Math.min(8000, 500 * 2 ** Math.min(attempt, 4)));
    });
  }

  open();
  return {
    send(data) {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
    },
    close() {
      closed = true;
      clearTimeout(retry);
      socket?.close(1000, "Left");
    },
  };
}
