import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserCopilot } from '../browserCopilot';
import { assistantContext, buildPrompt, draftPage, editGraph, parseReply } from './assistant';
import { pagesFromModel } from './mapping';
import type { TmForgeModel } from './types';
import type { PropertyDescriptorInfo } from './engineClient';

const model: TmForgeModel = {
  schema: 'tmforge-json', version: '0.1',
  elements: [{ id: 'api', kind: 'process', name: 'API', x: 0, y: 0 }, { id: 'db', kind: 'datastore', name: 'Store', x: 200, y: 0 },
    { id: 'other', kind: 'process', name: 'Unrelated', x: 0, y: 100 }],
  flows: [{ id: 'write', source: 'api', target: 'db', name: 'Save', properties: { Protocol: 'HTTPS', Secret: 'private' } }],
  notes: [{ id: 1, message: 'Personal', date: '2026-12-18' }],
};
const schema: PropertyDescriptorInfo[] = [{ appliesTo: 'flow', name: 'Protocol', kind: 'enum', values: ['HTTPS', 'Unknown'], default: 'Unknown' }];
const selected = assistantContext(model, 'one', { ids: ['write'] }, 'selection', schema);

describe('Browser Copilot transport', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  function stream(...parts: string[]) {
    const body = new ReadableStream({ start(controller) {
      for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
      controller.close();
    } });
    const fetch = vi.fn(async () => new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } }));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  it('streams partial lines in order without browser credentials', async () => {
    const fetch = stream('{"text":"Fir', 'st"}\n{"text":"Second"}\n', '{"done":true}\n');
    const write = vi.fn();
    const { signal } = new AbortController();
    await browserCopilot('request', write, signal);
    expect(fetch).toHaveBeenCalledWith('/copilot/chat', expect.objectContaining({ method: 'POST', body: 'request', signal, credentials: 'omit', redirect: 'error' }));
    expect(write.mock.calls).toEqual([['First'], ['Second']]);
  });

  it('rejects incomplete streams, service errors and late frames', async () => {
    for (const reply of ['{"text":"{}"}\n', '{"error":"Unavailable"}\n', '{"done":true}\n{"text":"unexpected"}\n']) {
      stream(reply);
      await expect(browserCopilot('test', vi.fn(), new AbortController().signal)).rejects.toThrow();
    }
  });

  it('checks access and streams the public code without a prompt or browser credentials', async () => {
    const { signal } = new AbortController();
    const onCode = vi.fn();
    const options = expect.objectContaining({ method: 'POST', body: undefined, signal, credentials: 'omit', redirect: 'error' });
    const check = stream('{"status":"signedOut"}\n');
    await expect(browserCopilot.access('status', onCode, signal)).resolves.toMatchObject({ status: 'signedOut' });
    expect(check).toHaveBeenCalledWith('/copilot/status', options);
    expect(onCode).not.toHaveBeenCalled();
    const login = stream('{"userCode":"ABCD-', '1234","url":"https://other.invalid"}\n', '{"status":"ready","login":"studio-test"}\n');
    await expect(browserCopilot.access('login', onCode, signal)).resolves.toEqual({ status: 'ready', login: 'studio-test' });
    expect(login).toHaveBeenCalledWith('/copilot/login', options);
    expect(onCode.mock.calls).toEqual([['ABCD-1234']]);
  });

  it('rejects malformed codes and incomplete or cross-operation sign-in frames', async () => {
    const { signal } = new AbortController();
    for (const frame of [{ userCode: 'bad' }, { status: 'unknown' }, { done: true }, { text: 'not a login' }]) {
      stream(JSON.stringify(frame) + '\n');
      const onCode = vi.fn();
      await expect(browserCopilot.access('login', onCode, signal)).rejects.toThrow();
      expect(onCode).not.toHaveBeenCalled();
    }
    stream('{"userCode":"ABCD-1234"}\n');
    await expect(browserCopilot.access('login', vi.fn(), signal)).rejects.toThrow(/interrupted/);
    stream('{"status":"signedOut"}\n');
    await expect(browserCopilot('message', vi.fn(), signal)).rejects.toMatchObject({ access: { status: 'signedOut' } });
  });
});

describe('Studio assistant', () => {
  it('keeps original geometry and unrelated data while assigning distinct IDs to new pages', () => {
    const [page] = pagesFromModel(model);
    const next = editGraph(page, [{ id: 'api', field: 'name', value: 'Orders' }, { id: 'write', field: 'Protocol', value: 'Unknown' }]);
    expect(next.nodes[0]).toMatchObject({ id: 'api', position: { x: 0, y: 0 }, data: { label: 'Orders' } });
    expect(next.edges[0]).toMatchObject({ id: 'write', source: 'api', target: 'db', data: { properties: { Protocol: 'Unknown', Secret: 'private' } } });
    expect(page.nodes[0].data.label).toBe('API');
    expect(page.edges[0].data?.properties?.Protocol).toBe('HTTPS');
    const draft = draftPage('Orders', model);
    expect(draft.edges[0].source).toBe(draft.nodes[0].id);
    expect(draft.edges[0].target).toBe(draft.nodes[1].id);
    expect(draft.nodes[0].id).not.toBe('api');
  });

  it('shares selected flow endpoints and catalog values, not the whole document or untyped fields', () => {
    const prompt = buildPrompt('Ask', 'Explain this', selected, schema, [], []);
    expect(prompt).toContain('API');
    expect(prompt).toContain('Store');
    expect(prompt).toContain('HTTPS');
    expect(prompt).not.toMatch(/private|Personal|Unrelated/);
    expect(assistantContext(model, 'one', { ids: ['api'] }, 'none', schema)).toEqual({ objects: [] });
    expect(() => buildPrompt('Ask', 'Text'.repeat(20000), selected, schema, [], [])).toThrow(/64 KiB/);
  });

  it('accepts only scoped edits in Edit mode and never interprets answers as edits', () => {
    const edit = { id: 'write', field: 'Protocol', value: 'Unknown' };
    const reply = JSON.stringify({ summary: 'Update protocol', changes: [edit] });
    expect(parseReply('Ask', reply, selected, schema)).toEqual({ answer: reply });
    expect(parseReply('Edit', '```json\n' + reply + '\n```', selected, schema).proposal).toEqual({ changes: [edit] });
    for (const item of [{ id: 'api' }, { field: 'state' }, { value: 'bad' }, { remove: true }, { field: '__proto__' }]) {
      expect(() => parseReply('Edit', JSON.stringify({ summary: 'Edit', changes: [{ ...edit, ...item }] }), selected, schema)).toThrow();
    }
  });

  it('requires a bounded, fully linked draft without extra operations', () => {
    const draft = { name: 'Orders', elements: [{ alias: 'api', name: 'API', kind: 'process' }, { alias: 'db', name: 'Store', kind: 'store' }],
      flows: [{ from: 'api', to: 'db', name: 'Save' }] };
    const read = (value: unknown) => parseReply('Draft', JSON.stringify({ summary: 'Proposed page', draft: value }), selected, schema);
    expect(read(draft).proposal).toMatchObject({ draft });
    expect(() => read({ ...draft, threats: [] })).toThrow();
    expect(() => read({ ...draft, elements: draft.elements.slice(0, 1) })).toThrow(/endpoint/);
    expect(() => read({ ...draft, elements: [...draft.elements, draft.elements[0]] })).toThrow(/alias/);
  });
});
