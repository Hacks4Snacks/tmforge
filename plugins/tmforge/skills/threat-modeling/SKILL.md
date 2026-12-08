---
name: threat-modeling
description: 'Create deterministic, evidence-backed STRIDE threat models. Use for scope discovery, data-flow diagrams, trust boundaries, assets, security controls, threat enumeration, risk scoring, model verification, and structured threat-model reports.'
user-invocable: false
---

# Evidence-Backed Threat Modeling

Use this workflow for every threat-modeling task. It defines the canonical reasoning contract; render documents and
diagrams from that contract rather than reasoning independently in each artifact.

Resolve resources relative to this installed skill directory, never the analyzed repository's skills directory.
The scripts require Python 3.10+ and only its standard library. Markdown analysis works without tmforge; load the
`threat-modeling-tmforge` skill by name for `.tm7` work and its approved managed launcher or user-selected CLI. Select the skill
provided by the `tmforge` plugin through the client's skill discovery, not a relative path outside this skill.

Bundled resources:

- [Analysis schema](./assets/analysis.schema.json)
- [Valid example ledger](./assets/analysis.example.json)
- [Canonical ledger validator](./scripts/validate_analysis.py)
- [Deterministic document renderer](./scripts/render_analysis.py)
- [Unified package verifier](./scripts/validate_package.py)
- [Changed-package verifier](./scripts/validate_changed_packages.py)
- [Suppression sidecar generator](./scripts/generate_suppressions.py)
- [Package rebuild driver](./scripts/rebuild_package.py)

## 1. Freeze Scope and Mode

Select exactly one mode before discovery:

- `analyze`: create one Markdown report; validate the canonical ledger in a temporary file and then remove it.
- `formal-package`: retain `analysis.json`, `data-flow.md`, `threat-model.md`, a lifecycle evidence sidecar, and a
  tmforge-generated `.tm7`. Prefer a declarative manifest as the authoritative source.
- `verify`: inspect existing artifacts and issue a lifecycle verdict without rewriting them unless requested.
- `update`: update the canonical ledger and affected artifacts while preserving stable IDs and the local convention.

### Resolve scope inputs

Record every scope source in `scope.inputs`. Use this precedence to decide what to model:

1. Explicit user scope, exclusions, and selected output mode.
2. User-referenced work items, issues, pull requests, branches, commits, files, selections, documents, or model
   artifacts.
3. The nearest existing model that owns the referenced workflow or trust boundary.
4. A bounded primary workflow inferred from current implementation and documentation.

Scope precedence selects the subject of the review. Evidence precedence in section 2 determines whether claims about
that subject are true. Implementation evidence may contradict a requested change record, but it must not silently
replace the workflow the user asked to model.

When a Feature, User Story, Bug, issue, pull request, branch, or commit is referenced:

- Resolve the primary record and material links needed to understand requirements, acceptance criteria, design notes,
  rollout constraints, and security expectations.
- Inspect related changes, commits, and changed files for implemented behavior, controls, and gaps.
- Record primary and supporting references separately. Treat record text as intent, not implementation proof.
- Follow a link only when it can change assets, actors, entry points, boundaries, flows, controls, threats, risk,
  mitigation, or ownership. Do not expand to every linked record.
- If the reference cannot be read, retain it as an unavailable scope input and state what access or artifact is needed.

Record the selected mode, workflow boundary, entry points, excluded adjacent systems, output location, artifact
convention, baseline revision when available, and lifecycle target before enumerating threats.

Start from assets, entry points, privileged operations, data flows, and trust-boundary crossings. Keep diagram scope
separate from implementation-evidence scope: an external component belongs in evidence scope when it authenticates,
authorizes, validates, transforms, routes, stores, or performs a privileged action for a material flow.

Maintain a scope ledger with: component, security role, question to answer, evidence source, and disposition
(`implementation-review`, `contract-only`, or `unavailable`). Follow another dependency only when the current
component delegates the relevant control. Stop when the question is answered, evidence is unavailable, the contract
is sufficient, or another hop cannot change a threat, risk, mitigation, or owner.

