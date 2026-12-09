"""UAT for the Codex subscription env loader. The original test_subscription.py was named in the export manifest but its body was not in the file dump."""

import json
import os
import stat
import tempfile
import unittest
from pathlib import Path

from subscription import subscription_env


class SubscriptionEnvTest(unittest.TestCase):
    def test_inline_credentials_do_not_read_a_file(self):
        env = {
            "OPENAI_CODEX_ACCESS_TOKEN": "chatgpt-session-token",
            "OPENAI_CODEX_ACCOUNT_ID": "acct_test",
        }
        self.assertEqual(subscription_env(env.get), env)

    def test_api_key_is_refused(self):
        env = {"OPENAI_CODEX_ACCESS_TOKEN": "sk-not-a-subscription", "OPENAI_CODEX_ACCOUNT_ID": "acct"}
        with self.assertRaisesRegex(ValueError, "not an API key"):
            subscription_env(env.get)

    def test_auth_file_and_inline_credentials_are_mutually_exclusive(self):
        env = {
            "OPENAI_CODEX_AUTH_FILE": "/tmp/auth.json",
            "OPENAI_CODEX_ACCESS_TOKEN": "chatgpt-session-token",
        }
        with self.assertRaisesRegex(ValueError, "Choose a Codex auth file"):
            subscription_env(env.get)

    def test_private_auth_file_returns_access_token_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "auth.json"
            path.write_text(json.dumps({
                "auth_mode": "chatgpt",
                "tokens": {
                    "access_token": "chatgpt-session-token",
                    "refresh_token": "do-not-forward",
                    "account_id": "acct_from_file",
                },
            }))
            os.chmod(path, stat.S_IRUSR | stat.S_IWUSR)
            got = subscription_env(lambda key: str(path) if key == "OPENAI_CODEX_AUTH_FILE" else None)
        self.assertEqual(got["OPENAI_CODEX_ACCESS_TOKEN"], "chatgpt-session-token")
        self.assertEqual(got["OPENAI_CODEX_ACCOUNT_ID"], "acct_from_file")
        self.assertNotIn("refresh_token", got)

    def test_world_readable_auth_file_is_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "auth.json"
            path.write_text(json.dumps({"auth_mode": "chatgpt", "tokens": {"access_token": "chatgpt-session-token", "account_id": "a"}}))
            os.chmod(path, 0o644)
            with self.assertRaisesRegex(ValueError, "chmod 600"):
                subscription_env(lambda key: str(path) if key == "OPENAI_CODEX_AUTH_FILE" else None)

    def test_non_chatgpt_login_is_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "auth.json"
            path.write_text(json.dumps({"auth_mode": "api", "tokens": {"access_token": "chatgpt-session-token"}}))
            os.chmod(path, 0o600)
            with self.assertRaisesRegex(ValueError, "ChatGPT subscription"):
                subscription_env(lambda key: str(path) if key == "OPENAI_CODEX_AUTH_FILE" else None)


if __name__ == "__main__":
    unittest.main()
