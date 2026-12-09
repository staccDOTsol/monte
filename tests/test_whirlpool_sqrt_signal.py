"""The Orca tick signal is a normal monte signal spec."""

from __future__ import annotations

import unittest

from monte.signals import WhirlpoolSqrt


class WhirlpoolSqrtSignalTests(unittest.TestCase):
    def test_spec_is_a_signal_the_registry_can_name(self) -> None:
        signal = WhirlpoolSqrt(0)
        payload = signal.to_json()
        self.assertEqual(payload["type"], "WhirlpoolSqrt")
        self.assertEqual(payload["tick"], 0)
        self.assertTrue(payload["id"].startswith("WhirlpoolSqrt:"))
        self.assertEqual(signal.required_instruments, set())
        self.assertEqual(signal.readable_str(), "WhirlpoolSqrt(0)")

    def test_tick_must_be_an_int(self) -> None:
        with self.assertRaises(TypeError):
            WhirlpoolSqrt(1.5)  # type: ignore[arg-type]
        with self.assertRaises(TypeError):
            WhirlpoolSqrt(True)  # type: ignore[arg-type]


if __name__ == "__main__":
    unittest.main()