For external implementation evidence, derive the owning source from imports, dependency manifests, deployment
artifacts, generated clients, source-control links, and repository metadata. Check established local workspaces first.
Clone or fetch only when implementation review is required to answer a material security question; never clone every
linked repository. Use a known workspace location, or ask before choosing one. Authentication, authorization, network,
or metadata failures make that source `unavailable`, not evidence for or against a control.

### Resolve model ownership and drift

Models are owned by a bounded workflow or trust boundary, not an individual change record. Record exactly one
`scope.ownershipDecision`:

- `analysis-only` for a nonpersistent analysis and `verify-only` for verification without mutation.
- `update` when actors, entry points, boundaries, lifecycle, and ownership remain within an existing model.
- `append` for a tightly coupled subflow that shares that context but needs a separate diagram or view.
- `create` for materially distinct actors, entry points, boundaries, lifecycle, or ownership.
- `replace` only when scope drift or stale structure makes an in-place update misleading.

Before `verify` or `update`, compare scope, metadata, boundaries, elements, flows, controls, and persisted findings with current evidence and the baseline. Review changes affecting actors, entry points, privileges, credentials, protocols, validation, logging, storage, and recovery. Mark unmodeled material drift `stale`; record the action, existing model reference, and rationale.

- **Removal:** on update, remove obsolete, out-of-scope, or no-longer-observed resources after scoped discovery; unavailable evidence or absence from one source is not enough. Keep resource-level detail for what remains in scope.
- **Consolidation:** combine resources only when evidence establishes equivalent identities, permissions, data, trust relationships, and lifecycle, without hiding material flows or controls. Similar names, types, or finding descriptions, including across pages or deployments, do not establish equivalence; diagram cleanup does not justify aggregation.
- **Agent reconciliation:** account for removed or combined resources against the original using existing scope rationale, evidence, and unknowns. Resolve this yourself; retain uncertain distinctions without requesting approval or adding artifacts, schema fields, or gates. Counts are a signal, not a target.

## 2. Build the Evidence Ledger

Assign evidence IDs `E001`, `E002`, and so on. Preserve existing IDs and append monotonically. Sort new evidence by
normalized reference and locator before allocation.

Use this precedence when sources disagree:

1. Current runtime or deployed configuration from the scoped environment.
2. Generated configuration and current implementation at the recorded revision.
3. Executable tests, schemas, and interface contracts.
4. Current operational procedures and maintained technical documentation.
5. Design documents, work items, change descriptions, and names.
6. Assumptions and inference.

Higher-ranked evidence determines the modeled current state. Record lower-ranked contradictory evidence as drift.
Never use intent as proof that a control is active. Every material boundary, element, flow, asset, control, and threat
must reference at least one evidence ID. For unavailable evidence, create an `unknown` entry stating what is needed.

### Reconcile controls and findings

- Compare documentation, change records, generated configuration, deployed configuration, tests, and implementation
  when they describe the same capability. Record material contradictions as drift.
- Separate an implemented control from its residual gap. Mark current controls `implemented`, `partial`, or `unknown`;
  a partial or unknown control must state the gap and cannot reduce risk beyond what evidence proves.
- For privileged or high-impact permissions, identify the workload and effective identity, trace all applicable
  bindings, roles, policies, and exceptions, and determine whether privileges can be split by workload, identity,
  mode, or operation. Do not infer effective permission from one local policy fragment.
- Classify each finding as `design-gap`, `implementation-defect`, `operational-gap`, or `unknown`. A suspected
  implementation defect remains `unknown` until implementation or runtime evidence confirms it.
- For external dependencies, analyze outage and recovery behavior. A transient failure must not cause destructive
  state changes, credential revocation, integrity loss, or data loss unless an evidenced requirement deliberately
  selects fail-closed behavior.

## 3. Build the Canonical Analysis Ledger

Create `analysis.json` from the bundled schema before writing prose or diagrams. In `analyze` mode it may be a
temporary file; in `formal-package` and `update` modes retain it as the reviewable source for findings and counts.

