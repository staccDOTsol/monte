import test from "node:test";
import assert from "node:assert/strict";
import { decodeSwapMessageResidues, encodeSwapMessage, estimateSwapMessagePackets,
  generatePublicReadKey, publicReadKeyBytes, uuidToBytes, MessageCodecError, type MessageInput } from "../lib/codec.ts";

// tests/fixtures/codec-v1-v2.json was withheld by the export secret scan.
// Round-trips below use a freshly generated public board key. Captured v1/v2
// frames from that fixture are not rechecked here.
const context = { poolAddress: "actual-pair-address", publicReadKey: generatePublicReadKey() };
const id = "11111111-1111-4111-8111-111111111111";
const threadId = "22222222-2222-4222-8222-222222222222";
const replyTo = "33333333-3333-4333-8333-333333333333";
const createdAt = 1_792_700_000_000;
const sample = { id, createdAt, subject: "iloveu", body: ">be anon" };

test("a short compact post is 50 authenticated swap bytes", async () => {
  const encoded = await encodeSwapMessage(sample, context);
  assert.equal(encoded.version, 3);
  assert.equal(encoded.packetCount, 50);
  assert.equal(encoded.frameBytes, encoded.residues.length);
  assert.equal(estimateSwapMessagePackets(sample), 50);
  assert.deepEqual(await decodeSwapMessageResidues(encoded.residues, context, id), encoded.message);
  assert.equal(encoded.message.threadId, id);
  assert.equal(encoded.message.replyTo, null);
});

test("all thread and reply forms retain complete UUIDs and exact text", async () => {
  const cases = [{}, { threadId }, { threadId, replyTo: threadId }, { threadId, replyTo }];
  for (const [mode, references] of cases.entries()) {
    const encoded = await encodeSwapMessage({ ...sample, ...references }, context);
    assert.equal(encoded.residues[0], 0x30 + mode);
    assert.equal(encoded.packetCount, mode === 0 ? 50 : mode === 3 ? 82 : 66);
    assert.equal(estimateSwapMessagePackets(encoded.message), encoded.packetCount);
    assert.deepEqual(await decodeSwapMessageResidues(encoded.residues, context, id), encoded.message);
  }
  const foreignTail = "22222222-2222-4222-8222-222222222223";
  const encoded = await encodeSwapMessage({ ...sample, threadId, replyTo: foreignTail }, context);
  assert.equal((await decodeSwapMessageResidues(encoded.residues, context, id)).replyTo, foreignTail);
});

test("millisecond timestamps roundtrip exactly across every relevant integer width", async () => {
  for (const timestamp of [0, 127, 128, 16383, 16384, 2 ** 32, createdAt, 2 ** 49, Number.MAX_SAFE_INTEGER]) {
    const encoded = await encodeSwapMessage({ ...sample, createdAt: timestamp }, context);
    assert.equal((await decodeSwapMessageResidues(encoded.residues, context, id)).createdAt, timestamp);
    assert.equal(estimateSwapMessagePackets(encoded.message), encoded.packetCount);
  }
});

test("maximum Unicode, whitespace and zero bytes survive compact framing", async () => {
  for (const input of [
    { ...sample, threadId, replyTo, body: "🌈".repeat(280), subject: "🧠".repeat(80) },
    { ...sample, body: "\u0000>猫\n  keep my spaces  🌈\u0000", subject: "猫 × philosophy" },
  ]) {
    const encoded = await encodeSwapMessage(input, context);
    assert.equal(estimateSwapMessagePackets(input), encoded.packetCount);
    assert.deepEqual(await decodeSwapMessageResidues(encoded.residues, context, id), encoded.message);
  }
  for (const input of [{ body: "\ud800" }, { body: "okay", subject: "\udfff" },
    { body: "🌈".repeat(281) }, { body: "okay", subject: "🌈".repeat(81) }]) {
    await assert.rejects(encodeSwapMessage(input, context), MessageCodecError);
    assert.throws(() => estimateSwapMessagePackets(input), MessageCodecError);
  }
});

