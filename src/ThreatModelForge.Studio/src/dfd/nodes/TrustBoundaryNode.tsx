import { useContext } from 'react';
import { NodeResizer, type NodeProps } from '@xyflow/react';
import { DfdActionsContext, DfdReadOnlyContext, useInlineLabelEdit } from '../editorContext';
import type { DfdNode } from '../types';

/** A resizable dashed region that sits behind the other nodes (zIndex 0). Double-click the label to rename. */
export function TrustBoundaryNode({ id, data, selected }: NodeProps<DfdNode>) {
  const actions = useContext(DfdActionsContext);
  const readOnly = useContext(DfdReadOnlyContext);
  const rename = useInlineLabelEdit(data.label, value => actions.renameNode(id, value));

  return (
    <div className="dfd-boundary">
      <NodeResizer
        isVisible={selected && !readOnly}
        minWidth={140}
        minHeight={90}
        lineClassName="dfd-resize-line"
        handleClassName="dfd-resize-handle"
      />
      {rename.editing ? (
        <input className="dfd-boundary-label-input nodrag" autoFocus {...rename.input} />
      ) : (
        <span
          className="dfd-boundary-label"
          onDoubleClick={(event) => {
            event.stopPropagation();
            rename.start();
          }}
        >
          {data.label}
        </span>
      )}
    </div>
  );
}