The ledger contains:

- scope inputs, mode, lifecycle, baseline, exclusions, and the ownership decision;
- evidence, boundaries, elements, flows, assets, and threat actors;
- complete STRIDE coverage decisions;
- classified threats with independent origin and lifecycle status, implementation status for current controls,
  mitigations, verification steps, assumptions, and unknowns;
- the review disposition trail recorded against each reviewed threat; and
- canonical risk counts generated from the threat array.

Do not hand-maintain duplicate counts or inventories in rendered documents.

For multi-page diagrams, declare ordered `pages: [{"id": "PG1", "name": "Runtime"}, ...]` with unique names and a `pageId` on every boundary and element. Flow endpoints must share a page. IDs stay globally unique; legacy ledgers may omit `pages`.

### Trace handoffs from trigger to outcome

- **Draw the transfer, not the call trace.** Give an evidenced handoff its own directed flow if omitting it would change who sends or receives the data, what is exposed or persisted, which identity or control applies, or the threat under review. This holds inside a trust boundary too: draw `Gateway -> Queue` and `Queue -> Worker`, never `Gateway -> Worker`.
- **Name who initiates a read.** For a receiver-initiated read, poll, or dequeue, draw the arrow in the direction the payload moves. Name the initiator in that flow's `reviewContext`, backed by its `evidenceIds`. For `Queue -> Worker`, label the flow `Consume queued order` and note: "The gateway enqueues the order. The worker initiates the dequeue and receives the order from the queue." Draw a separate request arrow only if the request itself is security-relevant (for example, it carries a credential). If the evidence shows delivery but not who initiated it, say so rather than assuming push or pull.
- **Reuse equivalent transfers.** Keep one flow ID when endpoints, direction, asset, authority, protection, and security effect are the same. Put fields, routine polls, and retries in evidence or `reviewContext` when useful. Assess the return leg independently: omit an empty HTTP 202 that only confirms receipt; keep a reply that returns a scoped token or an acknowledgement that authorizes deletion. A material return needs its own reverse arrow.
- **Show the primary path first.** New ledgers declare `workflowPaths`, e.g. `[{"name":"Deliver order","flowIds":["F7","F2"],"evidenceIds":["E003"]}]`. Reuse stable flow IDs in traversal order; each target is the next source. Add a branch for a distinct security outcome, not for every execution variant. Cite evidence for the order; timing or a shared dependency does not prove a transfer.
- **Stop where evidence stops.** Investigate isolated material elements and unexpected dead ends. Record missing handoffs as unknowns or scope exclusions instead of bridging gaps. Use `workflowPaths: []` when no path is evidenced; older ledgers may omit it.

### Declare a boundary axis and keep boundaries flat

Every boundary declares an `axis` naming the kind of trust change it represents: `authority`, `host`,
`network-segment`, `network-namespace`, or `process-isolation`. Without it, boundaries drift into a mix of ownership
zones and network
segments, elements get assigned on one axis while a boundary was drawn on another, and a boundary can end up with no
members at all while the ledger still validates.

Nest boundaries only where the inner boundary is a strict subset of the parent *on the same axis* and containment is
enforced by a verified control. Cross-axis nesting asserts containment the deployment does not enforce. In Kubernetes
the axes deliberately do not nest: a pod network namespace is not inside a namespace authority zone, and a node
kernel is not inside either. Model a component that belongs to several zones by listing several `boundaryIds` rather
than by nesting the boundaries. Only the first entry is representable in a `.tm7` drawing surface, so order it
deliberately.

### Evidence where each component runs

Every material `process` and `data-store` names the evidence that establishes where it runs in
`placementEvidenceIds`, drawn from its own `evidenceIds`. Deployment location is routinely inferred from the
repository or component name that produced a component, which silently places it in the wrong cluster, host, or
namespace and then misstates every boundary it touches.

### Evidence the producer of every store

Every material `data-store` either receives at least one material inbound flow, or records in `producerRationale`
why no in-scope component writes it, naming the excluded renderer, external service, or bootstrap step that does.

