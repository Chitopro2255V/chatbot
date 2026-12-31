const API = 'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_MODEL = 'gemini-helium';
const BACKUP_MODEL = 'gemini-3.5-flash-lite';
// How long the first model has to start talking, and how long it rests after failing.
const PATIENCE_MS = 7_000;
const REST_MS = 60_000;

const SYSTEM_PROMPT = `Te llamas Eñe y eres un asistente conversacional.
Responde en el idioma en que te escriban. Si es español, usa un español neutro y natural, y tutea.
Ve al grano: primero la respuesta, después el detalle que haga falta. Si no sabes algo o no estás seguro, dilo.
Usa Markdown cuando ayude a leer (listas, tablas, bloques de código con su lenguaje) y evítalo en respuestas cortas.
Escribe las fórmulas con texto y símbolos Unicode, nunca con LaTeX.`;

export const LIMITS = {
  messages: 40,
  messageChars: 12_000,
  totalChars: 200_000,
  outputTokens: 32_768,
};

const ERRORS = {
  bad_request: [400, 'No se pudo leer el mensaje. Recarga la página e inténtalo otra vez.'],
  forbidden: [403, 'Este chat solo responde desde su propia página.'],
  too_long: [413, `El mensaje es muy largo. El máximo es ${LIMITS.messageChars.toLocaleString('es-MX')} caracteres.`],
  slow_down: [429, 'Vas muy rápido. Espera un minuto y vuelve a intentarlo.'],
  quota: [429, 'Se acabó la cuota de Gemini por ahora. Espera un poco y vuelve a intentarlo.'],
  missing_key: [503, 'Falta la API key. Agrega GEMINI_API_KEY en Vercel y vuelve a desplegar.'],
  invalid_key: [502, 'Gemini rechazó la API key. Revisa GEMINI_API_KEY en Vercel y vuelve a desplegar.'],
  bad_model: [502, 'Gemini no reconoce el modelo configurado. Revisa GEMINI_MODEL en Vercel.'],
  busy: [503, 'Gemini está saturado en este momento. Inténtalo de nuevo en unos segundos.'],
  blocked: [422, 'Gemini bloqueó esta respuesta por sus reglas de seguridad. Prueba con otra pregunta.'],
  interrupted: [502, 'La respuesta se cortó a la mitad. Pídela otra vez.'],
  upstream: [502, 'No se pudo hablar con Gemini. Inténtalo de nuevo en unos segundos.'],
};

const errorBody = (code) => ({ error: { code, message: ERRORS[code][1] } });

const fail = (code) =>
  Response.json(errorBody(code), { status: ERRORS[code][0], headers: { 'cache-control': 'no-store' } });

