"""The Composer check runs through the monte package, not a side script."""

from __future__ import annotations

import unittest

import monte.composer as composer
from monte.composer.gate import Accounting, Bar
from monte.composer.learned import LearnedAccount, LearnedInstruction, ReceiptShape


def _shape(accounts: int, slot: int) -> tuple[LearnedInstruction, ReceiptShape]:
    instruction = LearnedInstruction(
        name="ix_00",
        accounts=tuple(LearnedAccount(name=f"account_{index}") for index in range(accounts)),
        discriminator=(0,),
        arg_len=22,
    )
    receipt = ReceiptShape(discriminator=(0,), account_count=accounts, arg_len=22, slot=slot)
    return instruction, receipt


class ComposerWiringTests(unittest.TestCase):
    def test_package_entry_refuses_a_finding_on_an_unconfirmed_interface(self) -> None:
        # Public FlashX retrieval: learned shape has 44 accounts, the receipt
        # has 34, and the receipt slot predates the deploy.
        learned = LearnedInstruction(
            name="ix_00",
            accounts=tuple(LearnedAccount(name=f"account_{index}") for index in range(44)),
            discriminator=(0,),
            arg_len=22,
        )
        receipt = ReceiptShape(discriminator=(0,), account_count=34, arg_len=22, slot=456_867_177)
        review = composer.review_run(
            receipt_slot=receipt.slot,
            last_deploy_slot=458_174_909,
            instruction=learned,
            receipt=receipt,
            bars=frozenset(Bar),
            accounting=Accounting(caller_delta=10, vault_deltas=(-10,)),
            idl_source="composer",
        )
        self.assertFalse(review.interface.proves_current)
        self.assertFalse(review.interface.covered)
        self.assertEqual(review.interface.kind, "learned")
        self.assertEqual(review.route_class.value, "incomplete")

    def test_a_learned_interface_with_no_receipt_shape_is_not_a_finding(self) -> None:
        review = composer.review_run(
            receipt_slot=100,
            last_deploy_slot=90,
            bars=frozenset(Bar),
            accounting=Accounting(caller_delta=10, vault_deltas=(-10,)),
            idl_source="composer",
        )
        self.assertIsNone(review.interface.covered)
        self.assertEqual(review.route_class.value, "incomplete")

    def test_venue_pools_are_not_cut_by_deeper_pools_on_other_venues(self) -> None:
        from monte.composer.venues import clear_cache

        sol = "So11111111111111111111111111111111111111112"
        usdt = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"
        addresses = [
            "7XawhbbxtsRcQA8KTkHT9f9nc6d69UwqCDh6U5EEbEmX",
            "HRYEjwdo3bZ1TpXKWKcezqiwSV2Ywuh4LxMa2PzoCnG6",
            "9W959DqEETiGZocYWCQPaJ6sBmUzgfxXfqGeTEdp3aQP",
        ]
        items = [
            {
                "address": address,
                "source": "Meteora DLMM",
                "liquidity": 9_000_000 - index,
                "base": {"address": sol},
                "quote": {"address": usdt},
            }
            for index, address in enumerate(addresses)
        ] + [
            {
                "address": "3nMFwZXwY1s1M5s8vYAHqd4wGs4iSxXE4LRoUMMYqEgF",
                "source": "Raydium Clamm",
                "liquidity": float("inf"),
                "base": {"address": sol},
                "quote": {"address": usdt},
            },
            {
                "address": "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
                "source": "Raydium Clamm",
                "liquidity": 1_000,
                "base": {"address": sol},
                "quote": {"address": usdt},
            },
        ]

        class Response:
            ok = True

            @staticmethod
            def json() -> dict:
                return {"data": {"items": items}}

        clear_cache()
        review = composer.review_run(
            receipt_slot=100,
            last_deploy_slot=100,
            bars=frozenset(Bar),
            accounting=Accounting(caller_delta=-1, vault_deltas=(1,)),
            market_source="Raydium Clamm",
            pool_query={
                "input_mint": sol,
                "output_mint": usdt,
                "api_key": "test-key",
                "fetcher": lambda *_args, **_kwargs: Response(),
            },
        )
        self.assertEqual(
            sorted(pool.address for pool in review.pools),
            sorted(["3nMFwZXwY1s1M5s8vYAHqd4wGs4iSxXE4LRoUMMYqEgF", "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE"]),
        )

    def test_package_entry_keeps_a_fee_matched_loss(self) -> None:
        instruction, receipt = _shape(4, 100)
        review = composer.review_run(
            receipt_slot=receipt.slot,
            last_deploy_slot=100,
            instruction=instruction,
            receipt=receipt,
            bars=frozenset(Bar),
            accounting=Accounting(caller_delta=-17339, vault_deltas=(17339,)),
            idl_source="anchor-published",
        )
        self.assertTrue(review.interface.proves_current)
        self.assertTrue(review.interface.covered)
        self.assertEqual(review.interface.kind, "published")
        self.assertEqual(review.route_class.value, "conserved_negative")

    def test_package_entry_reports_a_confirmed_outsider_gain(self) -> None:
        instruction, receipt = _shape(4, 100)
        review = composer.review_run(
            receipt_slot=100,
            last_deploy_slot=90,
            instruction=instruction,
            receipt=receipt,
            bars=frozenset(Bar),
            accounting=Accounting(caller_delta=10, vault_deltas=(-10,)),
        )
        self.assertEqual(review.route_class.value, "finding")

    def test_published_scoreboard_and_read_helpers_are_on_the_same_package(self) -> None:
        self.assertEqual(composer.findings(), ())
        request = {
            "method": "getTransaction",
            "params": ["sig", {"maxSupportedTransactionVersion": 0}],
        }
        self.assertEqual(composer.support_v1(request)["params"][1]["maxSupportedTransactionVersion"], 1)
        summary = composer.summarize_simulation({"value": {"err": None, "logs": ["ok"], "unitsConsumed": 1}})
        assert summary is not None
        self.assertTrue(summary.ok)

    def test_review_normalizes_a_published_idl_value(self) -> None:
        instruction, receipt = _shape(4, 100)
        review = composer.review_run(
            receipt_slot=100,
            last_deploy_slot=100,
            instruction=instruction,
            receipt=receipt,
            bars=frozenset(Bar),
            accounting=Accounting(caller_delta=-1, vault_deltas=(1,)),
            published_type="u32",
            published_value="7",
            idl_source="anchor-published",
        )
        self.assertEqual(review.normalized_value, 7)
        self.assertIsNone(review.input_error)
        self.assertEqual(review.route_class.value, "conserved_negative")

    def test_review_rejects_an_out_of_range_published_value(self) -> None:
        instruction, receipt = _shape(4, 100)
        review = composer.review_run(
            receipt_slot=100,
            last_deploy_slot=100,
            instruction=instruction,
            receipt=receipt,
            bars=frozenset(Bar),
            accounting=Accounting(caller_delta=10, vault_deltas=(-10,)),
            published_type="u8",
            published_value="256",
        )
        self.assertIsNone(review.normalized_value)
        self.assertIn("between", review.input_error or "")
        self.assertEqual(review.route_class.value, "incomplete")

    def test_review_maps_a_market_list_source_and_keeps_that_venues_pools(self) -> None:
        instruction, receipt = _shape(4, 100)
        sol = "So11111111111111111111111111111111111111112"
        usdt = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"
        usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"

        class Response:
            ok = True

            @staticmethod
            def json() -> dict:
                return {
                    "data": {
                        "items": [
                            {
                                "address": "7XawhbbxtsRcQA8KTkHT9f9nc6d69UwqCDh6U5EEbEmX",
                                "source": "Raydium",
                                "liquidity": 9_000_000,
                                "base": {"address": sol},
                                "quote": {"address": usdt},
                            },
                            {
                                "address": "3nMFwZXwY1s1M5s8vYAHqd4wGs4iSxXE4LRoUMMYqEgF",
                                "source": "Raydium Clamm",
                                "liquidity": 800_000,
                                "base": {"address": sol},
                                "quote": {"address": usdt},
                            },
                            {
                                "address": "HRYEjwdo3bZ1TpXKWKcezqiwSV2Ywuh4LxMa2PzoCnG6",
                                "source": "Meteora DLMM",
                                "liquidity": 5_000_000,
                                "base": {"address": sol},
                                "quote": {"address": usdc},
                            },
                        ]
                    }
                }

        from monte.composer.venues import clear_cache

        clear_cache()
        review = composer.review_run(
            receipt_slot=100,
            last_deploy_slot=100,
            instruction=instruction,
            receipt=receipt,
            bars=frozenset(Bar),
            accounting=Accounting(caller_delta=-1, vault_deltas=(1,)),
            market_source="Raydium Clamm",
            pool_query={
                "input_mint": sol,
                "output_mint": usdt,
                "api_key": "test-key",
                "fetcher": lambda *_args, **_kwargs: Response(),
            },
        )
        self.assertEqual(review.venue, "raydium-clmm")
        self.assertEqual([pool.address for pool in review.pools], ["3nMFwZXwY1s1M5s8vYAHqd4wGs4iSxXE4LRoUMMYqEgF"])
        unknown = composer.review_run(
            receipt_slot=100,
            last_deploy_slot=100,
            bars=frozenset(Bar),
            accounting=Accounting(caller_delta=-1, vault_deltas=(1,)),
            market_source="Raydium",
        )
        self.assertIsNone(unknown.venue)