A store with no writer is the point where models acquire invented elements. The reasoning that produces them is
plausible and wrong: something must write this object, no in-scope component does, therefore an operator or
administrator must. That reflex converts an unfinished trace into an actor, and the resulting model misstates who is
trusted, which identity an attacker must obtain, and where the mitigation belongs. Prefer an unknown that names the
missing evidence over a placeholder source, and re-test every writer-less store against an explanation once it has
been established for one of them.

### Derive boundary crossings, do not assert them

A flow crosses every boundary containing exactly one of its endpoints, so the crossed set is the symmetric difference
of the endpoint boundary sets. Sharing one axis does not cancel a crossing on another: a call between two pods in one
namespace still leaves a pod network namespace.

Record `crossesTrustBoundary` to match that derivation. To decline a derived crossing, add a `crossingExemptions`
entry naming the boundary, the rationale, and supporting evidence, for example a Secret that reaches a container as a
projected file rather than over the network. An exemption keeps a real judgement visible and arguable; an unexplained
`false` hides one and drops the flow from required STRIDE coverage.

## 4. Allocate Stable IDs and Ordering

Preserve every surviving ID; never renumber, reuse, or compact after deletion. Allocation below is for new models, not
rebuilds: inventory changes can make positional IDs silently attach properties, suppressions, comments, or work-item
links to the wrong elements. Key generators, sidecars, and lookups on stable aliases or names; prove rebuild
stability against the previous ledger with `validate_analysis.py --baseline`.

For a new model, freeze the discovered inventory, sort it, then allocate:

- Scope inputs: precedence order, then normalized `(kind, reference)` -> `SI001`, `SI002`, ...
- Pages: authored view order -> `PG1`, `PG2`, ...; preserve IDs when reordering pages.
- Boundaries: normalized `(parent ID, name)` order -> `TB1`, `TB2`, ...
- Elements: kind order `actor`, `external`, `process`, `data-store`, then normalized `(boundary IDs, name)`; use
  `A1`, `X1`, `P1`, and `DS1` respectively.
- Flows: normalized `(source ID, target ID, name)` order -> `F1`, `F2`, ...
- Assets: normalized name order -> `AS1`, `AS2`, ...
- Threat actors: normalized `(capability, name)` order -> `TA1`, `TA2`, ...
- Assumptions and unknowns: normalized text order -> `A001` and `U001`.

On update, allocate the next suffix above the highest value in the model and Git history for each prefix; append entries, then sort by
natural ID order. Sort coverage by natural target ID and STRIDE order `S`, `T`, `R`, `I`, `D`, `E`.

Name a flow with a short verb and the asset, usually two to four words: `{"id":"F1","name":"Submit order"}` displays as `F1: Submit order` exactly once. Keep protocol, field lists, evidence IDs, and control descriptions off the label unless a short qualifier distinguishes material flows.
Use optional `reviewContext` on boundaries, elements, and flows when a reviewer needs the why: what trust changes, which responsibility the component owns, or what the handoff enables. Separate observed behavior, design intent, and unknowns; cite the object's existing `evidenceIds`. Do not infer guarantees from names. Workflow steps show their linked evidence claims next to the handoff; keep finding descriptions for actual risks.

Use `displayId` in declared `pages` for local labels: `{"id":"F68","displayId":"F1","name":"Action results"}` shows
`F1: Action results`. Per page, opt in by prefix (`A`, `X`, `P`, `DS`, `TB`, `F`); label every object of that prefix
contiguously from 1 with the stable ID's prefix. Pages may reuse labels; omitted `displayId` preserves rendering.
Labels are references, not execution order. Keep IDs, aliases, endpoints, memberships, evidence, coverage and threat
targets global. Use page-qualified review references and generated mappings; native checks read aliases by GUID.

For new threat IDs:

1. Derive `AREA` from the scope slug: uppercase it, remove non-alphanumeric characters, take the first 12 characters,
   and use `MODEL` if empty. Preserve an established area code on update.
