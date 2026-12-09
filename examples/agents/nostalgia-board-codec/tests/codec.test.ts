import assert from "node:assert/strict";
import test from "node:test";
// Node's native TypeScript runner resolves the actual source file directly.
// @ts-expect-error The application config need not enable .ts import extensions.
import { decodeMessage, encodeMessage, estimateMessagePackets, generatePublicReadKey, MAX_BODY_CHARACTERS, MAX_PACKET_COUNT, MAX_SUBJECT_CHARACTERS, MAX_TRANSFER_AMOUNT, MessageCodecError, packTransferAmounts, publicReadKeyBytes, unpackTransferAmounts, uuidToBytes } from "../lib/codec.ts";

const board = {
  poolAddress: "11111111111111111111111111111111",
  publicReadKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
};
const id = "11111111-1111-4111-8111-111111111111";
const threadId = "22222222-2222-4222-8222-222222222222";
const replyTo = "33333333-3333-4333-8333-333333333333";
const timestamp = 1_792_700_000_000;

test("UTF-8, greentext, whitespace, zero bytes and reply metadata survive real numeric packets", async () => {
  const message = {
    id, threadId, replyTo, createdAt: timestamp,
    subject: "猫 × philosophy 🐈",
    body: ">be me\n>any token is an idea\nこんにちは 🌈\u0000\n  keep my spaces  ",
  };
  const encoded = await encodeMessage(message, board);
  assert.deepEqual(await decodeMessage(encoded.amounts, board), message);
  assert.equal(encoded.packetCount, encoded.amounts.length);
  assert.equal(encoded.packetCount, estimateMessagePackets(message));
  assert.ok(encoded.amounts.every((amount: bigint) => amount >= BigInt(1) && amount <= MAX_TRANSFER_AMOUNT));
});

test("new threads get identifiers and public frames get fresh random IVs", async () => {
  const input = { body: ">hello world" };
  const root = await encodeMessage(input, board);
  assert.equal(root.message.threadId, root.message.id);
  assert.equal(root.message.replyTo, null);
  assert.equal(root.message.subject, "");
  assert.equal(uuidToBytes(root.message.id).length, 16);
  assert.deepEqual(await decodeMessage(root.amounts, board), root.message);
  const repeat = await encodeMessage(root.message, board);
  assert.notDeepEqual(repeat.amounts, root.amounts);
  assert.deepEqual(await decodeMessage(repeat.amounts, board), root.message);
});

test("packing is reversible for zero bytes, all-ones bytes and every 48-bit edge", () => {
  const inputs = [
    new Uint8Array(),
    new Uint8Array(1),
    new Uint8Array(6),
    new Uint8Array(12),
    new Uint8Array(30).fill(255),
    new Uint8Array([255, 255, 255, 255, 255, 254]),
    new Uint8Array([255, 255, 255, 255, 255, 253]),
    new Uint8Array([0, 255, 0, 255, 0, 255, 0]),
  ];
  const seen = new Set<bigint>();
  for (const bytes of inputs) {
    const amounts = packTransferAmounts(bytes);
    amounts.forEach((amount: bigint) => seen.add(amount));
    assert.deepEqual(unpackTransferAmounts(amounts), bytes);
    assert.ok(amounts.every((amount: bigint) => amount >= BigInt(1) && amount <= MAX_TRANSFER_AMOUNT));
  }
  assert.ok(seen.has(BigInt(1)), "a zero base digit must become amount 1");
  assert.ok(seen.has(MAX_TRANSFER_AMOUNT), "a maximum base digit must remain representable");
});

test("maximum-length Unicode and optional reply fit the stated fee/packet bounds", async () => {
  const input = {
    id, threadId, replyTo, createdAt: timestamp,
    body: "🌈".repeat(MAX_BODY_CHARACTERS),
    subject: "🧠".repeat(MAX_SUBJECT_CHARACTERS),
  };
  const encoded = await encodeMessage(input, board);
  assert.equal(encoded.frameBytes, 1532);
  assert.equal(encoded.packetCount, MAX_PACKET_COUNT);
  assert.equal(estimateMessagePackets(input), encoded.packetCount);
  assert.deepEqual(await decodeMessage(encoded.amounts, board), input);
});

