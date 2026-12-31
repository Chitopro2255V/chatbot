import { toHtml } from './markdown.js';
import { createMascot } from './mascot.js';
import { createStore, titleFrom } from './store.js';
import { askEne, ChatError } from './stream.js';

const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const body = document.body;
const input = $('input');
const composer = $('composer');
const send = $('send');
const thread = $('thread');
const messages = $('messages');
const phone = matchMedia('(max-width: 52rem)');
const touch = matchMedia('(pointer: coarse)');
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// Reading window.localStorage throws when the browser blocks storage.
const storage = (() => {
  try {
    return window.localStorage;
  } catch {
    return { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  }
})();

const store = createStore(storage);
const mascot = createMascot($('mascot'));

let chat = null; // The open conversation, or null on the home screen.
let answering = null; // { chat, controller } while an answer is on its way.
let following = true; // Whether the thread keeps up with new text.

// ---------- Views ----------

function placeMascot() {
  const perch = body.dataset.view === 'home' ? 'home' : phone.matches ? 'bar' : 'rail';
  const target = document.querySelector(`[data-perch="${perch}"]`);
  if ($('mascot').parentElement !== target) target.append($('mascot'));
}

function show(view) {
  const change = () => {
    body.dataset.view = view;
    placeMascot();
    $('bar-title').textContent = chat?.title ?? '';
    document.title = chat ? `${chat.title} | Eñe` : 'Eñe';
  };
  if (body.dataset.view === view || calm.matches || !document.startViewTransition) change();
  else document.startViewTransition(change);
}

function setDrawer(open) {
  body.toggleAttribute('data-drawer', open);
  $('menu').setAttribute('aria-expanded', String(open));
  document.querySelector('.stage').inert = open;
  if (open) $('new').focus();
}

function closeDrawer() {
  if (!body.hasAttribute('data-drawer')) return;
  setDrawer(false);
  $('menu').focus();
}

function goHome() {
  stop();
  chat = null;
  messages.replaceChildren();
  mascot.setMood('idle');
  renderChats();
  closeDrawer();
  show('home');
  if (!touch.matches) input.focus();
}

function openChat(id) {
  const next = store.get(id);
  if (!next) return;
  if (next.id !== chat?.id) {
    stop();
    chat = structuredClone(next);
    renderMessages();
  }
  mascot.setMood('idle');
  renderChats();
  closeDrawer();
  show('chat');
  follow(true);
  if (!touch.matches) input.focus();
}

// ---------- Conversation list ----------

function renderChats() {
  const list = store.list();
  $('chats-empty').hidden = list.length > 0;
  $('chats').replaceChildren(
    ...list.map(({ id, title }) => {
      const item = el('li');
      const open = el('button', 'open', title);
      open.type = 'button';
      open.title = title;
      open.dataset.id = id;
      const remove = el('button', 'delete', '×');
      remove.type = 'button';
      remove.dataset.id = id;
      remove.setAttribute('aria-label', `Eliminar ${title}`);
      if (id === chat?.id) {
        item.dataset.current = '';
        open.setAttribute('aria-current', 'true');
      }
      item.append(open, remove);
      return item;
    }),
  );
}

let toastTimer;
function toast(text, action) {
  $('toast-text').textContent = text;
  $('toast').hidden = false;
  $('toast-action').onclick = () => {
    $('toast').hidden = true;
    action();
  };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 7_000);
}

$('chats').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  const { id } = button.dataset;
  if (button.classList.contains('open')) return openChat(id);

  const wasOpen = chat?.id === id;
  if (wasOpen) stop();
  const undo = store.remove(id);
  if (wasOpen) goHome();
  else renderChats();
  toast('Conversación eliminada', () => {
    undo();
    renderChats();
    if (wasOpen) openChat(id);
  });
});

// ---------- Messages ----------

function waitingTilde() {
  const wrap = el('div', 'waiting');
  // Each wave measures 3rem, so moving one wave to the left loops seamlessly.
  wrap.innerHTML =
    '<svg viewBox="0 0 144 27" aria-hidden="true"><path d="M-48 13.5q12-16 24 0t24 0 24 0 24 0 24 0 24 0 24 0 24 0 24 0 24 0"/></svg>';
  return wrap;
}

