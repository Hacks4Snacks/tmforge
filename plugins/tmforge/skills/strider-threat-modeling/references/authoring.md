# Ledger authoring and examples

Use the [schema](../assets/analysis.schema.json) and [example ledger](../assets/analysis.example.json) for
field shapes. Examples illustrate the format, not facts about the system under review.

For `source` evidence, `reference` is the file's path relative to its repository root. Put the symbol, key or
line range in `locator`. Cite a file outside the reviewed repositories by URL. The validator's `--root` option
rejects a `source` path that does not exist.

## Trace producers and handoffs

Resolve triggers from the wiring, not the job name. For example, when a controller watches an object, trace
the registration, filters and object writer. A change notification does not establish a direct call from
the writer to the controller. Follow configuration fields into their consumers, not just literal resource names.

- For `Gateway -> Queue -> Worker`, draw two transfers, even within a boundary. Do not draw `Gateway -> Worker`.
- When the worker initiates the dequeue, the data still moves `Queue -> Worker`. Label it `Consume queued order`
  and explain the initiating read in `reviewContext`, backed by the flow's `evidenceIds`. A separate request
  is warranted only when security-relevant, for example when it carries a credential. Do not infer push or pull.
- Reuse equivalent retries and routine polls. Omit an empty HTTP 202 that only confirms receipt; retain a
  scoped token or an acknowledgement that authorizes deletion as a material reverse flow.

Name flows with a short verb and asset, usually two to four words. `{"id":"F1","name":"Submit order"}` displays
as `F1: Submit order` exactly once. Keep protocol, field lists, evidence IDs and controls off the label unless a
short qualifier distinguishes material flows. Use optional `reviewContext` on boundaries, elements and flows to
explain the trust change, responsibility or purpose. Separate observed behavior, design intent and unknowns;
cite the object's existing `evidenceIds`. Keep finding descriptions for actual risks.

## Unsupported inferences

After reconstructing a handoff from sources, separate what the evidence establishes from the conclusion
drawn from it. These examples illustrate reasoning errors, not findings to add to a model.

| Unsupported inference | What to check instead |
| --- | --- |
| The workload was assigned identity A, so the receiver saw A. | Trace the active client's credential selection and look for the principal recorded by the receiver. If only assignment is known, leave the effective identity unknown. |
| No writer was found, so an administrator must populate the store. | Check renderers, controllers and external producers. Use `producerRationale` for a known excluded writer. A missing writer is an evidence gap, not a human actor. |
| Two pods share a Kubernetes namespace, so their traffic crosses no boundary. | Check the pods' network modes and actual network namespaces separately from namespace authority. Derive crossings from the endpoints' memberships on each axis. |
| The image includes a policy, so the request is protected. | Follow the startup command, bound listener and request handler to the enforcement decision. Distinguish a policy proven unused from one whose execution cannot be established. |

## Paths and pages

New ledgers declare `workflowPaths`. Reuse stable flow IDs in traversal order; each target must be the next
source. For example, two outcomes can share their first transfer:

```json
{
  "workflowPaths": [
    {"name":"Deliver order","flowIds":["F7","F2","F5"],"evidenceIds":["E003"]},
    {"name":"Return correction token","flowIds":["F7","F9"],"evidenceIds":["E004"]}
  ]
}
```

Show the primary path first. Add a branch for a distinct security outcome, not every execution variant. Cite the
ordering; timing or a shared dependency does not prove a transfer. Use `workflowPaths: []` when no path is
evidenced; older ledgers may omit it. An optional path `links` entry such as
`{"kind":"related-view","path":"Publish artifact","evidenceIds":["E003"]}` supplies context. Use `continues-on`
only when evidence establishes that execution resumes in the named path after the last step.

For multi-page diagrams, declare ordered `pages: [{"id":"PG1","name":"Runtime"}, ...]` with unique names and a
`pageId` on every boundary and element. Flow endpoints must share a page. Use named paths within a connected
topology, never cross-page connectors, proxy nodes or skipped hops. Legacy ledgers may omit `pages`.

Use `displayId` for page-local labels: `{"id":"F68","displayId":"F1","name":"Action results"}` shows
`F1: Action results`. Opt in per page and prefix (`A`, `X`, `P`, `DS`, `TB`, `F`); number every object of an
opted-in prefix contiguously from 1. Pages may reuse labels. Omission preserves the global label. Labels never
determine execution order, IDs, aliases, endpoints, membership, evidence, coverage or threat targets. Use
page-qualified review references and generated mappings; native checks read aliases by GUID.

## Allocate IDs

For a new model, freeze the discovered inventory, sort it, then allocate:

| Inventory | Order | First ID |
| --- | --- | --- |
| Scope inputs | Precedence, then normalized `(kind, reference)` | `SI001` |
| Evidence | Normalized reference and locator | `E001` |
| Pages | Authored view order | `PG1` |
| Boundaries | Normalized `(parent ID, name)` | `TB1` |
| Elements | `actor`, `external`, `process`, `data-store`, then normalized `(boundary IDs, name)` | `A1`, `X1`, `P1`, `DS1` |
| Flows | Normalized `(source ID, target ID, name)` | `F1` |
| Assets | Normalized name | `AS1` |
| Threat actors | Normalized `(capability, name)` | `TA1` |
| Assumptions and unknowns | Normalized text | `A001`, `U001` |

For new threat IDs, derive `AREA` from the scope slug: uppercase it, remove non-alphanumeric characters, take
the first 12 characters and use `MODEL` if empty. Preserve an established area code on update. Sort new entries
by natural target ID, STRIDE order and normalized title. Allocate the next unused ID per category as
`AREA-S-001`, `AREA-T-001`, and so on.

On update, **do not reallocate the inventory**. Keep surviving IDs across edits, reordering and status changes.
Use the next suffix above the highest value in the model and Git history for each prefix. Append, then sort by
natural ID order. Sort coverage by natural target ID and STRIDE order `S`, `T`, `R`, `I`, `D`, `E`.

## Standalone Markdown

In `analyze` mode, validate the temporary ledger and render it without companion links. Resolve
`<skill-directory>` to the installed `strider-threat-modeling` directory, not the `references` directory.
Repeat `--root` for each repository whose source the ledger cites.

```bash
python3 <skill-directory>/scripts/validate_analysis.py <temporary-analysis.json> --root <repository-root>
python3 <skill-directory>/scripts/render_analysis.py <temporary-analysis.json> --standalone-report <report.md>
```

Check that the report reflects the reviewed ledger, then remove the temporary ledger. No native tool is needed.
For a retained package use the [package workflow](./packages.md) instead.
