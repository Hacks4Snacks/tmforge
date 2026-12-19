import type { AskCopilot } from './dfd/editorContext';
import { MAX_CHAT_BYTES } from './dfd/assistant';

export const browserCopilot: AskCopilot = async (prompt, onText, signal) => {
  const response = await fetch('/copilot/chat', {
    method: 'POST', credentials: 'omit', redirect: 'error', signal,
    headers: { 'Content-Type': 'text/plain;charset=UTF-8', 'X-TMForge-Studio': 'copilot' }, body: prompt,
  });
  if (response.status === 429) throw new Error('Another Copilot request is running. Try again when it finishes.');
  if (!response.ok || !response.body || !response.headers.get('content-type')?.startsWith('application/x-ndjson')) {
    throw new Error('Copilot service unavailable. Check the local Studio launcher.');
  }
  const reader = response.body.pipeThrough(new TextDecoderStream('utf-8', { fatal: true })).getReader();
  let buffer = '';
  let complete = false;
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop()!;
      if (buffer.length > MAX_CHAT_BYTES * 6) throw new Error('Copilot reply is too large.');
      for (const line of lines) {
        if (!line.trim()) continue;
        if (complete) throw new Error('Unexpected data after Copilot reply.');
        const frame = JSON.parse(line);
        if (typeof frame.error === 'string') throw new Error(frame.error);
        if (frame.done === true) complete = true;
        else if (typeof frame.text === 'string') {
          length += frame.text.length;
          if (length > MAX_CHAT_BYTES) throw new Error('Copilot reply is too large.');
          onText(frame.text);
        } else throw new Error('Invalid Copilot stream.');
      }
    }
    if (!complete || buffer.trim()) throw new Error('Copilot reply was interrupted. Nothing was applied.');
  } finally {
    await reader.cancel();
  }
};
