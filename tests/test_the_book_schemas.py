"""The cold-record schemas parse, and the subset checker accepts a minimal document."""

from __future__ import annotations

from contextlib import redirect_stdout
import io
import json
import os
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from monte.research.the_book import validate_json_schema
from monte.research.the_book.schema_check import main

SCHEMA_DIR = Path(__file__).resolve().parents[1] / "src" / "monte" / "research" / "the_book" / "schemas"
DRAFT = "https://json-schema.org/draft/2020-12/schema"


def _minimal(schema: dict, root: dict):
    if "$ref" in schema:
        node = root
        for part in schema["$ref"][2:].split("/"):
            node = node[part]
        return _minimal(node, root)
    if "const" in schema:
        return schema["const"]
    if "enum" in schema:
        return schema["enum"][0]
    types = schema.get("type", "object")
    if isinstance(types, list):
        types = next(item for item in types if item != "null")
    if types == "object":
        return {
            key: _minimal(schema["properties"][key], root)
            for key in schema.get("required", [])
        }
    if types == "array":
        count = schema.get("minItems", 0)
        if count == 0:
            return []
        return [_minimal(schema["items"], root) for _ in range(count)]
    if types == "string":
        pattern = schema.get("pattern", "")
        if pattern.startswith("^0x") and "{40}" in pattern:
            return "0x" + "a" * 40
        if pattern.startswith("^0x") and "{64}" in pattern:
            return "0x" + "a" * 64
        if pattern.startswith("^[0-9a-f]{64}"):
            return "a" * 64
        if pattern.startswith("^[0-9]+"):
            return "1.0.0"
        return "x"
    if types == "integer":
        return int(schema.get("minimum", 0))
    if types == "number":
        return 0
    if types == "boolean":
        return False
    raise AssertionError(f"unsupported schema fragment: {schema}")


class ColdRecordSchemaTests(unittest.TestCase):
    def test_every_schema_is_draft_2020_12_json(self) -> None:
        files = sorted(SCHEMA_DIR.glob("*.schema.json"))
        self.assertGreaterEqual(len(files), 17)
        names = {path.name for path in files}
        self.assertNotIn("kingmaker_frozen.schema.json", names)
        for path in files:
            document = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(document["$schema"], DRAFT, path.name)
            self.assertIn("title", document)

    def test_hook_pool_match_accepts_one_row_and_rejects_an_extra_field(self) -> None:
        schema = json.loads((SCHEMA_DIR / "hook_pool_matches.schema.json").read_text(encoding="utf-8"))
        row = {
            "block": 1,
            "tx": "0x" + "ab" * 32,
            "hook": "976be044",
            "poolId": "0x" + "cd" * 32,
            "c0": "0x" + "11" * 20,
            "c1": "0x" + "22" * 20,
            "fee": 3000,
            "tickSp": 1,
        }
        self.assertEqual(validate_json_schema([row], schema), [])
        broken = dict(row)
        broken["extra"] = True
        errors = validate_json_schema([broken], schema)
        self.assertTrue(errors)
        self.assertIn("additional properties", errors[0])

    def test_minimal_manifest_satisfies_the_manifest_schema(self) -> None:
        schema = json.loads((SCHEMA_DIR / "manifest.schema.json").read_text(encoding="utf-8"))
        instance = _minimal(schema, schema)
        errors = validate_json_schema(instance, schema)
        self.assertEqual(errors, [], errors)
        instance["chain"]["chain_id"] = 1
        errors = validate_json_schema(instance, schema)
        self.assertTrue(any("chain.chain_id" in error for error in errors))

    def test_ref_resolution_rejects_an_unknown_check_type(self) -> None:
        schema = json.loads((SCHEMA_DIR / "manifest.schema.json").read_text(encoding="utf-8"))
        instance = _minimal(schema, schema)
        instance["datasets"][0]["checks"] = [{"type": "not-a-check"}]
        errors = validate_json_schema(instance, schema)
        self.assertTrue(any("not in enum" in error for error in errors))

    def test_script_accepts_a_hook_row_and_rejects_a_bad_fee(self) -> None:
        schema_name = "hook_pool_matches.schema.json"
        good = [
            {
                "block": 1,
                "tx": "0x" + "ab" * 32,
                "hook": "976be044",
                "poolId": "0x" + "cd" * 32,
                "c0": "0x" + "11" * 20,
                "c1": "0x" + "22" * 20,
                "fee": 3000,
                "tickSp": 1,
            }
        ]
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "rows.json"
            path.write_text(json.dumps(good), encoding="utf-8")
            ok = self._run(
                [
                    "scripts/research/the_book/check_record_schema.py",
                    "--schema",
                    schema_name,
                    "--input",
                    str(path),
                ]
            )
            self.assertEqual(ok.returncode, 0, ok.stderr)
            self.assertTrue(json.loads(ok.stdout)["ok"])
            buf = io.StringIO()
            with redirect_stdout(buf):
                code = main(["--schema", schema_name, "--input", str(path)])
            self.assertEqual(code, 0)
            self.assertTrue(json.loads(buf.getvalue())["ok"])
            good[0]["fee"] = 2_000_000
            path.write_text(json.dumps(good), encoding="utf-8")
            bad = self._run(
                [
                    "scripts/research/the_book/check_record_schema.py",
                    "--schema",
                    schema_name,
                    "--input",
                    str(path),
                ]
            )
        self.assertEqual(bad.returncode, 1, bad.stdout)
        self.assertFalse(json.loads(bad.stdout)["ok"])

    @staticmethod
    def _run(argv: list[str]) -> subprocess.CompletedProcess[str]:
        env = os.environ.copy()
        env["PYTHONPATH"] = "src"
        return subprocess.run(
            [sys.executable, *argv],
            text=True,
            capture_output=True,
            env=env,
            check=False,
        )


if __name__ == "__main__":
    unittest.main()
