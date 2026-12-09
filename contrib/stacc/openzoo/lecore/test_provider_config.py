import unittest

from provider_config import apply_provider_config


class ProviderConfigTests(unittest.TestCase):
    def test_model_selection_is_applied(self) -> None:
        config = {"permission": {"bash": "allow"}, "agent": {"build": {"steps": 6}}}
        apply_provider_config(config, {"provider": "ollama", "model": "qwen3.5:4b"})
        self.assertEqual(config["provider"], "ollama")
        self.assertEqual(config["agent"]["build"]["steps"], 6)

    def test_permission_overrides_are_rejected(self) -> None:
        with self.assertRaises(ValueError):
            apply_provider_config({}, {"permission": {"bash": "allow"}})
        with self.assertRaises(ValueError):
            apply_provider_config({}, ["provider"])


if __name__ == "__main__":
    unittest.main()