test("packet count estimates agree across six-byte boundaries and all message lengths", async () => {
  for (let length = 1; length <= MAX_BODY_CHARACTERS; length++) {
    const input = { id, createdAt: timestamp, body: "a".repeat(length) };
    const encoded = await encodeMessage(input, board);
    assert.equal(encoded.packetCount, estimateMessagePackets(input), `body length ${length}`);
  }
  const zeroParent = {
    body: "Reply with generated ID",
    threadId: "00000000-0000-0000-0000-000000000000",
    replyTo: "00000000-0000-0000-0000-000000000001",
  };
  assert.equal(estimateMessagePackets(zeroParent), (await encodeMessage(zeroParent, board)).packetCount);
});

test("truncation, ordering changes, extra packets, and tampering never render a post", async () => {
  const { amounts } = await encodeMessage({ id, body: ">an actual amount carries each digit", createdAt: timestamp }, board);
  const reordered = [...amounts];
  [reordered[3], reordered[4]] = [reordered[4], reordered[3]];
  const tampered = [...amounts];
  tampered[5] = tampered[5] === MAX_TRANSFER_AMOUNT ? BigInt(2) : tampered[5] + BigInt(1);
  for (const broken of [
    amounts.slice(1), amounts.slice(0, -1), [...amounts].reverse(), reordered, tampered,
    [...amounts, BigInt(2)], [BigInt(1), ...amounts],
  ]) {
    await assert.rejects(decodeMessage(broken, board), MessageCodecError);
  }
});

test("pool binding and published decoding key are both required", async () => {
  const encoded = await encodeMessage({ id, body: ">where do ideas meet\n>right here", createdAt: timestamp }, board);
  await assert.rejects(decodeMessage(encoded.amounts, { ...board, poolAddress: "22222222222222222222222222222222" }), MessageCodecError);
  await assert.rejects(decodeMessage(encoded.amounts, { ...board, publicReadKey: generatePublicReadKey() }), MessageCodecError);
  assert.deepEqual(await decodeMessage(encoded.amounts, board), encoded.message);
});

test("invalid amounts and oversized packet lists are rejected before decryption", async () => {
  for (const amounts of [[], [BigInt(0)], [BigInt(-1)], [MAX_TRANSFER_AMOUNT + BigInt(1)], Array(MAX_PACKET_COUNT + 1).fill(BigInt(2))]) {
    await assert.rejects(decodeMessage(amounts, board), MessageCodecError);
  }
  assert.throws(() => unpackTransferAmounts([2 as unknown as bigint]), MessageCodecError);
});

test("message limits reject excess characters, malformed Unicode and inconsistent metadata", async () => {
  for (const input of [
    { body: "" },
    { body: "a".repeat(MAX_BODY_CHARACTERS + 1) },
    { body: "🌈".repeat(MAX_BODY_CHARACTERS + 1) },
    { body: "okay", subject: "a".repeat(MAX_SUBJECT_CHARACTERS + 1) },
    { body: "\ud800" },
    { body: "okay", subject: "\udfff" },
    { body: "okay", id: "not-a-uuid" },
    { body: "okay", id, replyTo },
    { body: "okay", id, threadId, replyTo: id },
    { body: "okay", createdAt: -1 },
    { body: "okay", createdAt: Number.MAX_SAFE_INTEGER + 1 },
    { body: "okay", createdAt: 1.5 },
  ]) {
    await assert.rejects(encodeMessage(input, board), MessageCodecError);
    assert.throws(() => estimateMessagePackets(input), MessageCodecError);
  }
});

test("published keys are 32 random bytes and noncanonical aliases are rejected", () => {
  const first = generatePublicReadKey();
  const second = generatePublicReadKey();
  assert.notEqual(first, second);
  assert.equal(publicReadKeyBytes(first).length, 32);
  for (const bad of ["", "a", board.publicReadKey + "=", board.publicReadKey.slice(0, -1) + "B"]) {
    assert.throws(() => publicReadKeyBytes(bad), MessageCodecError);
  }
});