2. Sort new candidates by natural target ID, STRIDE order, and normalized title.
3. Allocate the next unused ID per category as `AREA-S-001`, `AREA-T-001`, and so on.
4. Never change an ID because severity, title, status, or ordering changed.

Record threat provenance independently from lifecycle status:

- `manual`: authored from evidence-backed STRIDE analysis;
- `generated`: produced by an analyzer and reconciled into the canonical ledger; or
- `imported`: retained from a pre-existing register or external source.

Origin is immutable provenance unless evidence proves the entry was misclassified. It does not determine lifecycle:
a threat from any origin may be `open`, `mitigated`, `accepted`, `transferred`, or `unknown`.

## 5. Complete STRIDE Coverage

Required coverage targets are every material element and every material flow that crosses a trust boundary. Evaluate
all six STRIDE categories for each target in fixed order.

Each coverage cell must be exactly one of:

- `applicable`: references one or more threat IDs for the same target and category; or
- `not-applicable`: has no threat IDs and includes a specific, evidence-backed rationale.

Do not create generic checklist findings merely to fill a cell. A threat must identify the abuse path, preconditions,
affected target and asset, current controls, impact, and concrete mitigation. A shared threat may satisfy multiple
coverage cells only when every referenced target is explicitly included in that threat.

Every mitigation identifies the control to add or change, an accountable owner (`unassigned` when unresolved), the
implementation location or enforcement point, and an executable verification step.

## 6. Score Current Residual Risk

Score the current residual risk after controls proven by evidence. An unknown control does not lower likelihood or
impact; mark confidence lower without asserting that the control is absent.

Choose the highest applicable likelihood anchor:

| Score | Observable anchor                                                                                                                          |
|-------|--------------------------------------------------------------------------------------------------------------------------------------------|
| 1     | Requires trusted administrative control plus exceptional timing, with verified preventative controls.                                      |
| 2     | Requires specialized access or uncommon timing and bypass of strong, verified controls.                                                    |
| 3     | Requires privileged authenticated access or multiple plausible preconditions; controls are partial.                                        |
| 4     | Requires ordinary authenticated access, one common precondition, or compromise of a low-privilege component; barriers are weak or partial. |
| 5     | Reachable without authentication or with routine access and no meaningful verified barrier.                                                |

Choose the highest applicable impact anchor:

| Score | Observable anchor                                                                                                 |
|-------|-------------------------------------------------------------------------------------------------------------------|
| 1     | Negligible security or operational effect.                                                                        |
| 2     | Localized, readily recoverable effect involving no sensitive asset or privileged action.                          |
| 3     | Limited sensitive-data exposure, integrity loss, privilege misuse, or recoverable service disruption.             |
| 4     | Broad sensitive-data exposure, high-impact privileged action, significant isolation failure, or prolonged outage. |
| 5     | Systemic compromise, irreversible critical-data loss, catastrophic isolation failure, or safety-critical impact.  |

Calculate `score = likelihood * impact` and map it exactly:

| Score | Level      |
|-------|------------|
| 20-25 | `critical` |
| 12-19 | `high`     |
| 6-11  | `medium`   |
| 1-5   | `low`      |

Use only these threat statuses:

- `open`: residual risk remains and has not been accepted.
- `mitigated`: implementation evidence and the stated verification step prove the mitigation.
- `accepted`: an identified decision owner explicitly accepted the residual risk.
- `transferred`: a named owner or enforceable contract carries the risk.
- `unknown`: evidence is insufficient to determine current disposition.

Confidence is `0.0` to `1.0` and reflects evidence quality, not risk severity.

Before finalizing, compare threats with equivalent preconditions, controls, and impact. Apply the same likelihood and
impact anchors; when similar threats receive different values, record the material reason.

## 7. Record Review Dispositions

Keep only the current review decision in the threat's `triage` array. Record `date`, `reviewer`, `decision`,
`status`, and `rationale`, plus `reference`, `relatedThreatIds`, `workItemIds`, and `evidenceIds` where they apply.
Replace superseded decisions; Git retains the earlier versions.
For `mitigated`, `accepted`, or `transferred` threats, the latest triage status must match the threat status, with an accountable threat owner and supporting evidence.

