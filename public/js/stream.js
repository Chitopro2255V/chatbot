export class ChatError extends Error {
  constructor({ code, message }) {
    super(message);
    this.code = code;
  }
}

const OFFLINE = { code: 'offline', message: 'No hay conexión con el servidor. Revisa tu internet e inténtalo otra vez.' };
const CUT = { code: 'interrupted', message: 'La respuesta se cortó a la mitad. Pídela otra vez.' };

/** Sends the conversation and yields the answer piece by piece. */
export async function* askEne(messages, signal, fetch = globalThis.fetch) {
  let response;
  try {
    response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: messages.map(({ role, text }) => ({ role, text })) }),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ChatError(OFFLINE);
  }

  if (!response.ok || !response.body) {
    const body = await response.json().catch(() => null);
    throw new ChatError(
      body?.error?.message ? body.error : { code: 'server', message: `El servidor respondió con un error ${response.status}. Inténtalo otra vez.` },
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = done ? '' : lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.error) throw new ChatError(event.error);
        yield event;
        if (event.done) return;
      }
      if (done) throw new ChatError(CUT);
    }
  } catch (error) {
    if (signal?.aborted || error instanceof ChatError) throw error;
    throw new ChatError(CUT);
  } finally {
    reader.cancel().catch(() => {});
  }
}
