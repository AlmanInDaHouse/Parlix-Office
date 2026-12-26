"""The same examples that TypeScript checks, seen from Python."""

import json
from typing import Any, get_args

import pytest

from office_scan.contracts import CONTRACTS_DIR, ContractName, problems

NAMES: tuple[ContractName, ...] = get_args(ContractName)


def examples(kind: str) -> list[Any]:
    cases = []
    for name in NAMES:
        content = json.loads((CONTRACTS_DIR / "examples" / f"{name}.json").read_text("utf-8"))
        for example in content[kind]:
            if example.get("rejectedBy", "schema") == "schema":
                title = f"{name}: {example['title']}"
                cases.append(pytest.param(name, example["document"], id=title))
    return cases


@pytest.mark.parametrize(("name", "document"), examples("valid"))
def test_accepts(name: ContractName, document: Any) -> None:
    assert problems(name, document) == []


@pytest.mark.parametrize(("name", "document"), examples("invalid"))
def test_rejects(name: ContractName, document: Any) -> None:
    assert problems(name, document) != []
