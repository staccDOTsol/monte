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
