"""Provider selection for the leCore CLI smoke test.

From the uncommitted diff on mac2 ~/oz/opencode-lecore, branch lecore-inference,
remote https://github.com/staccDOTsol/opencode-lecore.git.
A provider config may select a provider and a model. It cannot override fixture
permissions or the step limit.
"""

from __future__ import annotations

ALLOWED_PROVIDER_FIELDS = frozenset(
    {"provider", "model", "small_model", "enabled_providers", "disabled_providers"}
)


def apply_provider_config(config: dict, provider_config: object) -> dict:
    if not isinstance(provider_config, dict) or set(provider_config) - ALLOWED_PROVIDER_FIELDS:
        raise ValueError("provider config may contain only provider/model selection fields")
    config.update(provider_config)
    return config
