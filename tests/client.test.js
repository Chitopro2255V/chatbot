import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore, titleFrom } from '../public/js/store.js';
import { askEne } from '../public/js/stream.js';

const memory = (limit = Infinity) => {
  const data = new Map();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      if (value.length > limit) throw new Error('QuotaExceededError');
      data.set(key, value);
    },
  };
};
const chat = (id, text = 'hola') => ({ id, title: id, messages: [{ role: 'user', text }] });
const ids = (store) => store.list().map((c) => c.id);

test('saves conversations, newest first, and reads them back', () => {
  const storage = memory();
  const store = createStore(storage);
  store.put(chat('a'));
  store.put(chat('b'));
  store.put(chat('a'));
  assert.deepEqual(ids(createStore(storage)), ['a', 'b']);
});

test('a removed conversation can be put back in its place', () => {
  const store = createStore(memory());
  for (const id of ['a', 'b', 'c']) store.put(chat(id));
  const undo = store.remove('b');
  assert.deepEqual(ids(store), ['c', 'a']);
  undo();
  assert.deepEqual(ids(store), ['c', 'b', 'a']);
});

test('two tabs do not erase each other', () => {
  const storage = memory();
  const one = createStore(storage);
  const two = createStore(storage);
  one.put(chat('a'));
  two.put(chat('b'));
  assert.deepEqual(ids(createStore(storage)), ['b', 'a']);
});

test('drops the oldest conversations when storage is full', () => {
  const storage = memory(400);
  const store = createStore(storage);
  for (const id of ['a', 'b', 'c', 'd']) store.put(chat(id, 'x'.repeat(80)));
  const saved = ids(createStore(storage));
  assert.equal(saved[0], 'd');
  assert.ok(saved.length < 4);
});

test('ignores damaged data', () => {
  for (const value of ['{', '5', '[null, {"id":1}]']) {
    const storage = memory();
    storage.setItem('ene.conversaciones', value);
    assert.deepEqual(ids(createStore(storage)), []);
  }
});

test('titles are short and cut between words', () => {
  assert.equal(titleFrom('  Hola\n mundo '), 'Hola mundo');
  assert.equal(titleFrom('una frase bastante larga que no cabe completa en la lista'), 'una frase bastante larga que no cabe completa…');
});

const reply = (...lines) => async () => new Response(lines.join(''));
const collect = async (fetch) => {
  const out = [];
  for await (const event of askEne([{ role: 'user', text: 'a' }], undefined, fetch)) out.push(event);
  return out;
};

test('reads the answer even when lines arrive in pieces', async () => {
  const bytes = new TextEncoder().encode('{"text":"ñ"}\n{"done":true}\n');
  const body = new ReadableStream({
    start(c) {
      for (const byte of bytes) c.enqueue(new Uint8Array([byte]));
      c.close();
    },
  });
  assert.deepEqual(await collect(async () => new Response(body)), [{ text: 'ñ' }, { done: true }]);
});

test('turns every failure into a message for the person', async () => {
  await assert.rejects(collect(reply('{"text":"a"}\n')), { code: 'interrupted' });
  await assert.rejects(collect(reply('{"error":{"code":"blocked","message":"m"}}\n')), { code: 'blocked', message: 'm' });
  await assert.rejects(collect(async () => Response.json({ error: { code: 'quota', message: 'q' } }, { status: 429 })), { code: 'quota' });
  await assert.rejects(collect(async () => new Response('<html>', { status: 504 })), { code: 'server' });
  await assert.rejects(collect(async () => { throw new TypeError('x'); }), { code: 'offline' });
});
