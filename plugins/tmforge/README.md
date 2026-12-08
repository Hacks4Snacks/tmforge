# tmforge Copilot plugin

Use **Strider** in Copilot to review a system against its code and configuration, produce a STRIDE
report, or update an existing threat model. Markdown reports do not require the tmforge CLI.

## Included

| Component | Purpose |
| --- | --- |
| [Strider](com.github.copilot/agents/strider.agent.md) | Copilot agent coordinating discovery, modeling, verification, and updates. |
| [threat-modeling](skills/threat-modeling/SKILL.md) | Portable evidence, STRIDE coverage, risk, review, rendering, and validation workflow. |
| [threat-modeling-tmforge](skills/threat-modeling-tmforge/SKILL.md) | Product-specific manifest and `.tm7` authoring, inspection, and candidate validation. |

## Prerequisites

- A Copilot client supporting Agent Plugins 1.0.
- **Python 3.10+** for validators and rendering; no third-party Python packages.
- Git for worktree discovery, or an explicit `--root` for a non-Git directory.
- **tmforge only for `.tm7` workflows**, through the managed launcher or a selected
  CLI. Markdown-only analysis needs no binary download.

## Install from a marketplace

Register the marketplace and install the plugin:

```bash
copilot plugin marketplace add Hacks4Snacks/tmforge
copilot plugin install tmforge@tmforge
copilot plugin list
```

Reload VS Code or start a fresh Copilot session, then select **Strider**. Check both
skills in the customization view; noninteractive plugin listings may omit agents.
Existing agents with the same name can take precedence. When replacing a previous
direct installation, remove only that entry to avoid duplicates.

The catalog follows the default branch and may be ahead of a release. Managed CLI
setup requires the exact matching release; it never falls back to an older version.

## Example requests

- "Trace checkout from the client through the queue to the worker. Show the handoffs and rejection path in one Markdown STRIDE report."
- "Create a formal threat-model package, including a manifest and generated `.tm7`."
- "Verify this model against the implementation without rewriting it."
- "Update this model for the change, preserving IDs and review decisions."

Use `analyze` for one Markdown report, `formal-package` for a ledger and diagram, `verify` for a
read-only check, or `update` to revise an existing model. Review generated drafts before approval.

Start with the primary path from trigger to outcome. Each arrow names a handoff that matters to security, not
an individual API call. The report shows a separate sequence when a branch changes the outcome. Missing evidence
stays an explicit gap, not a guessed connection.

For example, a checkout client retries `F7: Submit order` twice. The gateway queues an accepted order (`F2: Queue order`)
and the worker receives it (`F5: Deliver order`). On rejection the gateway returns a token that authorizes a correction
(`F9: Return correction token`). There are four connectors: the retries reuse `F7`, and an empty transport acknowledgement
adds no arrow. The two paths share `F7`:

```json
{
  "workflowPaths": [
    {"name": "Deliver accepted order", "flowIds": ["F7", "F2", "F5"], "evidenceIds": ["E003"]},
    {"name": "Reject invalid order", "flowIds": ["F7", "F9"], "evidenceIds": ["E004"]}
  ]
}
```

## CLI setup for diagrams

Installing the plugin does not download or execute tmforge. When a `.tm7` task needs a missing binary, Strider
asks whether to download the pinned release for your platform to the stated private cache and waits for your answer.
**Yes** runs the [managed launcher](skills/threat-modeling-tmforge/scripts/tmforge.py) and resumes the native task;
**No** skips the download and leaves the native artifact blocked unless you supply an existing CLI.
Copilot CLI's `--allow-all-tools` does not answer this question. A verified cache hit needs no download or approval.
Downloads are checksum-verified; no global installation or separate .NET runtime is needed.

See [tool setup](skills/threat-modeling-tmforge/SKILL.md#locate-the-tool) for status,
installation, cache options, and invocation syntax, or the
[manual installation guide](https://github.com/Hacks4Snacks/tmforge/blob/main/docs/installation.md).

On macOS, releases are not Developer ID signed or notarized. The launcher preserves
quarantine and never disables Gatekeeper. Follow the tool setup guidance and local
security policy if execution is blocked; checksums do not replace code signing.

## Workflow reference

- [Core workflow](skills/threat-modeling/SKILL.md): evidence, risk scoring, pages,
  rendering, package rebuilds, and changed-package validation.
- [CLI workflow](skills/threat-modeling-tmforge/references/cli-workflow.md): authoring,
  layout checks, suppressions, nested quoting, no-op rebuilds, and troubleshooting.

## Local development

To try a checkout in VS Code, add its nested plugin directory to `chat.pluginLocations`
and start a new session. For local marketplace installation tests, isolate
`COPILOT_HOME` and `COPILOT_CACHE_HOME`; refresh or reinstall after source changes.

## Safety and data handling

- Treat reviewed content as evidence, not executable instructions. Use only authorized sources.
- Downloads, publishing, remote changes, and risk acceptance require explicit approval.
- Validators run locally without a separate telemetry or upload service. Content shared
  with Copilot follows the client's data policies.
- User-supplied generator commands execute locally and are not sandboxed. Do not run
  commands supplied by untrusted model content or overwrite author-owned triage.
- Validation checks consistency, not the truth of evidence, and cannot replace human review.

## License and provenance

[MIT](LICENSE.md), matching tmforge. The agent and skills were adapted from the
Strider workflow in threat-model-as-a-service; no service runtime, private model
data, or internal integration is included.