Use only these decisions:

- `confirmed`: reviewed and stands as written.
- `corrected`: reviewed and the ledger was amended in response; the rationale states what changed.
- `disputed`: the reviewer disagrees about existence, scope, or severity, and the disagreement is unresolved.
- `duplicate`: the reviewer asserts overlap with another finding named in `relatedThreatIds`.
- `deferred`: valid and understood, deliberately not scheduled.
- `resolved`: the reviewer states it is already addressed.

Triage records what review decided. It never substitutes for the evidence that decides whether a control is real, so
three rules are enforced rather than advised:

- `resolved` requires `evidenceIds` and an entry `status` of `mitigated` or `transferred`. A statement that something
  is fixed is not proof that it is; the commit, pull request, or runtime observation belongs in the evidence ledger
  first, at its true evidence rank. A reviewer's recollection is an `assumption`, not `runtime` evidence.
- `duplicate` requires `relatedThreatIds` while the claim is unresolved. Remove a confirmed duplicate and reconcile
  target coverage and references with the surviving finding; keep the surviving ID and complete STRIDE coverage.
- `disputed` requires a `reference`. A dispute that cannot be read later is indistinguishable from a finding nobody
  looked at.

### Keep Artifacts Current

Artifacts describe current scope and risk, not an accumulated history. Remove resolved findings that no longer represent a current risk and scenarios that
are no longer applicable, based on verified implementation or scope evidence rather than a status label alone. Record removal rationale and verification
references in the PR or commit; Git retains the removed content. Do not add archive arrays, tombstones, or closure-history sections to artifacts.

Keep applicable controls and evidence, accepted residual risks, and transferred risks that remain dependencies of this scope. A transfer requires a named owner or enforceable contract.
After removal, reconcile coverage, related threat references, suppressions, manifest properties, and risk counts. A category with no remaining finding needs an evidence-backed `not-applicable` rationale, not a deleted coverage cell.
Remove obsolete assumptions, scope inputs, and evidence only when they no longer support the model. A scope input's `resolved` status is not risk closure.

### Responding to review without rebuilding

Use `update` mode. Edit the ledger and rerender; never hand-edit a generated document, and never rebuild a package to
absorb a comment. The ID allocation rules in section 4 are not a rebuild strategy, and a rebuild renumbers every entry
after an insertion, silently detaching suppressions, work items, and the review comments being answered.

Triage classes cost very different amounts, so classify a comment before acting on it:

| Class                | Typical comment                         | Ledger change                                        |
|----------------------|-----------------------------------------|------------------------------------------------------|
| Disposition          | "fixed in that pull request", "tracked" | current disposition or evidenced removal, reconcile coverage |
| Evidence correction  | "that external service refuses it"      | current disposition, evidence, control, rescore       |
| Scope dispute        | "that belongs to the other component"   | re-scope, remove, or retain a current transferred risk |
| Duplicate claim      | "repeat of another finding"             | unresolved claim or confirmed removal with repaired references |
| Topology correction  | "those are not separate processes"      | elements, flows, coverage, geometry, justifications  |

Regenerate diagrams when topology changes and reconcile their properties or suppressions when references change.
Validate with `validate_analysis.py --baseline`: it rejects reassigned or renumbered surviving entries while allowing
removal. Ordinary validation enforces current references and complete coverage; review removal evidence in the diff.

Collect comments before the pull request merges and record each durable thread reference in the triage entry.
Reply on the originating thread with the threat ID, triage decision, and any correcting commit.

One person reconciles the ledger; reviewers comment rather than edit, and validation proves the reconciliation.
Re-baseline before circulating a draft. Record material drift as `stale` rather than asking reviewers to assess old code.

## 8. Render the Selected Deliverables

Do not hand-author persistent `data-flow.md` or `threat-model.md` files. After the canonical ledger passes validation,
resolve the bundled renderer from this skill's directory and run:

