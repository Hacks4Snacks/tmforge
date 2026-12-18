"""Compare blind reviews of Strider ledgers with inline vs. on-demand guidance."""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(
    0,
    str(
        Path(__file__).resolve().parents[2]
        / "plugins/tmforge/skills/strider-threat-modeling/scripts"
    ),
)
from validate_analysis import validate_document


def read_object(path: Path) -> dict:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"{path}: expected a JSON object")
    return data


def ballot(run: Path) -> dict:
    raw = (run / "analysis.json").read_bytes()
    ledger = json.loads(raw)
    errors = validate_document(ledger)
    if errors:
        raise ValueError(f"{run}: invalid ledger: {'; '.join(errors)}")
    return {
        "sha256": hashlib.sha256(raw).hexdigest(),
        "findings": dict.fromkeys(t["id"] for t in ledger["threats"]),
        "architecture": dict.fromkeys(
            item["id"]
            for group in ("boundaries", "elements", "flows")
            for item in ledger[group]
        ),
        "controls": dict.fromkeys(
            f"{t['id']}:{index}"
            for t in ledger["threats"]
            for index, _ in enumerate(t["currentControls"], 1)
        ),
    }


def score(run: Path, expected: dict) -> Counter:
    template = ballot(run)
    review = read_object(run / "review.json")
    if review.get("sha256") != template["sha256"]:
        raise ValueError(f"{run}: review is not for this ledger revision")
    for group, allowed in (
        ("findings", {*expected, "extra", "unmatched"}),
        ("architecture", {"supported", "unsupported"}),
        ("controls", {"supported", "unsupported", "not-credited"}),
    ):
        rows = review.get(group)
        if not isinstance(rows, dict) or rows.keys() != template[group].keys():
            raise ValueError(f"{run}: {group} must cover exactly the ledger entries")
        for key, value in rows.items():
            if not isinstance(value, str) or value not in allowed:
                raise ValueError(f"{run}: missing or invalid grade for {group}.{key}")

    findings = Counter(review["findings"].values())
    matched = len(findings.keys() & expected.keys())
    architecture = Counter(review["architecture"].values())
    controls = Counter(review["controls"].values())
    return Counter(
        reported=findings.total(),
        supported=matched + findings["extra"],
        matched=matched,
        expected=len(expected),
        architecture=architecture.total(),
        unsupportedArchitecture=architecture["unsupported"],
        creditedControls=controls["supported"] + controls["unsupported"],
        incorrectControlCredits=controls["unsupported"],
    )


def metrics(counts: Counter) -> dict:
    return {
        **counts,
        "precision": counts["supported"] / counts["reported"]
        if counts["reported"]
        else None,
        "recall": counts["matched"] / counts["expected"]
        if counts["expected"]
        else None,
    }


def compare(key: Path, inline: list[Path], references: list[Path]) -> dict:
    expected = read_object(key)
    if expected.keys() & {"extra", "unmatched"} or any(
        not name.strip() or not isinstance(text, str) or not text.strip()
        for name, text in expected.items()
    ):
        raise ValueError("expected a mapping of unique finding IDs to descriptions")
    if len(inline) != len(references):
        raise ValueError("supply equal numbers of inline and reference runs")
    settings = read_object(inline[0] / "run.json")
    for field in ("model", "prompt", "sources", "tools", "budget"):
        if not settings.get(field):
            raise ValueError(f"run.json must specify {field}")

    seen = set()
    results = {}
    for variant, runs in (("inline", inline), ("references", references)):
        totals = Counter()
        trials = []
        for run in runs:
            if run.resolve() in seen:
                raise ValueError(f"{run}: repeated run directory")
            seen.add(run.resolve())
            if read_object(run / "run.json") != settings:
                raise ValueError(f"{run}: run settings differ from {inline[0]}")
            counts = score(run, expected)
            totals.update(counts)
            trials.append({"run": str(run), **metrics(counts)})
        results[variant] = {"pooled": metrics(totals), "trials": trials}
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    review = commands.add_parser(
        "ballot", help="print a blank review for a run directory"
    )
    review.add_argument("run", type=Path)
    comparison = commands.add_parser("compare", help="score reviewed runs for one case")
    comparison.add_argument("key", type=Path)
    comparison.add_argument("--inline", nargs="+", type=Path, required=True)
    comparison.add_argument("--references", nargs="+", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.command == "ballot":
            result = ballot(args.run)
        else:
            result = compare(args.key, args.inline, args.references)
    except (OSError, ValueError) as error:
        parser.error(str(error))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
