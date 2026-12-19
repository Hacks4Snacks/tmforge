import { useEffect, useId, useRef, useState } from 'react';
import { ForgeMark, UndoIcon, RedoIcon, StudioIcon } from './icons';

interface ExportFormat {
  id: string;
  displayName: string;
}

/** One entry in a toolbar dropdown. */
interface MenuOption {
  id: string;
  label: string;
  href?: string;
  disabled?: boolean;
  /** Secondary line explaining what the artifact actually is. */
  hint?: string;
}

/**
 * A compact toolbar dropdown. It replaces a native `<select>`, which stretched to its widest option,
 * and closes on outside click or Escape.
 */
function ToolbarMenu({
  label,
  title,
  options,
  onSelect,
  disabled = false,
  ariaLabel,
}: {
  label: string;
  title: string;
  options: MenuOption[];
  onSelect: (id: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onPointer = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointer);
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
    return () => {
      document.removeEventListener('mousedown', onPointer);
    };
  }, [open]);

  const choose = (id: string) => {
    if (ref.current?.contains(document.activeElement)) trigger.current?.focus();
    onSelect(id);
    setOpen(false);
  };

  return (
    <div className="menu" ref={ref}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus();
        } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          event.preventDefault();
          if (!open) { setOpen(true); return; }
          const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];
          const index = items.indexOf(document.activeElement as HTMLElement);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
          items[next]?.focus();
        }
      }}>
      <button
        ref={trigger}
        className="btn"
        disabled={disabled || !options.some(option => !option.disabled)}
        aria-haspopup="menu"
        aria-label={ariaLabel}
        aria-expanded={open}
        title={title}
        onClick={() => setOpen((value) => !value)}
      >
        {label} ▾
      </button>
      {open && (
        <div className="menu-list" role="menu">
          {options.map((option) => option.href ? (
            <a key={option.id} role="menuitem" className="menu-item" href={option.href} target="_blank" rel="noopener noreferrer"
              title="Open documentation in a new tab" onClick={() => choose(option.id)}>{option.label}</a>
          ) : (
            <button
              key={option.id}
              type="button"
              role="menuitem"
              disabled={option.disabled}
              className="menu-item"
              onClick={() => choose(option.id)}
            >
              <span>{option.label}</span>
              {option.hint ? <span className="menu-item-hint">{option.hint}</span> : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const INTERACTIVE_EXPORT = 'interactive-html';

/** A compact dropdown for Export/convert. */
function ExportMenu({ formats, onExport }: { formats: ExportFormat[]; onExport: (formatId: string) => void }) {
  return (
    <ToolbarMenu
      label="Export"
      title="Export or convert to a file format"
      options={[
        { id: INTERACTIVE_EXPORT, label: 'Interactive threat model', hint: 'HTML · offline, read-only' },
        ...formats.map((format) => ({ id: format.id, label: format.displayName })),
      ]}
      onSelect={onExport}
    />
  );
}

/**
 * The report formats the engine can render. Threat-model reports and analysis (findings) artifacts
 * are deliberately separated: the first is the document a reviewer reads, the second is the evidence
 * a pipeline gates on. The SVG entry says "diagram" because it is the picture, not a threat report.
 */
export const REPORT_OPTIONS: MenuOption[] = [
  { id: 'html', label: 'Threat model report', hint: 'HTML · threats, mitigations, diagrams' },
  { id: 'svg', label: 'Diagram only', hint: 'SVG · every page, no analysis' },
  { id: 'findings-html', label: 'Findings report', hint: 'HTML · analysis results' },
  { id: 'findings-sarif', label: 'Findings (SARIF)', hint: 'SARIF · code scanning / CI' },
  { id: 'findings-json', label: 'Findings (JSON)', hint: 'JSON · automation' },
];

interface ToolbarProps {
  engineLabel: string;
  engineOnline: boolean;
  /** True in a static demo build (no /v1 engine): the engine pill frames it as in-browser. */
  demo?: boolean;
  docsUrl?: string;
  exportFormats: ExportFormat[];
  onExport: (formatId: string) => void;
  onImport: () => void;
  onSave: () => void;
  onShare?: () => void;
  onNotes?: () => void;
  /** Opens the three-way merge / conflict-resolution dialog. */
  onMerge: () => void;
  onCompare: () => void;
  onLoadWorkflowPaths: () => void;
  /** True when the model has changes not yet written to a file. */
  dirty: boolean;
  /** Name of the file the model is bound to (what Save overwrites), or null when unsaved. */
  fileName: string | null;
  onAnalyze: () => void;
  /** Downloads a report from the engine, by report format id. */
  onReport: (reportId: string) => void;
  onClear: () => void;
  analyzing?: boolean;
  /** Tidies the existing layout with engine validation, or only its visual labels. */
  onTidy: (mode: 'tidy' | 'labels') => void;
  previewLabels?: boolean;
  onTogglePreview?: () => void;
  onKeepLabels?: () => void;
  tidying?: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export function Toolbar(props: ToolbarProps) {
  const untitled = !props.fileName && !props.dirty;
  const busyLabel = 'Analyzing...';
  const [moreOpen, setMoreOpen] = useState(false);
  const moreId = useId();
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const secondary = useRef<HTMLDivElement>(null);
  const runCommand = (command?: () => void) => {
    if (moreOpen) { setMoreOpen(false); moreTrigger.current?.focus(); }
    command?.();
  };
  useEffect(() => {
    if (!moreOpen) return;
    const outside = (event: PointerEvent) => {
      if (!secondary.current?.contains(event.target as Node) && !moreTrigger.current?.contains(event.target as Node)) setMoreOpen(false);
    };
    const media = window.matchMedia?.('(max-width: 1100px)');
    const resized = () => { if (!media?.matches) setMoreOpen(false); };
    document.addEventListener('pointerdown', outside);
    media?.addEventListener('change', resized);
    return () => { document.removeEventListener('pointerdown', outside); media?.removeEventListener('change', resized); };
  }, [moreOpen]);
  return (
    <header className="toolbar" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setMoreOpen(false);
    }} onKeyDown={event => {
      if (moreOpen && event.key === 'Escape') { event.preventDefault(); setMoreOpen(false); moreTrigger.current?.focus(); }
    }}>
      <ForgeMark />
      <div className="toolbar-title">
        <h1 className="toolbar-brand" aria-label="Threat Model Forge Studio">TMForge <small>Studio</small></h1>
        <div className="toolbar-identity">
          {props.fileName && <span className="file-chip" title={`Editing ${props.fileName}`}>{props.fileName}</span>}
          <span className={`save-status ${props.dirty ? 'dirty' : 'clean'}${untitled ? ' untitled' : ''}`} title={untitled ? 'Untitled model' : props.dirty ? 'You have unsaved changes' : 'All changes saved'}>
            {untitled ? 'Untitled model' : props.dirty ? '● Unsaved' : '✓ Saved'}
          </span>
        </div>
      </div>
      <span className={`engine-pill ${props.engineOnline ? 'online' : 'offline'}`}
        title={props.demo ? 'Runs entirely in your browser — no server. Your model never leaves this page.' : props.engineLabel}>
        <span className="engine-dot" /><span className="engine-label">{props.engineOnline ? props.engineLabel : 'Offline'}</span>
      </span>

      <div className="toolbar-group toolbar-primary">
        <button className="btn btn-icon" aria-label="Open File" title="Open file" onClick={props.onImport}><StudioIcon name="open" /></button>
        <button className="btn btn-icon" aria-label="Save" onClick={props.onSave}
          title={props.fileName ? `Save to ${props.fileName} (⌘S)` : 'Save to a file (⌘S)'}><StudioIcon name="save" /></button>
        <button className="btn btn-primary analyze-command" onClick={props.onAnalyze} disabled={props.analyzing} aria-busy={Boolean(props.analyzing)}
          title="Analyze the model: generate the categorized threat register and check model hygiene">
          <span className="analyze-measure" aria-hidden="true">{busyLabel}</span>
          <span>{props.analyzing ? busyLabel : <><StudioIcon name="bolt" />Analyze</>}</span>
        </button>
      </div>
      <div className="toolbar-group toolbar-history">
        <button className="btn btn-icon" onClick={() => runCommand(props.onUndo)} disabled={!props.canUndo} aria-label="Undo" title="Undo (⌘Z)">
          <UndoIcon />
        </button>
        <button className="btn btn-icon" onClick={() => runCommand(props.onRedo)} disabled={!props.canRedo} aria-label="Redo" title="Redo (⇧⌘Z)">
          <RedoIcon />
        </button>
      </div>

      <button ref={moreTrigger} type="button" className="btn btn-icon toolbar-more" aria-label="More commands" title="More commands"
        aria-expanded={moreOpen} aria-controls={moreId} onClick={() => setMoreOpen(!moreOpen)}><StudioIcon name="more" /></button>
      <div ref={secondary} id={moreId} className="toolbar-secondary" data-open={moreOpen} role="group" aria-label="More Studio commands">
      <span className="toolbar-div" />

      <div className="toolbar-group toolbar-menus">
        <ToolbarMenu label="Document" ariaLabel="Document" title="Document actions" options={[
          ...(props.onNotes ? [{ id: 'notes', label: 'Model notes' }] : []),
          ...(props.onShare ? [{ id: 'share', label: 'Share model' }] : []),
          ...(props.docsUrl ? [{ id: 'docs', label: 'Documentation', href: props.docsUrl }] : []),
          { id: 'clear', label: 'Clear workspace' },
        ]} onSelect={id => runCommand(id === 'clear' ? props.onClear : id === 'share' ? props.onShare : id === 'notes' ? props.onNotes : undefined)} />
        <ExportMenu formats={props.exportFormats} onExport={format => runCommand(() => props.onExport(format))} />
        <ToolbarMenu label="Review" ariaLabel="Review" title="Review model" options={[
          { id: 'compare', label: 'Compare', disabled: !props.engineOnline, hint: props.engineOnline ? undefined : 'Requires the analysis engine' },
          { id: 'merge', label: 'Merge' },
          { id: 'workflows', label: 'Load workflow paths' },
        ]} onSelect={id => runCommand(id === 'compare' ? props.onCompare : id === 'merge' ? props.onMerge : props.onLoadWorkflowPaths)} />
        <ToolbarMenu
          label="Report"
          title="Download a threat model report, the diagram, or the analysis findings"
          options={REPORT_OPTIONS}
          onSelect={format => runCommand(() => props.onReport(format))}
        />
      </div>

      <div className="toolbar-group toolbar-tidy">
        <button
          className="btn tidy-command"
          disabled={props.tidying || !props.engineOnline}
          aria-busy={Boolean(props.tidying)}
          aria-label={props.tidying ? 'Tidying...' : undefined}
          onClick={() => runCommand(() => props.onTidy('tidy'))}
          title={props.engineOnline ? 'Tidy the existing layout, preserving its arrangement and trust boundaries' : 'Tidy requires the engine; Labels only is available in Tidy options'}
        >
          Tidy
        </button>
        <ToolbarMenu
          label=""
          ariaLabel="Tidy options"
          title="Tidy options"
          disabled={props.tidying}
          options={[
            { id: 'labels', label: 'Labels only' },
            ...(props.onTogglePreview ? [{ id: 'preview', label: props.previewLabels ? 'Show original labels' : 'Preview clear labels' }] : []),
            ...(props.onKeepLabels ? [{ id: 'keep', label: 'Keep preview positions' }] : []),
          ]}
          onSelect={id => runCommand(id === 'preview' ? props.onTogglePreview : id === 'keep' ? props.onKeepLabels : () => props.onTidy('labels'))}
        />
      </div>
      <button
        className="btn btn-icon"
        onClick={() => runCommand(props.onToggleTheme)}
        aria-label="Toggle dark mode"
        aria-pressed={props.theme === 'dark'}
        title={props.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      >
        <StudioIcon name={props.theme === 'dark' ? 'sun' : 'moon'} />
      </button>
      </div>
    </header>
  );
}