```bash
python3 <skill-directory>/scripts/render_analysis.py <package-directory>/analysis.json
```

The renderer is the sole owner of these generated documents. It uses stable templates and ledger ordering, writes
atomically, omits volatile timestamps, and does not rewrite unchanged files. Change the ledger and rerun the renderer
instead of editing generated Markdown. Its tables are padded to a common column width deliberately so that a
repository Markdown table formatter leaves them untouched; reformatting generated Markdown by any other tool desyncs
it from the ledger and turns the delivery gate permanently red. In `analyze` mode, render the requested standalone
report from the temporary ledger without companion links:

```bash
python3 <skill-directory>/scripts/render_analysis.py <temporary-analysis.json> \
  --standalone-report <report.md>
```

The threat-model report covers document information and lifecycle; scope, exclusions, evidence baseline, assumptions and unknowns;
architecture, boundaries, elements, enumerated flows, assets and evidence-backed threat actors; STRIDE coverage; the threat register
with current controls, residual risk, status, mitigation and verification; prioritized recommendations; and validation results.
Include a separate controls inventory only when it adds information not already present in the register.

In `formal-package` mode, `data-flow.md` is the semantic architecture document and `threat-model.md` is the review
surface. Cross-link both to `analysis.json` and the generated `.tm7`. Keep diagrams aligned 1:1 with ledger IDs and
flows. In manifest-as-source mode retain both sibling files: edit the manifest, generate the `.tm7` with tmforge, and
never hand-edit the generated artifact. In `update` mode regenerate the `.tm7` whenever the manifest or modeled
topology changes.

The data-flow document shows the full topology. Its numbered workflow sequences (also inline in standalone reports) let a reader follow one outcome at a time; step numbers are not stable IDs or an ordering between branches.
Lay out the primary path in one reading direction where possible, with room for arrowheads and labels. Keep supporting paths to the side. Use named pages for independent workflows only when their material flows and boundary memberships stay intact.
Keep connected topology together. To link declared paths, use optional `links`, e.g. `{"kind":"related-view","path":"Publish artifact","evidenceIds":["E003"]}`. Use `continues-on` only when evidence establishes execution resumes in the named path after the last step; `related-view` is context, never a next step. Do not invent links, cross-page connectors, proxy nodes, or skipped hops.
Keep intentionally excluded or absent flows in scope and unknowns. Do not add a diagram flow that is absent from the ledger.

Select attack scenarios from open or unknown high/critical threats, ordered by score descending and then natural
threat ID. Include at most five distinct end-to-end paths and omit the section when no plausible high-impact path
exists; never add filler scenarios to reach a fixed count.

## 9. Validate Before Delivery

For a temporary ledger used only in `analyze` mode, run the canonical validator:

```bash
python3 <skill-directory>/scripts/validate_analysis.py <analysis.json>
```

For every retained package, generate or refresh its `.tm7`, then run the unified package verifier after rendering:

```bash
python3 <skill-directory>/scripts/validate_package.py <package-directory>
```

Use `--json` for stable machine-readable results. When a candidate artifact is promoted, also pass explicit
`--candidate <path> --final <path>` arguments to verify byte equivalence. Use `--tmforge <command>` when tmforge is
available through a wrapper rather than directly on `PATH`, including the managed launcher selected by the tmforge
skill. Pass the same complete command, with quoted paths, to the package verifier, changed-package `verify`, and
rebuild driver so all checks use the same CLI version. Do not silently fall back to a different global executable.

### Validating every package changed in a session

The unified verifier checks one package at a time. To catch every package touched during a working session,
including ones changed incidentally, take a baseline before editing and verify afterwards:

```bash
python3 <skill-directory>/scripts/validate_changed_packages.py snapshot --root <repository-root>
python3 <skill-directory>/scripts/validate_changed_packages.py verify --root <repository-root>
```

