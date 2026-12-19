import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { assistantContext, buildPrompt, MAX_CHAT_BYTES, parseReply, type AssistantMode, type AssistantScope, type AssistantTarget, type Evidence, type Exchange, type Proposal } from './assistant';
import type { AskCopilot } from './editorContext';
import type { PropertyDescriptorInfo } from './engineClient';
import { StudioIcon } from './icons';
import type { TmForgeModel } from './types';
import './copilot.css';

interface PanelProps {
  open: boolean;
  ask: AskCopilot;
  pickEvidence?: () => Promise<Evidence[]>;
  target: AssistantTarget;
  explicitTarget?: AssistantTarget;
  pageId: string;
  model: TmForgeModel;
  revision: string;
  schema: PropertyDescriptorInfo[];
  editing: boolean;
  onApply: (proposal: Proposal, signal: AbortSignal) => Promise<void>;
  onClose: () => void;
}

interface Turn extends Exchange {
  scope: string;
  context?: string;
}

function Preview({ proposal, model, pageId }: { proposal: Proposal; model: TmForgeModel; pageId: string }) {
  if ('draft' in proposal) {
    const { name, boundaries, elements, flows } = proposal.draft;
    const names = new Map([...boundaries, ...elements].map(item => [item.alias, item.name]));
    return <>
      <strong>New page: {name}</strong>
      <ul>
        {boundaries.map(zone => <li key={zone.alias}>Boundary: {zone.name}</li>)}
        {elements.map(item => <li key={item.alias}>{item.name} ({item.kind}){item.boundary && ` in ${names.get(item.boundary)}`}</li>)}
        {flows.map((flow, index) => <li key={index}>{names.get(flow.from)} &rarr; {names.get(flow.to)}: {flow.name}</li>)}
      </ul>
    </>;
  }
  const page = model.diagrams?.find(item => item.id === pageId) ?? model;
  return <ul>{proposal.changes.map(({ id, field, value }) => {
    const item = [...page.elements, ...page.flows].find(object => object.id === id)!;
    const previous = field === 'name' ? item.name : item.properties?.[field];
    return <li key={`${id}:${field}`}><strong title={id}>{item.name}</strong> / {field === 'name' ? 'Name' : field}
      <del>{previous ?? '(unset)'}</del><ins>{value}</ins>
    </li>;
  })}</ul>;
}

