"""Structural JSON Schema checks for the cold-record schemas.

Subset of Draft 2020-12: $ref, const, enum, type, string length and pattern,
numeric bounds, array bounds, required keys, and additionalProperties false.
The caller supplies the document. Chain RPC reads stay outside this module.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any


def resolve_ref(root_schema: dict[str, Any], ref: str) -> dict[str, Any]:
    if not ref.startswith("#/"):
        raise ValueError(f"Unsupported external $ref: {ref}")
    node: Any = root_schema
    for part in ref[2:].split("/"):
        node = node[part]
    return node


def matches_type(value: Any, expected_type: str) -> bool:
    if expected_type == "null":
        return value is None
    if expected_type == "boolean":
        return isinstance(value, bool)
    if expected_type == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if expected_type == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if expected_type == "string":
        return isinstance(value, str)
    if expected_type == "array":
        return isinstance(value, list)
    if expected_type == "object":
        return isinstance(value, dict)
    return True


def validate_json_schema(
    instance: Any,
    schema: dict[str, Any],
    root_schema: dict[str, Any] | None = None,
    path: str = "$",
    errors: list[str] | None = None,
    max_errors: int = 25,
) -> list[str]:
    """Stdlib JSON Schema Draft 2020-12 subset validator."""
    if root_schema is None:
        root_schema = schema
    if errors is None:
        errors = []
    if len(errors) >= max_errors:
        return errors

    if "$ref" in schema:
        target = resolve_ref(root_schema, schema["$ref"])
        validate_json_schema(instance, target, root_schema, path, errors, max_errors)
        return errors

    if "const" in schema:
        if instance != schema["const"] or type(instance) is not type(schema["const"]):
            if not (
                isinstance(instance, (int, float))
                and isinstance(schema["const"], (int, float))
                and not isinstance(instance, bool)
                and not isinstance(schema["const"], bool)
                and instance == schema["const"]
            ):
                errors.append(f"{path}: expected const {schema['const']!r}, got {instance!r}")
                return errors

    if "enum" in schema:
        if instance not in schema["enum"]:
            errors.append(f"{path}: value {instance!r} not in enum {schema['enum']!r}")
            return errors

    if "type" in schema:
        types = schema["type"] if isinstance(schema["type"], list) else [schema["type"]]
        if not any(matches_type(instance, t) for t in types):
            errors.append(
                f"{path}: expected type {types}, got {type(instance).__name__} ({instance!r})"
            )
            return errors

    if isinstance(instance, str):
        if "minLength" in schema and len(instance) < schema["minLength"]:
            errors.append(f"{path}: string length {len(instance)} < minLength {schema['minLength']}")
        if "pattern" in schema and re.search(schema["pattern"], instance) is None:
            errors.append(f"{path}: string {instance!r} does not match pattern {schema['pattern']!r}")

    if isinstance(instance, (int, float)) and not isinstance(instance, bool):
        if "minimum" in schema and instance < schema["minimum"]:
            errors.append(f"{path}: value {instance} < minimum {schema['minimum']}")
        if "maximum" in schema and instance > schema["maximum"]:
            errors.append(f"{path}: value {instance} > maximum {schema['maximum']}")

    if isinstance(instance, list):
        if "minItems" in schema and len(instance) < schema["minItems"]:
            errors.append(f"{path}: array len {len(instance)} < minItems {schema['minItems']}")
        if "maxItems" in schema and len(instance) > schema["maxItems"]:
            errors.append(f"{path}: array len {len(instance)} > maxItems {schema['maxItems']}")
        if "items" in schema and isinstance(schema["items"], dict):
            item_schema = schema["items"]
            for idx, item in enumerate(instance):
                if len(errors) >= max_errors:
                    break
                validate_json_schema(
                    item, item_schema, root_schema, f"{path}[{idx}]", errors, max_errors
                )

    if isinstance(instance, dict):
        for req in schema.get("required", []):
            if req not in instance:
                errors.append(f"{path}: missing required key {req!r}")
        props = schema.get("properties", {})
        if schema.get("additionalProperties") is False:
            extra = sorted(k for k in instance if k not in props)
            if extra:
                errors.append(f"{path}: unexpected additional properties {extra}")
        for k, subschema in props.items():
            if k in instance and len(errors) < max_errors:
                validate_json_schema(
                    instance[k], subschema, root_schema, f"{path}.{k}", errors, max_errors
                )

    return errors


def schema_path(name: str) -> Path:
    candidate = Path(name).expanduser()
    if candidate.is_file():
        return candidate
    bundled = Path(__file__).resolve().parent / "schemas" / name
    if bundled.is_file():
        return bundled
    raise FileNotFoundError(f"schema not found: {name}")


def main(argv: list[str] | None = None) -> int:
    """Validate one JSON document against a bundled cold-record schema.

    Research scripts call this function. It does not read a chain.
    """
    parser = argparse.ArgumentParser(
        description="Validate a JSON document against a cold-record schema."
    )
    parser.add_argument("--schema", required=True, help="Schema filename or path")
    parser.add_argument("--input", required=True, help="JSON document to check")
    args = parser.parse_args(argv)
    try:
        schema = json.loads(schema_path(args.schema).read_text(encoding="utf-8"))
        instance = json.loads(Path(args.input).expanduser().read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, FileNotFoundError) as exc:
        print(str(exc), file=sys.stderr)
        return 2
    errors = validate_json_schema(instance, schema)
    print(json.dumps({"ok": not errors, "errors": errors}, indent=2))
    return 0 if not errors else 1