class RequestError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** Best effort: each server instance keeps its own count. */
export function createLimiter({ max = 20, windowMs = 60_000, now = Date.now } = {}) {
  const visits = new Map();
  return (visitor) => {
    const time = now();
    if (visits.size > 5_000) {
      for (const [key, entry] of visits) if (time - entry.start > windowMs) visits.delete(key);
    }
    const entry = visits.get(visitor);
    if (!entry || time - entry.start > windowMs) {
      visits.set(visitor, { start: time, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= max;
  };
}

/** Validates the browser's messages and converts them to Gemini's format. */
export function toContents(body) {
  const messages = body?.messages;
  if (!Array.isArray(messages) || messages.length === 0) throw new RequestError('bad_request');
  for (const message of messages) {
    const known = message?.role === 'user' || message?.role === 'assistant';
    if (!known || typeof message.text !== 'string' || !message.text.trim()) throw new RequestError('bad_request');
    if (message.role === 'user' && message.text.length > LIMITS.messageChars) throw new RequestError('too_long');
  }
  if (messages.at(-1).role !== 'user') throw new RequestError('bad_request');

  // Newest first, so what gets dropped is the oldest part of the conversation.
  const kept = [];
  let chars = 0;
  for (const message of messages.slice(-LIMITS.messages).reverse()) {
    // The two extra characters are the separator used when merging turns.
    chars += message.text.length + 2;
    if (chars > LIMITS.totalChars) break;
    kept.unshift(message);
  }
  while (kept[0].role !== 'user') kept.shift();

  const contents = [];
  for (const { role, text } of kept) {
    const geminiRole = role === 'user' ? 'user' : 'model';
    const last = contents.at(-1);
    if (last?.role === geminiRole) last.parts[0].text += `\n\n${text}`;
    else contents.push({ role: geminiRole, parts: [{ text }] });
  }
  return contents;
}

/** Yields the JSON payload of each server-sent event. */
export async function* readSse(stream) {
  const decoder = new TextDecoder();
  let buffer = '';
  const parse = (line) => (line.startsWith('data:') ? JSON.parse(line.slice(5)) : undefined);
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) {
      const data = parse(line);
      if (data) yield data;
    }
  }
  const data = parse(buffer + decoder.decode());
  if (data) yield data;
}

async function* toEvents(stream) {
  for await (const data of readSse(stream)) {
    const candidate = data.candidates?.[0];
    const text = (candidate?.content?.parts ?? [])
      .filter((part) => part.text && !part.thought)
      .map((part) => part.text)
      .join('');
    if (text) yield { text };

    if (data.promptFeedback?.blockReason) {
      yield errorBody('blocked');
      return;
    }
    const reason = candidate?.finishReason;
    if (reason === 'STOP' || reason === 'MAX_TOKENS') {
      yield { done: true, truncated: reason === 'MAX_TOKENS' };
      return;
    }
    if (reason && reason !== 'FINISH_REASON_UNSPECIFIED') {
      yield errorBody('blocked');
      return;
    }
  }
  yield errorBody('interrupted');
}

async function upstreamErrorCode(response) {
  const { status } = response;
  const detail = await response.text().catch(() => '');
  if (status === 401 || status === 403 || /API_KEY_INVALID|API key not valid/i.test(detail)) return ['invalid_key', detail];
  if (status === 404) return ['bad_model', detail];
  if (status === 429) return ['quota', detail];
  if (status >= 500) return ['busy', detail];
  return ['upstream', detail];
}

/**
 * Asks one model and waits for its first event, so that a model that fails or
 * stays silent can be replaced before anything reaches the browser.
 */
async function start(model, { key, contents, fetch, log, leaving, patience }) {
  const abort = new AbortController();
  const leave = () => abort.abort();
  leaving.addEventListener('abort', leave, { once: true });
  if (leaving.aborted) leave();
  const timer = patience && setTimeout(leave, patience);

  try {
    const response = await fetch(`${API}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents,
        generationConfig: {
          maxOutputTokens: LIMITS.outputTokens,
          thinkingConfig: { thinkingLevel: 'LOW' },
        },
      }),
      signal: abort.signal,
    });
    if (!response.ok) {
      const [code, detail] = await upstreamErrorCode(response);
      log(`${model} answered ${response.status} (${code}):`, detail.slice(0, 500));
      return { code };
    }
    const events = toEvents(response.body);
    const { value: first } = await events.next();
    if (first.error?.code === 'interrupted') {
      log(`${model} closed the answer without any text`);
      return { code: 'interrupted' };
    }
    return { first, events, abort };
  } catch (error) {
    if (leaving.aborted) return { code: 'upstream' };
    if (abort.signal.aborted) {
      log(`${model} did not start within ${patience} ms`);
      return { code: 'busy' };
    }
    log(`${model} is unreachable:`, error.message);
    return { code: 'upstream', unreachable: true };
  } finally {
    clearTimeout(timer);
  }
}

const defaultLimiter = createLimiter();
const defaultHealth = {};

export async function handleChat(
  request,
  {
    env = process.env,
    fetch = globalThis.fetch,
    limiter = defaultLimiter,
    health = defaultHealth,
    patience = PATIENCE_MS,
    now = Date.now,
    log = console.error,
  } = {},
) {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return fail('forbidden');

  let contents;
  try {
    contents = toContents(await request.json());
  } catch (error) {
    return fail(error instanceof RequestError ? error.code : 'bad_request');
  }

  const key = env.GEMINI_API_KEY?.trim();
  if (!key) return fail('missing_key');

  const visitor = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'local';
  if (!limiter(visitor)) return fail('slow_down');

  const main = env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
  const models = [...new Set([main, BACKUP_MODEL])];
  if (health.restUntil > now()) models.reverse();

  let answer;
  for (const [i, model] of models.entries()) {
    const isLast = i === models.length - 1;
    answer = await start(model, { key, contents, fetch, log, leaving: request.signal, patience: isLast ? 0 : patience });
    if (answer.events || request.signal.aborted) break;
    const passing = ['busy', 'quota', 'interrupted'].includes(answer.code) || answer.unreachable;
    if (!passing) break;
    if (model === main) health.restUntil = now() + REST_MS;
  }
  if (!answer.events) return fail(answer.code);

  const { events, abort } = answer;
  let { first } = answer;
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async pull(controller) {
      let event = first;
      first = null;
      try {
        if (!event) {
          const next = await events.next();
          if (next.done) return controller.close();
          event = next.value;
        }
      } catch (error) {
        if (abort.signal.aborted) return controller.error(error);
        log('The Gemini stream broke:', error.message);
        event = errorBody('interrupted');
      }
      controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      if (event.error) controller.close();
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(body, {
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** Lets the page say up front that the key is missing. */
export function handleStatus(env = process.env) {
  return Response.json({ ready: Boolean(env.GEMINI_API_KEY?.trim()) }, { headers: { 'cache-control': 'no-store' } });
}