export function CopilotPanel({ open, ask, pickEvidence, target, explicitTarget, model, revision, pageId, schema, editing, onApply, onClose }: PanelProps) {
  const [mode, setMode] = useState<AssistantMode>('Ask');
  const [scope, setScope] = useState<AssistantScope>('selection');
  const [question, setQuestion] = useState('');
  const [sources, setSources] = useState<Evidence[]>([]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState<{ proposal: Proposal; revision: string; pageId: string }>();
  const [busy, setBusy] = useState<'sending' | 'applying' | 'reading'>();
  const [error, setError] = useState('');
  const [followUp, setFollowUp] = useState(true);
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const effectiveMode = editing ? mode : 'Ask';
  const hasTarget = target.ids.length > 0 || Boolean(target.finding);
  const effectiveScope = effectiveMode === 'Draft' || (scope === 'selection' && !hasTarget) ? 'none' : scope;
  const context = assistantContext(model, pageId, target, effectiveScope, schema);
  const label = effectiveScope === 'page' ? 'Current page' : effectiveScope === 'none' ? 'No model data'
    : context.finding ? `Finding: ${context.finding.rule ?? context.finding.statement}`
    : context.objects.map(item => item.name).join(', ');
  const contextKey = JSON.stringify([pageId, context]);
  const history = turns.slice(-3).filter(turn => turn.context === contextKey).map(({ question, answer }) => ({ question, answer }));
  const includeHistory = effectiveMode === 'Ask' && history.length > 0;
  const stale = pending && (revision !== pending.revision || pageId !== pending.pageId);
  const ready = question.trim() && !pending && !busy && (effectiveMode !== 'Edit' || context.objects.length > 0);

  useLayoutEffect(() => {
    if (!open) return;
    return () => { request.current?.abort(); };
  }, [open]);
  useLayoutEffect(() => {
    if (!open || !explicitTarget) return;
    setScope('selection');
    setMode('Ask');
    if (explicitTarget.finding) setQuestion(current => current || 'Explain this finding, suggest mitigations and identify missing evidence.');
    input.current?.focus();
  }, [open, explicitTarget]);
  useLayoutEffect(() => {
    if (open && !busy && !pending) input.current?.focus();
  }, [open, busy, pending]);
  useEffect(() => {
    if (open && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, turns, pending, error]);

  async function attach(files: File[] = []) {
    const controller = new AbortController();
    request.current = controller;
    setError('');
    setBusy('reading');
    try {
      if (files.length + sources.length > 5 || files.some(file => file.size > 48000)) throw new Error('Choose up to five text files, each up to 48 KB.');
      const additions = pickEvidence ? await pickEvidence() : await Promise.all(files.map(async file => ({ name: file.name, text: await file.text() })));
      if (controller.signal.aborted) return;
      if (additions.length + sources.length > 5) throw new Error('Choose up to five text files.');
      if (additions.some(file => /[\0\ufffd]/.test(file.text))) throw new Error('Choose UTF-8 text files.');
      setSources([...sources, ...additions]);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not read the selected files.');
    } finally { request.current = null; setBusy(undefined); }
  }

  async function send() {
    if (!ready) return;
    const controller = new AbortController();
    request.current = controller;
    const exchange = { question: question.trim(), scope: label, answer: '' };
    const previous = turns.slice(-19);
    setBusy('sending');
    setError('');
    let reply = '';
    let replyBytes = 0;
    const encoder = new TextEncoder();
    try {
      const prompt = buildPrompt(effectiveMode, exchange.question, context, schema, sources, includeHistory && followUp ? history : []);
      setTurns([...previous, exchange]);
      setQuestion('');
      await ask(prompt, chunk => {
        if (controller.signal.aborted) return;
        replyBytes += encoder.encode(chunk).length;
        if (replyBytes > MAX_CHAT_BYTES) throw new Error('Reply exceeded 64 KiB.');
        reply += chunk;
        if (effectiveMode === 'Ask') setTurns([...previous, { ...exchange, answer: reply }]);
      }, controller.signal);
      controller.signal.throwIfAborted();
      const { answer, proposal } = parseReply(effectiveMode, reply, context, schema);
      setTurns([...previous, { ...exchange, answer, context: effectiveMode === 'Ask' && !sources.length ? contextKey : undefined }]);
      setSources([]);
      if (proposal) setPending({ proposal, pageId, revision });
    } catch (failure) {
      setTurns(turns);
      setQuestion(exchange.question);
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Could not reach Copilot.');
    } finally {
      request.current = null;
      setBusy(undefined);
    }
  }

  async function accept() {
    if (!pending || stale || busy || !editing) return;
    const controller = new AbortController();
    request.current = controller;
    setError('');
    setBusy('applying');
    try {
      await onApply(pending.proposal, controller.signal);
      setPending(undefined);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'Could not apply changes.');
    } finally {
      request.current = null;
      setBusy(undefined);
    }
  }

  const suggestions = effectiveMode === 'Draft' ? ['Draft a diagram from the attached sources.']
    : effectiveMode === 'Edit' ? ['Suggest clearer names.', 'Draft a review context note.']
    : context.finding ? ['Explain this finding.', 'Suggest mitigations and evidence to verify them.']
    : !context.objects.length ? ['What should I model first?', 'Review the attached architecture notes.']
    : ['Explain the data flow.', 'What evidence is missing?', 'Which trust boundaries matter here?'];
  return <aside className="copilot-panel" aria-labelledby={titleId} hidden={!open} onKeyDown={event => {
    if (event.key === 'Escape' && !event.defaultPrevented) { event.stopPropagation(); onClose(); }
  }}>
    <header><StudioIcon name="bolt" /><h2 id={titleId}>GitHub Copilot</h2>
      <button type="button" className="threat-action" disabled={Boolean(busy)} onClick={() => {
        setTurns([]); setSources([]); setPending(undefined); setQuestion(''); setError(''); input.current?.focus();
      }}>Clear chat</button>
      <button type="button" className="rail-button" title="Close Copilot" aria-label="Close Copilot" onClick={onClose}>&times;</button>
    </header>
    {!pending && <div className="copilot-modes" role="group" aria-label="Copilot mode">
      {(['Ask', 'Edit', 'Draft'] as const).map(option => <button type="button" key={option} aria-pressed={option === effectiveMode}
        title={option === 'Ask' ? 'Ask about shared context' : option === 'Edit' ? 'Propose names and properties' : 'Propose a new diagram page'}
        disabled={Boolean(busy || (!editing && option !== 'Ask'))} onClick={() => { setMode(option); setError(''); input.current?.focus(); }}>{option}</button>)}
    </div>}
    <div className="copilot-log" ref={log}>
      {!turns.length && <div className="copilot-suggestions">{suggestions.map(prompt => <button type="button" key={prompt}
        onClick={() => { setQuestion(prompt); input.current?.focus(); }}>{prompt}</button>)}</div>}
      {turns.map((turn, index) => <div className="copilot-turn" key={index}>
        <div className="copilot-question"><small>{turn.scope}</small>{turn.question}</div>
        {turn.answer && <div className="copilot-answer">{turn.answer}</div>}
      </div>)}
      {busy && <div role="status">{busy === 'sending' ? 'Responding...' : busy === 'reading' ? 'Reading files...' : 'Checking changes...'}</div>}
      {pending && <section className="copilot-preview" aria-label="Proposed changes">
        <h3>{'changes' in pending.proposal ? `Proposed edits (${pending.proposal.changes.length})` : 'Proposed diagram'}</h3>
        {stale ? <p role="alert">The diagram changed. Reject this proposal and ask again.</p> : <Preview proposal={pending.proposal} model={model} pageId={pageId} />}
      </section>}
      {error && <p role="alert">{error}</p>}
    </div>
    {pending ? <div className="copilot-decisions">
      <button className="btn btn-primary" type="button" disabled={Boolean(stale || busy || !editing)} onClick={() => void accept()}>Accept</button>
      <button className="btn" type="button" disabled={Boolean(busy)} onClick={() => { setPending(undefined); setError(''); }}>Reject</button>
    </div> : <form className="copilot-composer" onSubmit={event => { event.preventDefault(); void send(); }}>
      <div className="copilot-scope">
        <select aria-label="Shared model context" value={effectiveScope} title={label} disabled={Boolean(busy || pending || effectiveMode === 'Draft')}
          onChange={event => setScope(event.target.value as AssistantScope)}>
          <option value="none">No model data</option>
          {hasTarget && <option value="selection">{effectiveScope === 'selection' ? label : 'Selection'}</option>}
          <option value="page">Current page</option>
        </select>
        <input type="file" hidden multiple ref={picker} aria-label="Select source files" onChange={event => {
          const files = Array.from(event.target.files ?? []); event.target.value = '';
          if (files.length) void attach(files);
        }} />
        <button className="btn" type="button" disabled={Boolean(busy) || sources.length >= 5}
          title="Attach text sources for review" onClick={() => pickEvidence ? void attach() : picker.current?.click()}>Attach</button>
      </div>
      {sources.map((source, index) => <button key={index} type="button" className="copilot-source" disabled={Boolean(busy)}
        aria-label={`Remove ${source.name}`} onClick={() => setSources(sources.filter((_, position) => position !== index))}>{source.name} &times;</button>)}
      {includeHistory && <label><input type="checkbox" disabled={Boolean(busy)} checked={followUp} onChange={event => setFollowUp(event.target.checked)} /> Include {history.length} previous {history.length === 1 ? 'reply' : 'replies'}</label>}
      <details><summary>Context sent to Copilot</summary><pre>{JSON.stringify({ context, sources, history: includeHistory && followUp ? history : [] }, null, 2)}</pre></details>
      <div className="copilot-input">
        <textarea rows={3} aria-label="Message Copilot" placeholder={effectiveMode === 'Ask' ? 'Ask Copilot' : effectiveMode === 'Draft' ? 'Describe the new diagram' : 'Describe the change'}
          disabled={Boolean(busy || pending)} value={question} onChange={event => setQuestion(event.target.value)} onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (!event.repeat) void send(); }
          }} />
        {busy === 'sending' ? <button type="button" className="btn btn-icon" title="Stop" aria-label="Stop response" onClick={() => request.current?.abort()}>&#9632;</button>
          : <button className="btn btn-primary btn-icon" type="submit" disabled={!ready} title="Send to Copilot" aria-label="Send to Copilot">&uarr;</button>}
      </div>
    </form>}
  </aside>;
}
