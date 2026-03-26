const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const ADMIN_PASSWORD = "Mateusz2701_MatixF2";
const OWNER_NAME = "MatixF2";
const PORT = process.env.PORT || 3000;

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
});

const publicDir = path.join(__dirname, "public");
app.use(express.static(publicDir));

const messageHistory = [];
let nextMessageId = 1;

const bannedUsers = new Map();
const mutedUsers = new Map();

const normalize = (value) => (value || "").trim().toLowerCase();

const purgeExpired = (map) => {
  const now = Date.now();
  for (const [key, entry] of map.entries()) {
    if (entry.expiresAt <= now) {
      map.delete(key);
    }
  }
};

const getRestrictionExpiry = (map, nickname) => {
  purgeExpired(map);
  const normalized = typeof nickname === "string" ? normalize(nickname) : nickname;
  const entry = map.get(normalized);
  return entry ? entry.expiresAt : null;
};

const setRestriction = (map, nickname, seconds) => {
  const normalized = normalize(nickname);
  if (normalized === normalize(OWNER_NAME) || seconds <= 0) {
    return false;
  }
  map.set(normalized, {
    expiresAt: Date.now() + Math.floor(seconds) * 1000,
    displayName: nickname,
  });
  purgeExpired(map);
  return true;
};

const getRestrictionList = (map) => {
  purgeExpired(map);
  const list = [];
  for (const entry of map.values()) {
    list.push(entry.displayName);
  }
  return list;
};

const secondsRemaining = (expiry) => Math.ceil(Math.max(0, expiry - Date.now()) / 1000);

const addMessage = (name, text, options = {}) => {
  const message = {
    id: nextMessageId++,
    name,
    text,
    isSystem: options.isSystem || false,
    isOwner: !options.isSystem && normalize(name) === normalize(OWNER_NAME),
  };
  messageHistory.push(message);
  if (messageHistory.length > 200) {
    messageHistory.shift();
  }
  return message;
};

const broadcastRestrictions = () => {
  io.emit("restrictions", {
    banned: getRestrictionList(bannedUsers),
    muted: getRestrictionList(mutedUsers),
  });
};

const broadcastMessage = (message) => {
  io.emit("message", message);
};

const broadcastDeletion = (id) => {
  io.emit("messageDeleted", id);
};

const handleSendMessage = (socket, payload) => {
  const nickname = (payload?.nickname || "Gość").trim();
  const text = (payload?.text || "").trim();
  if (!text) return;

  const banExpiry = getRestrictionExpiry(bannedUsers, nickname);
  if (banExpiry) {
    socket.emit("restrictionNotice", {
      type: "ban",
      message: `Jesteś zbanowany przez kolejne ${secondsRemaining(banExpiry)} s.`,
    });
    return;
  }

  const muteExpiry = getRestrictionExpiry(mutedUsers, nickname);
  if (muteExpiry) {
    socket.emit("restrictionNotice", {
      type: "mute",
      message: `Jesteś wyciszony przez kolejne ${secondsRemaining(muteExpiry)} s.`,
    });
    return;
  }

  const message = addMessage(nickname, text);
  broadcastMessage(message);
};

const handleRestrictionChange = (socket, payload, map, seconds, actionVerb, eventLabel) => {
  if (payload?.password !== ADMIN_PASSWORD) {
    socket.emit("restrictionNotice", { message: "Błędne hasło administratora." });
    return;
  }
  const nickname = (payload?.nickname || "").trim();
  if (!nickname || !Number.isFinite(seconds) || seconds <= 0) return;
  const duration = Math.floor(seconds);
  const updated = setRestriction(map, nickname, duration);
  if (!updated) {
    socket.emit("restrictionNotice", { message: `Nie można ${actionVerb} ${nickname}.` });
    return;
  }
  const message = `Użytkownik ${nickname} został ${eventLabel} na ${duration} s.`;
  const system = addMessage("System", message, { isSystem: true });
  broadcastMessage(system);
  broadcastRestrictions();
};

const handleLiftRestriction = (socket, payload, map, label) => {
  if (payload?.password !== ADMIN_PASSWORD) {
    socket.emit("restrictionNotice", { message: "Błędne hasło administratora." });
    return;
  }
  const nickname = (payload?.nickname || "").trim();
  if (!nickname) return;
  const normalized = normalize(nickname);
  if (!map.has(normalized)) {
    socket.emit("restrictionNotice", { message: `Użytkownik ${nickname} nie jest ${label}.` });
    return;
  }
  map.delete(normalized);
  const message = `Użytkownik ${nickname} został ${label}.`;
  const system = addMessage("System", message, { isSystem: true });
  broadcastMessage(system);
  broadcastRestrictions();
};

const handleDeleteMessage = (socket, payload) => {
  if (payload?.password !== ADMIN_PASSWORD) {
    socket.emit("restrictionNotice", { message: "Błędne hasło administratora." });
    return;
  }
  const messageId = Number(payload?.id);
  if (!Number.isFinite(messageId)) return;
  const index = messageHistory.findIndex((entry) => entry.id === messageId);
  if (index === -1) return;
  messageHistory.splice(index, 1);
  broadcastDeletion(messageId);
};

io.on("connection", (socket) => {
  socket.emit("messageHistory", messageHistory);
  socket.emit("restrictions", {
    banned: getRestrictionList(bannedUsers),
    muted: getRestrictionList(mutedUsers),
  });

  socket.on("sendMessage", (payload) => handleSendMessage(socket, payload));
  socket.on("banUser", (payload) =>
    handleRestrictionChange(socket, payload, bannedUsers, Number(payload?.seconds), "zbanować", "zbanowany"),
  );
  socket.on("muteUser", (payload) =>
    handleRestrictionChange(socket, payload, mutedUsers, Number(payload?.seconds), "wyciszyć", "wyciszony"),
  );
  socket.on("unbanUser", (payload) => handleLiftRestriction(socket, payload, bannedUsers, "odbanowany"));
  socket.on("unmuteUser", (payload) => handleLiftRestriction(socket, payload, mutedUsers, "odciszony"));
  socket.on("deleteMessage", (payload) => handleDeleteMessage(socket, payload));
});

server.listen(PORT, () => {
  console.log(`Chat server running on http://localhost:${PORT}`);
});