test("the packet UUID is mandatory authenticated data, alongside board, header and ciphertext", async () => {
  const encoded = await encodeSwapMessage(sample, context), frame = encoded.residues;
  await assert.rejects(decodeSwapMessageResidues(frame, context), /verified packet message identifier/);
  await assert.rejects(decodeSwapMessageResidues(frame, context, threadId), /verification failed/);
  await assert.rejects(decodeSwapMessageResidues(frame, { ...context, poolAddress: "other-pair" }, id), /verification failed/);
  await assert.rejects(decodeSwapMessageResidues(frame, { ...context, publicReadKey: generatePublicReadKey() }, id), /verification failed/);
  const mutations = [0, 1, 12, 13, frame.length - 1].map(index => {
    const changed = frame.slice(); changed[index] ^= 1; return changed;
  });
  const reordered = frame.slice(); [reordered[14], reordered[15]] = [reordered[15], reordered[14]];
  // Guarantee a changed ordering even in the rare case adjacent bytes match.
  if (reordered.every((byte, index) => byte === frame[index])) reordered[14] ^= 1;
  for (const changed of [...mutations, reordered, frame.slice(0, -1), frame.slice(1), Uint8Array.from([...frame, 0])]) {
    await assert.rejects(decodeSwapMessageResidues(changed, context, id), MessageCodecError);
  }
});

test("reusing a logical message ID still gets a fresh 96-bit random nonce and full GCM tag", async () => {
  const first = await encodeSwapMessage(sample, context), second = await encodeSwapMessage({ ...sample, body: "another draft" }, context);
  assert.equal(first.residues.slice(1, 13).length, 12);
  assert.notDeepEqual(first.residues.slice(1, 13), second.residues.slice(1, 13));
  // One header + twelve nonce + six timestamp + one subject length + fourteen text + sixteen tag.
  assert.equal(first.residues.length - (1 + 12 + 6 + 1 + 14), 16);
  assert.deepEqual(await decodeSwapMessageResidues(second.residues, context, id), second.message);
});

// Create authenticated malformed payloads independently of the production
// serializer: parser checks must still hold when the PUBLIC board key is known.
async function malformedFrame(plaintext: number[], header = 0x30) {
  const domain = new TextEncoder().encode(`nostalgia-board/amount-text/v3\0${context.poolAddress}\0`);
  const material = Uint8Array.from([...domain, ...publicReadKeyBytes(context.publicReadKey)]);
  const key = await crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", material), "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = Uint8Array.from([...domain, header, ...uuidToBytes(id)]);
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData, tagLength: 128 }, key, Uint8Array.from(plaintext)));
  return Uint8Array.from([header, ...iv, ...encrypted]);
}

test("authenticated malformed compact metadata is rejected canonically", async () => {
  const invalid: [number[], number?][] = [
    [[0x80, 0, 0, 97]], // Overlong timestamp.
    [[0, 0x80, 0, 97]], // Overlong subject length.
    [[...Array(7).fill(0x80), 0x10, 0, 97]], // 2^53 exceeds exact timestamp capacity.
    [[...Array(8).fill(0x80), 0, 97]], // Unterminated timestamp.
    [[0, 2, 97]], // Subject exceeds remaining payload.
    [[0, 1, 97]], // Empty body.
    [[0, 0, 0xff]], // Invalid UTF-8 body.
    [[...uuidToBytes(id), 0, 0, 97], 0x31], // Root redundantly encoded as a thread reply.
    [[...uuidToBytes(threadId), ...uuidToBytes(threadId), 0, 0, 97], 0x33], // Duplicate parent UUID.
    [[...uuidToBytes(threadId), ...uuidToBytes(id), 0, 0, 97], 0x33], // Self reply.
  ];
  for (const [bytes, header] of invalid) await assert.rejects(
    decodeSwapMessageResidues(await malformedFrame(bytes, header), context, id), MessageCodecError);
});

test("estimates reject invalid IDs and keep generated reply IDs distinct from supplied parents", async () => {
  for (const input of [{ ...sample, id: "bad" }, { ...sample, replyTo }, { ...sample, threadId, replyTo: id },
    { ...sample, createdAt: -1 }, { ...sample, createdAt: 1.5 }, { ...sample, createdAt: Number.MAX_SAFE_INTEGER + 1 }] as MessageInput[]) {
    await assert.rejects(encodeSwapMessage(input, context), MessageCodecError);
    assert.throws(() => estimateSwapMessagePackets(input), MessageCodecError);
  }
  const input = { body: "reply", threadId: "00000000-0000-0000-0000-000000000000", replyTo: "00000000-0000-0000-0000-000000000001", createdAt };
  assert.equal(estimateSwapMessagePackets(input), (await encodeSwapMessage(input, context)).packetCount);
});

