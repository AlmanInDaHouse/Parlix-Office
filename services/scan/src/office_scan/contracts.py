"""The shared formats, read from the JSON Schema that packages/contracts generates.

Nothing is redefined here on purpose: if a format changes in TypeScript, this side changes with it.
"""

import json
from functools import cache
from pathlib import Path
from typing import Any, Literal

from jsonschema import Draft202012Validator, FormatChecker

ContractName = Literal["office-plan", "office-event", "handoff", "action", "scan-result"]

CONTRACTS_DIR = Path(__file__).resolve().parents[4] / "packages" / "contracts"


@cache
def validator(name: ContractName) -> Draft202012Validator:
    schema = json.loads((CONTRACTS_DIR / "schema" / f"{name}.1.schema.json").read_text("utf-8"))
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema, format_checker=FormatChecker())


def problems(name: ContractName, document: Any) -> list[str]:
    """What is wrong with a document, one line per problem. An empty list means it is valid."""
    errors = sorted(validator(name).iter_errors(document), key=lambda error: list(error.path))
    return [f"{error.json_path}: {error.message}" for error in errors]
