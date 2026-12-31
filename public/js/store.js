// Conversations live only in this browser.

const KEY = 'ene.conversaciones';
const MAX_CHATS = 50;

const valid = (chat) =>
  typeof chat?.id === 'string' &&
  typeof chat.title === 'string' &&
  Array.isArray(chat.messages) &&
  chat.messages.every((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.text === 'string');

export function createStore(storage) {
  let chats = [];
  // Read before every change so two open tabs do not erase each other's work.
  const load = () => {
    try {
      const saved = JSON.parse(storage.getItem(KEY));
      if (Array.isArray(saved)) chats = saved.filter(valid);
    } catch {
      // Storage is blocked or damaged: keep what is in memory.
    }
  };
  load();

  const save = () => {
    chats = chats.slice(0, MAX_CHATS);
    // If the browser runs out of room, let go of the oldest conversations.
    for (let count = chats.length; count >= 0; count--) {
      try {
        storage.setItem(KEY, JSON.stringify(chats.slice(0, count)));
        return;
      } catch {
        // Try again with one less.
      }
    }
  };

  return {
    list: () => chats,
    refresh: load,
    get: (id) => chats.find((chat) => chat.id === id),
    /** Saves the conversation and moves it to the top. */
    put(chat) {
      load();
      chats = [chat, ...chats.filter((other) => other.id !== chat.id)];
      save();
    },
    /** Returns a function that undoes the removal. */
    remove(id) {
      load();
      const index = chats.findIndex((chat) => chat.id === id);
      if (index < 0) return () => {};
      const [removed] = chats.splice(index, 1);
      save();
      return () => {
        load();
        chats.splice(Math.min(index, chats.length), 0, removed);
        save();
      };
    },
  };
}

export function titleFrom(text) {
  const line = text.trim().replace(/\s+/g, ' ');
  if (line.length <= 48) return line;
  const cut = line.slice(0, 48);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 30)).trimEnd()}…`;
}