function addMessage({ role, text }) {
  const item = el('li', role);
  if (role === 'user') {
    item.append(el('span', 'sr', 'Tú: '), text);
  } else {
    const prose = el('div', 'prose');
    prose.innerHTML = toHtml(text);
    item.append(el('span', 'sr', 'Eñe: '), prose);
  }
  messages.append(item);
  return item;
}

function addActions() {
  messages.querySelector('[data-retry]')?.remove();
  const last = messages.lastElementChild;
  if (!last?.classList.contains('assistant')) return;
  let actions = last.querySelector('.actions');
  if (!actions) {
    actions = el('div', 'actions');
    last.append(actions);
  }
  const retry = el('button', '', 'Responder otra vez');
  retry.type = 'button';
  retry.dataset.retry = '';
  actions.append(retry);
}

function addCopy(item) {
  const actions = el('div', 'actions');
  const copy = el('button', '', 'Copiar');
  copy.type = 'button';
  copy.dataset.copyMessage = '';
  actions.append(copy);
  item.append(actions);
}

function renderMessages() {
  messages.replaceChildren();
  for (const message of chat.messages) {
    const item = addMessage(message);
    if (message.role === 'assistant') addCopy(item);
  }
  // The page was closed before the answer arrived.
  if (chat.messages.at(-1)?.role === 'user') messages.append(el('li', 'assistant'));
  addActions();
}

async function copyText(button, text) {
  const label = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copiado';
  } catch {
    button.textContent = 'No se pudo copiar';
  }
  setTimeout(() => (button.textContent = label), 1_600);
}

messages.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if ('copy' in button.dataset) {
    copyText(button, button.closest('.code').querySelector('pre').textContent);
  } else if ('copyMessage' in button.dataset) {
    const index = [...messages.children].indexOf(button.closest('li'));
    copyText(button, chat.messages[index].text);
  } else if ('retry' in button.dataset) {
    if (chat.messages.at(-1)?.role === 'assistant') chat.messages.pop();
    messages.lastElementChild.remove();
    answer();
  }
});

// ---------- Scrolling ----------

const atEnd = () => thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;

function follow(force = false) {
  if (force) following = true;
  if (following) thread.scrollTop = thread.scrollHeight;
  $('latest').hidden = following || body.dataset.view === 'home';
}

let lastTop = 0;
thread.addEventListener(
  'scroll',
  () => {
    if (atEnd()) following = true;
    else if (thread.scrollTop < lastTop) following = false;
    lastTop = thread.scrollTop;
    $('latest').hidden = following;
  },
  { passive: true },
);
$('latest').addEventListener('click', () => follow(true));

// ---------- Asking ----------

function setBusy(busy) {
  composer.toggleAttribute('data-busy', busy);
  $('send-label').textContent = busy ? 'Detener la respuesta' : 'Enviar';
  updateSend();
}

const updateSend = () => {
  send.disabled = !composer.hasAttribute('data-busy') && !input.value.trim();
};

function stop() {
  answering?.controller.abort();
}

function ask(text) {
  if (answering || !text.trim()) return;
  const message = { role: 'user', text: text.trim() };
  const isNew = !chat;
  if (isNew) {
    chat = { id: crypto.randomUUID(), title: titleFrom(text), messages: [] };
    messages.replaceChildren();
  }
  messages.querySelector('[data-retry]')?.remove();
  // Without an answer to the previous question, its empty reply has no use.
  if (chat.messages.at(-1)?.role === 'user') messages.lastElementChild?.remove();
  chat.messages.push(message);
  addMessage(message);
  store.put(structuredClone(chat));
  renderChats();
  show('chat');
  answer();
}