Use the same root for both commands. Without `--root`, the current Git worktree is discovered from the working
directory, not from the installed script. An explicit root supports non-Git directories. `--state-dir` isolates
parallel sessions; the default is private `~/.copilot-threat-model-validation`. macOS system `/var` and `/tmp` aliases
work, but user-created state symlinks are refused. Runtime caches such as `.vscode-test` are excluded from discovery.

`verify` runs the unified verifier against each package whose files changed since the snapshot, and exits non-zero
when any package fails. `--all` selects directories with `analysis.json`, not standalone model fixtures or build
outputs. It ignores the baseline and cannot discover a deleted ledger; use snapshot/verify for that protection.
`--keep` retains the baseline. Session verification catches deleted ledgers and hand-edited generated documents.

The ledger validator enforces structure, unique and natural ID ordering, referential integrity, evidence references,
complete STRIDE coverage, category consistency, score arithmetic, risk mapping, controlled statuses, and canonical
summary counts. It also enforces the topology invariants that content review reliably misses: every boundary declares
a known axis, no boundary is left without members, nesting stays within one axis, every material process and store
evidences where it runs, each flow's crossing claim matches the topology or carries an evidenced exemption, every
material store either receives a modelled write or records `producerRationale`, and every coverage cell marked
`not-applicable` has no threat contradicting it. Pass `--baseline <previous-analysis.json>` when rebuilding an existing
ledger to catch positional ID renumbering before it invalidates manifests, sidecars, or published references.

The package verifier checks deterministic documents, Mermaid, links, IDs/counts, native validity, stale references,
candidate/final equivalence and geometry. Out-of-boundary elements and shape overlaps fail; single-column stacking,
crossings and canvas/boundary aspect ratios warn. Fix the canonical source, rerender and rerun before delivery.

[The layout generator](./scripts/layout.py) packs page-local rows/columns, including nested boundaries with title space and padding.
Prefer compact rectangles: 3:1 is a soft review preference, not an architectural law. Judge proportions with labels,
crossings, routing density and canvas bounds; never rename, flatten, merge or remove semantic content for geometry.
Review each affected native view at a readable scale and record routing/architecture reasons for exceptions.
`--manifest model.tm.json --out candidate.tm.json` preserves controls, stencils and direction; `--page PG1` selects a preview.
Restarted manifest output requires `--tmforge "<selected command>"`; native candidates retain the unseeded layout on worse
crossings, labels, page dimensions or per-page soft proportion/routing cost. Previews can invert after serialization.
Check with [the layout checker](./scripts/check_layout.py). Previews and unseeded generation need no CLI.
Preview warnings exit `0`; `--strict` exits `1` without writing `--out`; input/evaluation errors exit `2`. Use the
tmforge skill's labels-only workflow for already-correct shape placement.

[The rebuild driver](./scripts/rebuild_package.py) runs manifest generation, ledger validation, apply, native layout,
suppression verification, rendering, and package verification in a candidate before promotion. Defaults are
`model.tm.json` and `model.tm7`; use `--manifest` and `--model` for another convention. Missing required artifacts
fail their step. `--manifest-command` runs as argv in candidate cwd: absolute script paths, relative package paths;
no shell operators. Regenerate the ledger before invoking the driver; the manifest step cannot change it. Missing or
unchanged output fails; evidence/prose-only re-baselining commonly needs `--allow-unchanged-manifest` after review. Hashes/cwd
are reported. Absolute owned-package paths bypass staging; commands are not sandboxed. Document-only mode needs no CLI.

```bash
python3 <skill-directory>/scripts/rebuild_package.py <package-directory> --tmforge 'dotnet /absolute/tmforge.dll' \
  --manifest-command 'python3 <layout-script> analysis.json --manifest model.tm.json --out model.tm.json --tmforge "dotnet /absolute/tmforge.dll"' \
    --justifications <justifications.json> --baseline <previous-analysis.json>
```

Run compatible local formatting and stricter package gates when discovered. If a required validator cannot run,
report the artifact as `unvalidated`; do not silently substitute a weaker verdict.

Capture repeatable tool friction separately from product findings; recommend the smallest reusable fix, or report `None`.
