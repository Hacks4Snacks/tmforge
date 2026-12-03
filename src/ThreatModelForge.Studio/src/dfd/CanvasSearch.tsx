import { useEffect, useId, useMemo, useState } from 'react';

/** One searchable item: a placed node or a flow, with the page it lives on. */
export interface SearchItem {
  id: string;
  name: string;
  kind: string;
  pageId: string;
  pageName: string;
}

const KIND_LABEL: Record<string, string> = {
  process: 'Process',
  datastore: 'Data store',
  external: 'External',
  boundary: 'Trust boundary',
  flow: 'Flow',
};

/** How many matches to show at once, to keep the dropdown bounded on large models. */
const MAX_RESULTS = 12;

/**
 * A canvas search box: type to find any placed element or flow across every page and jump to it —
 * switching pages, selecting it, and framing it in view. This extends the palette's stencil search
 * from the catalog to the model's own contents, and reuses the same jump-to affordance the analysis
 * panel already offers for findings.
 */
export function CanvasSearch({ items, onJump }: { items: SearchItem[]; onJump: (item: SearchItem) => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const q = query.trim().toLowerCase();

  const matches = useMemo(() => {
    if (!q) {
      return [];
    }
    const terms = q.split(/\s+/);
    return items.filter(item => {
      const description = `${item.name} ${KIND_LABEL[item.kind] ?? item.kind} ${item.pageName}`.toLowerCase();
      return terms.every(term => description.includes(term));
    });
  }, [items, q]);

  const selected = Math.min(active, Math.max(0, matches.length - 1));
  const start = Math.floor(selected / MAX_RESULTS) * MAX_RESULTS;
  const visible = matches.slice(start, start + MAX_RESULTS);
  const selectedId = matches.length ? `${listId}-${selected}` : undefined;
  useEffect(() => {
    if (selectedId) document.getElementById(selectedId)?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedId]);

  const jump = (item: SearchItem) => {
    onJump(item);
    setQuery('');
  };

  return (
    <div className="canvas-search" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setQuery(''); }}>
      <input
        className="canvas-search-input"
        type="search"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={Boolean(q)}
        aria-controls={q ? listId : undefined}
        aria-activedescendant={selectedId}
        placeholder="Find element"
        aria-label="Find an element or flow on the canvas"
        value={query}
        onChange={(event) => { setActive(0); setQuery(event.target.value); }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && matches[selected]) {
            event.preventDefault();
            jump(matches[selected]);
          } else if (matches.length && ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : event.key === 'PageDown' ? MAX_RESULTS : -MAX_RESULTS;
            setActive(event.key === 'Home' ? 0 : event.key === 'End' ? matches.length - 1 : Math.max(0, Math.min(matches.length - 1, selected + step)));
          } else if (event.key === 'Escape') {
            event.preventDefault();
            setQuery('');
          }
        }}
      />
      {q ? (
        <div className="canvas-search-results"><ul id={listId} role="listbox" aria-label="Matching objects">
          {matches.length === 0 ? (
            <li className="canvas-search-empty">No matches</li>
          ) : (
            visible.map((item, index) => (
              <li key={`${item.pageId}:${item.id}`} role="option" id={`${listId}-${start + index}`} aria-selected={start + index === selected}
                className="canvas-search-item" onMouseDown={event => event.preventDefault()} onClick={() => jump(item)}>
                  <span className="canvas-search-name">{item.name}</span>
                  <span className="canvas-search-meta">
                    {KIND_LABEL[item.kind] ?? item.kind} · {item.pageName}
                  </span>
              </li>
            ))
          )}
        </ul>{matches.length > MAX_RESULTS && <div className="search-paging">
          <button type="button" className="btn btn-icon" aria-label="Previous matches" title="Previous matches" disabled={!start} onMouseDown={event => event.preventDefault()} onClick={() => setActive(start - MAX_RESULTS)}>‹</button>
          <span aria-live="polite">{start + 1}-{start + visible.length} of {matches.length}</span>
          <button type="button" className="btn btn-icon" aria-label="Next matches" title="Next matches" disabled={start + visible.length === matches.length} onMouseDown={event => event.preventDefault()} onClick={() => setActive(start + MAX_RESULTS)}>›</button>
        </div>}</div>
      ) : null}
    </div>
  );
}