async function answer() {
  const mine = { chat, controller: new AbortController() };
  answering = mine;
  const open = () => chat === mine.chat;

  const item = el('li', 'assistant');
  const prose = el('div', 'prose');
  const waiting = waitingTilde();
  item.append(el('span', 'sr', 'Eñe: '), prose, waiting);
  messages.append(item);

  setBusy(true);
  mascot.setMood('thinking');
  $('live').textContent = 'Eñe está pensando';
  follow(true);

  let text = '';
  let problem = '';
  let paint = 0;
  const render = () => {
    paint = 0;
    prose.innerHTML = toHtml(text);
    follow();
    lookAtText(prose);
  };

  try {
    for await (const event of askEne(mine.chat.messages, mine.controller.signal)) {
      if (event.text) {
        if (!text) {
          waiting.remove();
          mascot.setMood('speaking');
        }
        text += event.text;
        mascot.pulse(0.35);
        paint ||= setTimeout(render, 60);
      }
      if (event.truncated) problem = 'La respuesta llegó al máximo de longitud. Escribe «continúa» para seguir.';
    }
    if (!text) problem = 'Eñe no respondió nada. Pídelo otra vez.';
  } catch (error) {
    if (!mine.controller.signal.aborted) {
      if (!(error instanceof ChatError)) console.error(error);
      if (error.code === 'missing_key') $('setup').hidden = false;
      problem = error instanceof ChatError ? error.message : 'Algo falló en la página. Recárgala e inténtalo otra vez.';
    }
  }

  clearTimeout(paint);
  waiting.remove();
  if (answering === mine) answering = null;

  if (text) {
    mine.chat.messages.push({ role: 'assistant', text });
    // It may have been deleted while the answer was arriving.
    if (open() || store.get(mine.chat.id)) store.put(structuredClone(mine.chat));
  }
  if (!answering) setBusy(false);
  if (!open()) return renderChats();

  prose.innerHTML = toHtml(text);
  if (problem) item.append(el('p', 'problem', problem));
  else if (!text) item.append(el('p', 'problem', 'Respuesta detenida.'));
  if (text) addCopy(item);
  addActions();
  renderChats();
  follow();
  mascot.setMood(problem ? 'error' : 'idle');
  $('live').textContent = problem || 'Respuesta lista';
}

composer.addEventListener('submit', (event) => {
  event.preventDefault();
  if (composer.hasAttribute('data-busy')) return stop();
  const text = input.value;
  if (!text.trim()) return;
  input.value = '';
  grow();
  ask(text);
});

$('ideas').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (button) ask(button.textContent);
});

// ---------- Composer ----------

function grow() {
  input.style.height = 'auto';
  input.style.height = `${input.scrollHeight}px`;
  updateSend();
}

function lookAtInput() {
  const box = input.getBoundingClientRect();
  const lastLine = input.value.slice(input.value.lastIndexOf('\n') + 1).length;
  mascot.lookAt(box.left + Math.min(lastLine * 8, box.width), box.top + box.height / 2);
}

function lookAtText(node) {
  const box = (node.lastElementChild ?? node).getBoundingClientRect();
  mascot.lookAt(box.left + box.width / 2, Math.min(box.bottom, innerHeight));
}

input.addEventListener('input', () => {
  grow();
  lookAtInput();
  mascot.pulse(0.3);
  if (!answering) mascot.setMood(input.value ? 'listening' : 'idle');
});

input.addEventListener('keydown', (event) => {
  // While composing (Chinese, Japanese, accents), Enter picks a character.
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229 || touch.matches) return;
  event.preventDefault();
  if (!answering) composer.requestSubmit();
});

addEventListener('pointermove', (event) => mascot.lookAt(event.clientX, event.clientY), { passive: true });
$('mascot').addEventListener('click', () => mascot.hop());

// ---------- Rail, theme and shortcuts ----------

$('new').addEventListener('click', goHome);
$('menu').addEventListener('click', () => setDrawer(true));
$('scrim').addEventListener('click', closeDrawer);
addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (body.hasAttribute('data-drawer')) closeDrawer();
  else stop();
});
phone.addEventListener('change', () => {
  setDrawer(false);
  placeMascot();
});

const THEMES = ['sistema', 'claro', 'oscuro'];
const currentTheme = () => document.documentElement.dataset.theme ?? 'sistema';
const labelTheme = () => ($('theme').textContent = `Tema: ${currentTheme()}`);
$('theme').addEventListener('click', () => {
  const next = THEMES[(THEMES.indexOf(currentTheme()) + 1) % THEMES.length];
  if (next === 'sistema') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = next;
  try {
    storage.setItem('ene.tema', next);
  } catch {
    // The choice lasts until the page is closed.
  }
  labelTheme();
});

addEventListener('storage', () => {
  store.refresh();
  renderChats();
});

// ---------- Start ----------

labelTheme();
placeMascot();
renderChats();
grow();
if (!touch.matches) input.focus();

fetch('/api/chat')
  .then((response) => response.json())
  .then(({ ready }) => ($('setup').hidden = ready !== false))
  .catch(() => {});
