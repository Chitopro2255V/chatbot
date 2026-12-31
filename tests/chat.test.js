import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLimiter, handleChat, LIMITS, readSse, toContents } from '../lib/chat.js';

const KEY = 'test-key';
const env = { GEMINI_API_KEY: KEY };

const ask = (body, headers = {}) =>
  new Request('https://app.test/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const hello = { messages: [{ role: 'user', text: 'Hola' }] };

const sse = (...chunks) =>
  new Response(
    new ReadableStream({
      start(c) {
        const enc = new TextEncoder();
        for (const chunk of chunks) c.enqueue(typeof chunk === 'string' ? enc.encode(chunk) : chunk);
        c.close();
      },
    }),
  );

const frame = (text, extra = {}) =>
  `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, ...extra }] })}\r\n\r\n`;

const run = async (request, upstream, overrides = {}) => {
  const calls = [];
  const response = await handleChat(request, {
    env,
    limiter: createLimiter(),
    log: () => {},
    fetch: async (url, init) => {
      calls.push({ url: String(url), init });
      return typeof upstream === 'function' ? upstream(url, init) : upstream;
    },
    ...overrides,
  });
  const text = await response.text();
  const lines = text.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { response, lines, calls };
};

test('streams the text and closes with done', async () => {
  const { response, lines } = await run(ask(hello), sse(frame('Ho'), frame('la', { finishReason: 'STOP' })));
  assert.equal(response.status, 200);
  assert.deepEqual(lines, [{ text: 'Ho' }, { text: 'la' }, { done: true, truncated: false }]);
});

test('sends the key as a header, never in the URL', async () => {
  const { calls } = await run(ask(hello), sse(frame('ok', { finishReason: 'STOP' })));
  assert.equal(calls[0].init.headers['x-goog-api-key'], KEY);
  assert.ok(!calls[0].url.includes(KEY));
  assert.match(calls[0].url, /models\/gemini-helium:streamGenerateContent\?alt=sse$/);
});

test('GEMINI_MODEL overrides the model', async () => {
  const { calls } = await run(ask(hello), sse(frame('ok', { finishReason: 'STOP' })), {
    env: { ...env, GEMINI_MODEL: 'gemini-3.5-flash-lite' },
  });
  assert.match(calls[0].url, /models\/gemini-3\.5-flash-lite:/);
});

test('skips thought parts', async () => {
  const thought = `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hmm', thought: true }, { text: 'Hola' }] }, finishReason: 'STOP' }] })}\n\n`;
  const { lines } = await run(ask(hello), sse(thought));
  assert.deepEqual(lines[0], { text: 'Hola' });
});

test('marks an answer cut by the token limit as truncated', async () => {
  const { lines } = await run(ask(hello), sse(frame('a', { finishReason: 'MAX_TOKENS' })));
  assert.deepEqual(lines.at(-1), { done: true, truncated: true });
});

test('reports a blocked prompt', async () => {
  const { lines } = await run(ask(hello), sse('data: {"promptFeedback":{"blockReason":"SAFETY"}}\n\n'));
  assert.equal(lines.at(-1).error.code, 'blocked');
});

test('reports an answer blocked halfway', async () => {
  const { lines } = await run(ask(hello), sse(frame('Pues'), frame('', { finishReason: 'SAFETY' })));
  assert.deepEqual(lines[0], { text: 'Pues' });
  assert.equal(lines.at(-1).error.code, 'blocked');
});

test('reports a stream that ends without a finish reason', async () => {
  const { lines } = await run(ask(hello), sse(frame('A medias')));
  assert.equal(lines.at(-1).error.code, 'interrupted');
});

test('without a key it answers 503 and does not call Gemini', async () => {
  const { response, lines, calls } = await run(ask(hello), sse(), { env: {} });
  assert.equal(response.status, 503);
  assert.equal(lines[0].error.code, 'missing_key');
  assert.equal(calls.length, 0);
});

test('maps Gemini errors without leaking their details', async () => {
  const cases = [
    [400, { error: { message: 'API key not valid. secret-detail', details: [{ reason: 'API_KEY_INVALID' }] } }, 'invalid_key'],
    [403, { error: { message: 'Your API key was reported as leaked. secret-detail' } }, 'invalid_key'],
    [404, { error: { message: 'model secret-detail' } }, 'bad_model'],
    [429, { error: { message: 'quota secret-detail' } }, 'quota'],
    [503, { error: { message: 'overloaded secret-detail' } }, 'busy'],
    [400, { error: { message: 'something else secret-detail' } }, 'upstream'],
  ];
  for (const [status, body, code] of cases) {
    const { response, lines } = await run(ask(hello), Response.json(body, { status }));
    assert.equal(lines[0].error.code, code);
    assert.ok(response.status >= 400);
    assert.ok(!JSON.stringify(lines).includes('secret-detail'));
  }
});

test('reports a network failure', async () => {
  const { response, lines } = await run(ask(hello), () => { throw new TypeError('fetch failed'); });
  assert.equal(response.status, 502);
  assert.equal(lines[0].error.code, 'upstream');
});

test('rejects malformed bodies', async () => {
  const bad = [
    'not json',
    'null',
    {},
    { messages: [] },
    { messages: 'x' },
    { messages: [null] },
    { messages: [{ role: 'system', text: 'x' }] },
    { messages: [{ role: 'user', text: 5 }] },
    { messages: [{ role: 'user', text: '   ' }] },
    { messages: [{ role: 'user', text: 'a' }, { role: 'assistant', text: 'b' }] },
  ];
  for (const body of bad) {
    const { response, lines, calls } = await run(ask(body), sse());
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(lines[0].error.code, 'bad_request');
    assert.equal(calls.length, 0);
  }
});

test('rejects a message that is too long', async () => {
  const { response, lines } = await run(ask({ messages: [{ role: 'user', text: 'a'.repeat(LIMITS.messageChars + 1) }] }), sse());
  assert.equal(response.status, 413);
  assert.equal(lines[0].error.code, 'too_long');
});

test('rejects requests from other sites', async () => {
  const { response, calls } = await run(ask(hello, { 'sec-fetch-site': 'cross-site' }), sse());
  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
});

test('limits requests per visitor and recovers after a minute', () => {
  let now = 0;
  const allow = createLimiter({ max: 2, windowMs: 60_000, now: () => now });
  assert.deepEqual([allow('a'), allow('a'), allow('a'), allow('b')], [true, true, false, true]);
  now = 60_001;
  assert.equal(allow('a'), true);
});

test('toContents converts roles and merges consecutive turns', () => {
  assert.deepEqual(
    toContents({ messages: [{ role: 'user', text: 'a' }, { role: 'user', text: 'b' }, { role: 'assistant', text: 'c' }, { role: 'user', text: 'd' }] }),
    [
      { role: 'user', parts: [{ text: 'a\n\nb' }] },
      { role: 'model', parts: [{ text: 'c' }] },
      { role: 'user', parts: [{ text: 'd' }] },
    ],
  );
});

test('toContents keeps recent history, starts with the user and respects both limits', () => {
  const messages = [];
  for (let i = 0; i < 101; i++) messages.push({ role: i % 2 ? 'assistant' : 'user', text: `m${i}` });
  const contents = toContents({ messages });
  assert.ok(contents.length <= LIMITS.messages);
  assert.equal(contents[0].role, 'user');
  assert.equal(contents.at(-1).parts[0].text, 'm100');

  const big = [];
  for (let i = 0; i < 31; i++) big.push({ role: i % 2 ? 'assistant' : 'user', text: 'x'.repeat(LIMITS.messageChars) });
  const total = toContents({ messages: big }).reduce((n, c) => n + c.parts[0].text.length, 0);
  assert.ok(total <= LIMITS.totalChars);
});

test('a long assistant answer stays in the history', () => {
  const long = 'x'.repeat(LIMITS.messageChars + 5000);
  const contents = toContents({ messages: [{ role: 'user', text: 'a' }, { role: 'assistant', text: long }, { role: 'user', text: 'b' }] });
  assert.equal(contents.length, 3);
});

test('readSse joins frames and UTF-8 characters split between chunks', async () => {
  const bytes = new TextEncoder().encode('data: {"a":"ñandú"}\n\ndata: {"a":2}');
  const cut = bytes.indexOf(0xc3) + 1;
  const out = [];
  for await (const data of readSse(sse(bytes.slice(0, cut), bytes.slice(cut)).body)) out.push(data);
  assert.deepEqual(out, [{ a: 'ñandú' }, { a: 2 }]);
});

test('cancelling the response aborts the call to Gemini', async () => {
  let signal;
  const response = await handleChat(ask(hello), {
    env,
    limiter: createLimiter(),
    log: () => {},
    fetch: async (_url, init) => {
      signal = init.signal;
      return new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode(frame('a'))) }));
    },
  });
  const reader = response.body.getReader();
  await reader.read();
  await reader.cancel();
  assert.equal(signal.aborted, true);
});
