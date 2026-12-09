/**
 * Public, board-specific text encoded in real confidential-transfer amounts.
 *
 * A board publishes publicReadKey. AES-GCM detects damaged, truncated, reordered,
 * or cross-board frames; it does NOT make public posts secret or prove authorship.
 * Transaction signatures and the on-chain receipt identify the actual sender.
 * Version 1 preserves legacy message-mint posts. Version 2 carries one encrypted
 * byte per actual pair-asset swap: the byte is its verified input amount mod256.
 * Version 3 keeps that transport and removes redundant frame metadata. Its
 * message UUID comes from verified packet metadata and is authenticated as AAD.
 */

export const MAX_BODY_CHARACTERS = 280;
export const MAX_SUBJECT_CHARACTERS = 80;
export const MAX_TRANSFER_AMOUNT = BigInt("281474976710655"); // 2^48 - 1
export const MAX_PACKET_COUNT = 256;

const ZERO = BigInt(0);
const ONE = BigInt(1);
const BYTE_BASE = BigInt(256);
const MAGIC = new Uint8Array([0x4e, 0x42, 0x01]); // NB + protocol version
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_FRAME_BYTES = 1_532;
const PROTOCOL = "nostalgia-board/amount-text/v1";
const SWAP_PROTOCOL = "nostalgia-board/amount-text/v2";
const SWAP_MAGIC = new Uint8Array([0x4e, 0x42, 0x02]);
const COMPACT_PROTOCOL = "nostalgia-board/amount-text/v3";
// Low two bits: root, thread reply without parent, reply to root, nested reply.
const COMPACT_HEADER = 0x30;
export const MAX_SWAP_PACKET_COUNT = 1_536;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BoardCodecContext {
  /** Exact pool address. This binds frames to their board. */
  poolAddress: string;
  /** Published 32-byte key in unpadded base64url form. This key is PUBLIC. */
  publicReadKey: string;
}

export interface MessageInput {
  body: string;
  subject?: string;
  id?: string;
  threadId?: string;
  replyTo?: string | null;
  /** Unix timestamp in milliseconds. */
  createdAt?: number;
}

export interface BoardMessage {
  id: string;
  threadId: string;
  replyTo: string | null;
  createdAt: number;
  subject: string;
  body: string;
}

export interface EncodedMessage {
  message: BoardMessage;
  /** Ordered raw transfer amounts. Never convert these to floating point. */
  amounts: bigint[];
  packetCount: number;
  frameBytes: number;
}

export class MessageCodecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MessageCodecError";
  }
}

function fail(message: string): never {
  throw new MessageCodecError(message);
}

function cryptoApi(): Crypto {
  if (!globalThis.crypto?.subtle) {
    fail("Web Crypto is unavailable. Open the board over HTTPS or localhost.");
  }
  return globalThis.crypto;
}

/** A fresh PUBLIC decoding key, to be published with the board configuration. */
export function generatePublicReadKey(): string {
  const bytes = cryptoApi().getRandomValues(new Uint8Array(32));
  return encodePublicReadKey(bytes);
}

/** Browser-safe canonical encoding of the exact public board key. */
export function encodePublicReadKey(bytes: Uint8Array): string {
  if (bytes.length !== 32) fail("The board public reading key must contain exactly 32 bytes.");
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

export function publicReadKeyBytes(publicReadKey: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(publicReadKey)) {
    fail("The board's public decoding key must be 32 bytes in base64url form.");
  }
  const decoded = atob(publicReadKey.replaceAll("-", "+").replaceAll("_", "/") + "=");
  const bytes = Uint8Array.from(decoded, (character) => character.charCodeAt(0));
  const canonical = btoa(decoded).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  if (bytes.length !== 32 || canonical !== publicReadKey) {
    fail("The board's public decoding key is not canonical base64url.");
  }
  return bytes;
}

function uuid(value: string, field: string): string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    fail(`${field} must be a UUID.`);
  }
  return value.toLowerCase();
}

export function uuidToBytes(value: string): Uint8Array<ArrayBuffer> {
  const hex = uuid(value, "Message identifier").replaceAll("-", "");
  return Uint8Array.from({ length: 16 }, (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16));
}

function uuidFromBytes(bytes: Uint8Array): string {
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function validateText(value: string, field: string, maximum: number, allowEmpty: boolean): void {
  if (typeof value !== "string" || (!allowEmpty && value.length === 0)) {
    fail(`${field} must be ${allowEmpty ? "a" : "a nonempty"} string.`);
  }
  if (Array.from(value).length > maximum) {
    fail(`${field} is limited to ${maximum} Unicode characters.`);
  }
  // TextEncoder silently replaces isolated UTF-16 surrogates. Reject them so
  // accepted input always round-trips exactly instead of changing a user's text.
  if (decoder.decode(encoder.encode(value)) !== value) {
    fail(`${field} contains an invalid Unicode surrogate.`);
  }
}

function normalizeMessage(input: MessageInput, defaults: { id: string; createdAt: number }): BoardMessage {
  const id = uuid(input.id ?? defaults.id, "Message identifier");
  const threadId = uuid(input.threadId ?? id, "Thread identifier");
  const replyTo = input.replyTo == null ? null : uuid(input.replyTo, "Reply identifier");
  const subject = input.subject ?? "";
  const createdAt = input.createdAt ?? defaults.createdAt;
  validateText(input.body, "Post", MAX_BODY_CHARACTERS, false);
  validateText(subject, "Subject", MAX_SUBJECT_CHARACTERS, true);
  if (!Number.isSafeInteger(createdAt) || createdAt < 0) {
    fail("Message timestamp must be a nonnegative safe integer in milliseconds.");
  }
  if (replyTo && (threadId === id || replyTo === id)) {
    fail("A reply must reference an existing thread and a different message.");
  }
  return { id, threadId, replyTo, createdAt, subject, body: input.body };
}

function serialize(message: BoardMessage): Uint8Array<ArrayBuffer> {
  const subject = encoder.encode(message.subject);
  const body = encoder.encode(message.body);
  // Flags, message UUID, thread UUID, optional reply UUID, timestamp, lengths.
  const headerBytes = 1 + 16 + 16 + (message.replyTo ? 16 : 0) + 8 + 2 + 2;
  const frame = new Uint8Array(headerBytes + subject.length + body.length);
  const view = new DataView(frame.buffer);
  let offset = 0;
  frame[offset++] = message.replyTo ? 1 : 0;
  frame.set(uuidToBytes(message.id), offset);
  offset += 16;
  frame.set(uuidToBytes(message.threadId), offset);
  offset += 16;
  if (message.replyTo) {
    frame.set(uuidToBytes(message.replyTo), offset);
    offset += 16;
  }
  view.setBigUint64(offset, BigInt(message.createdAt), false);
  offset += 8;
  view.setUint16(offset, subject.length, false);
  offset += 2;
  view.setUint16(offset, body.length, false);
  offset += 2;
  frame.set(subject, offset);
  frame.set(body, offset + subject.length);
  return frame;
}

function deserialize(frame: Uint8Array<ArrayBuffer>): BoardMessage {
  if (frame.length < 45 || frame[0] > 1) fail("Invalid message frame header.");
  const hasReply = frame[0] === 1;
  const headerBytes = 45 + (hasReply ? 16 : 0);
  if (frame.length < headerBytes) fail("Incomplete message frame header.");
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  let offset = 1;
  const id = uuidFromBytes(frame.slice(offset, offset + 16));
  offset += 16;
  const threadId = uuidFromBytes(frame.slice(offset, offset + 16));
  offset += 16;
  const replyTo = hasReply ? uuidFromBytes(frame.slice(offset, offset + 16)) : null;
  if (hasReply) offset += 16;
  const timestamp = view.getBigUint64(offset, false);
  if (timestamp > BigInt(Number.MAX_SAFE_INTEGER)) fail("Message timestamp is out of range.");
  offset += 8;
  const subjectLength = view.getUint16(offset, false);
  offset += 2;
  const bodyLength = view.getUint16(offset, false);
  offset += 2;
  if (offset + subjectLength + bodyLength !== frame.length) {
    fail("Message frame lengths do not match its contents.");
  }
  let subject: string;
  let body: string;
  try {
    subject = decoder.decode(frame.slice(offset, offset + subjectLength));
    body = decoder.decode(frame.slice(offset + subjectLength));
  } catch {
    fail("Message frame contains invalid UTF-8.");
  }
  return normalizeMessage({ id, threadId, replyTo, createdAt: Number(timestamp), subject, body }, { id, createdAt: 0 });
}

function varint(value: number): number[] {
  if (!Number.isSafeInteger(value) || value < 0) fail("Invalid compact frame integer.");
  const bytes: number[] = [];
  let rest = BigInt(value);
  do {
    const byte = Number(rest & 127n);
    rest >>= 7n;
    bytes.push(byte | (rest ? 128 : 0));
  } while (rest);
  return bytes;
}

function readVarint(bytes: Uint8Array, start: number): { value: number; end: number } {
  let value = 0n;
  for (let index = 0; index < 8; index++) {
    if (start + index >= bytes.length) fail("Incomplete compact frame integer.");
    const byte = bytes[start + index];
    value |= BigInt(byte & 127) << BigInt(index * 7);
    if (!(byte & 128)) {
      if ((index > 0 && (byte & 127) === 0) || value > BigInt(Number.MAX_SAFE_INTEGER)) {
        fail("Noncanonical or out-of-range compact frame integer.");
      }
      return { value: Number(value), end: start + index + 1 };
    }
  }
  return fail("Compact frame integer exceeds safe integer capacity.");
}

function serializeCompact(message: BoardMessage) {
  const mode = message.threadId === message.id ? 0 : !message.replyTo ? 1 : message.replyTo === message.threadId ? 2 : 3;
  const subject = encoder.encode(message.subject), body = encoder.encode(message.body);
  const timestamp = varint(message.createdAt), subjectLength = varint(subject.length);
  const references = mode === 0 ? 0 : mode === 3 ? 32 : 16;
  const plaintext = new Uint8Array(references + timestamp.length + subjectLength.length + subject.length + body.length);
  let offset = 0;
  if (mode !== 0) { plaintext.set(uuidToBytes(message.threadId), offset); offset += 16; }
  if (mode === 3) { plaintext.set(uuidToBytes(message.replyTo!), offset); offset += 16; }
  for (const bytes of [timestamp, subjectLength, subject, body]) { plaintext.set(bytes, offset); offset += bytes.length; }
  return { header: COMPACT_HEADER | mode, plaintext };
}

function deserializeCompact(plaintext: Uint8Array<ArrayBuffer>, id: string, header: number): BoardMessage {
  const mode = header & 3, references = mode === 0 ? 0 : mode === 3 ? 32 : 16;
  if (plaintext.length < references + 3) fail("Incomplete compact message frame.");
  let offset = 0, threadId = id, replyTo: string | null = null;
  if (mode !== 0) {
    threadId = uuidFromBytes(plaintext.slice(offset, offset + 16)); offset += 16;
    if (threadId === id) fail("Noncanonical compact thread identifier.");
  }
  if (mode === 2) replyTo = threadId;
  if (mode === 3) {
    replyTo = uuidFromBytes(plaintext.slice(offset, offset + 16)); offset += 16;
    if (replyTo === threadId) fail("Noncanonical compact reply identifier.");
  }
  const timestamp = readVarint(plaintext, offset);
  const subjectLength = readVarint(plaintext, timestamp.end);
  offset = subjectLength.end;
  if (subjectLength.value > plaintext.length - offset) fail("Compact subject length exceeds the frame.");
  let subject: string, body: string;
  try {
    subject = decoder.decode(plaintext.slice(offset, offset + subjectLength.value));
    body = decoder.decode(plaintext.slice(offset + subjectLength.value));
  } catch { return fail("Message frame contains invalid UTF-8."); }
  return normalizeMessage({ id, threadId, replyTo, createdAt: timestamp.value, subject, body }, { id, createdAt: 0 });
}

/**
 * Base-(2^48 - 1), with each digit shifted up by one. A leading byte 1 preserves
 * zero bytes and exact length. Unlike naive 6-byte packing, both zero and all-ones
 * payloads are reversible without ever creating a zero or oversized transfer.
 * This packing primitive alone is NOT authenticated; use encodeMessage to post.
 */
export function packTransferAmounts(bytes: Uint8Array): bigint[] {
  if (bytes.length > MAX_FRAME_BYTES) fail("Message frame exceeds the packet limit.");
  let value = ONE;
  for (const byte of bytes) value = value * BYTE_BASE + BigInt(byte);
  const reversed: bigint[] = [];
  while (value > ZERO) {
    reversed.push((value % MAX_TRANSFER_AMOUNT) + ONE);
    value /= MAX_TRANSFER_AMOUNT;
  }
  return reversed.reverse();
}

export function unpackTransferAmounts(amounts: readonly bigint[]): Uint8Array<ArrayBuffer> {
  if (amounts.length === 0 || amounts.length > MAX_PACKET_COUNT) fail("Invalid transfer packet count.");
  if (amounts[0] === ONE) fail("Transfer packets have a noncanonical leading zero digit.");
  let value = ZERO;
  for (const amount of amounts) {
    if (typeof amount !== "bigint" || amount < ONE || amount > MAX_TRANSFER_AMOUNT) {
      fail("Transfer amounts must be integers from 1 through 2^48 - 1.");
    }
    value = value * MAX_TRANSFER_AMOUNT + amount - ONE;
  }
  const reversed: number[] = [];
  while (value > ZERO) {
    reversed.push(Number(value % BYTE_BASE));
    value /= BYTE_BASE;
  }
  if (reversed.pop() !== 1 || reversed.length > MAX_FRAME_BYTES) {
    fail("Transfer packet frame is incomplete or malformed.");
  }
  return Uint8Array.from(reversed.reverse());
}

function domain(context: BoardCodecContext, protocol = PROTOCOL): Uint8Array<ArrayBuffer> {
  if (typeof context.poolAddress !== "string" || context.poolAddress.length === 0 ||
      context.poolAddress.length > 128 || context.poolAddress.trim() !== context.poolAddress ||
      context.poolAddress.includes("\0")) {
    fail("A canonical pool address is required to identify the board.");
  }
  return encoder.encode(`${protocol}\0${context.poolAddress}\0`);
}

async function keyForBoard(context: BoardCodecContext, additionalData: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const publicKey = publicReadKeyBytes(context.publicReadKey);
  const material = new Uint8Array(additionalData.length + publicKey.length);
  material.set(additionalData);
  material.set(publicKey, additionalData.length);
  const digest = await cryptoApi().subtle.digest("SHA-256", material);
  return cryptoApi().subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/** Exact count for this version; no encryption, RPC, wallet action, or fake tx. */
export function estimateMessagePackets(input: MessageInput): number {
  const message = messageForEstimate(input);
  return Math.floor((MAGIC.length + IV_BYTES + serialize(message).length + TAG_BYTES) / 6) + 1;
}

function messageForEstimate(input: MessageInput): BoardMessage {
  // The stand-in must not collide with a supplied parent identifier. Estimation
  // must accept every valid reply that encodeMessage can assign a fresh UUID.
  const occupied = new Set([input.threadId?.toLowerCase(), input.replyTo?.toLowerCase()]);
  const placeholder = [0, 1, 2]
    .map((suffix) => `00000000-0000-0000-0000-00000000000${suffix}`)
    .find((candidate) => !occupied.has(candidate))!;
  return normalizeMessage(input, { id: placeholder, createdAt: Date.now() });
}

/** One actual swap per authenticated byte; UTF-8 length is never truncated.
 * Pass the normalized message for an estimate fixed to its exact timestamp. */
export function estimateSwapMessagePackets(input: MessageInput): number {
  return 1 + IV_BYTES + serializeCompact(messageForEstimate(input)).plaintext.length + TAG_BYTES;
}

async function encodeFrame(input: MessageInput, context: BoardCodecContext, version: 1 | 2) {
  const message = normalizeMessage(input, { id: cryptoApi().randomUUID(), createdAt: Date.now() });
  const magic = version === 1 ? MAGIC : SWAP_MAGIC;
  const additionalData = domain(context, version === 1 ? PROTOCOL : SWAP_PROTOCOL);
  const key = await keyForBoard(context, additionalData);
  const iv = cryptoApi().getRandomValues(new Uint8Array(IV_BYTES));
  const encrypted = new Uint8Array(await cryptoApi().subtle.encrypt(
    { name: "AES-GCM", iv, additionalData, tagLength: 128 }, key, serialize(message),
  ));
  const frame = new Uint8Array(magic.length + iv.length + encrypted.length);
  frame.set(magic);
  frame.set(iv, magic.length);
  frame.set(encrypted, magic.length + iv.length);
  if (frame.length > MAX_FRAME_BYTES) fail("Message exceeds the authenticated frame limit.");
  return { message, frame };
}

export async function encodeMessage(input: MessageInput, context: BoardCodecContext): Promise<EncodedMessage> {
  const { message, frame } = await encodeFrame(input, context, 1);
  const amounts = packTransferAmounts(frame);
  return { message, amounts, packetCount: amounts.length, frameBytes: frame.length };
}

/** Returns residues, never pretend transfer amounts or fabricated swap quotes. */
export async function encodeSwapMessage(input: MessageInput, context: BoardCodecContext) {
  const message = normalizeMessage(input, { id: cryptoApi().randomUUID(), createdAt: Date.now() });
  const { header, plaintext } = serializeCompact(message);
  const boardDomain = domain(context, COMPACT_PROTOCOL), key = await keyForBoard(context, boardDomain);
  const additionalData = compactAdditionalData(boardDomain, message.id, header);
  const iv = cryptoApi().getRandomValues(new Uint8Array(IV_BYTES));
  const encrypted = new Uint8Array(await cryptoApi().subtle.encrypt(
    { name: "AES-GCM", iv, additionalData, tagLength: 128 }, key, plaintext,
  ));
  const frame = new Uint8Array(1 + iv.length + encrypted.length);
  frame[0] = header; frame.set(iv, 1); frame.set(encrypted, 1 + iv.length);
  if (frame.length > MAX_FRAME_BYTES) fail("Message exceeds the authenticated frame limit.");
  return { version: 3 as const, message, residues: frame, packetCount: frame.length, frameBytes: frame.length };
}

function compactAdditionalData(boardDomain: Uint8Array, messageId: string, header: number): Uint8Array<ArrayBuffer> {
  const aad = new Uint8Array(boardDomain.length + 1 + 16);
  aad.set(boardDomain); aad[boardDomain.length] = header;
  aad.set(uuidToBytes(messageId), boardDomain.length + 1);
  return aad;
}

/** Requires all receipts in their declared chunkIndex order. */
export async function decodeMessage(amounts: readonly bigint[], context: BoardCodecContext): Promise<BoardMessage> {
  const frame = unpackTransferAmounts(amounts);
  return decodeFrame(frame, context, 1);
}

/** Only pass amounts decrypted from successful, proof-bound actual-asset swaps. */
export async function decodeSwapMessage(amounts: readonly bigint[], context: BoardCodecContext, verifiedMessageId?: string): Promise<BoardMessage> {
  if (amounts.length < 1 || amounts.length > MAX_SWAP_PACKET_COUNT) fail("Invalid swap packet count.");
  if (amounts.some(amount => typeof amount !== "bigint" || amount < 1n || amount > MAX_TRANSFER_AMOUNT)) fail("Invalid native swap input amount.");
  return decodeSwapMessageResidues(Uint8Array.from(amounts, amount => Number(amount % 256n)), context, verifiedMessageId);
}
/** Native transfer proofs bind a 16-bit low limb; its low byte is exactly
 * inputAmount mod256, so text readers need not solve the independent high limb. */
export async function decodeSwapMessageResidues(residues: Uint8Array, context: BoardCodecContext, verifiedMessageId?: string): Promise<BoardMessage> {
  if (residues.length < 1 || residues.length > MAX_SWAP_PACKET_COUNT) fail("Invalid swap packet count.");
  const frame = new Uint8Array(residues);
  if ((frame[0] & 0xfc) === COMPACT_HEADER) {
    if (verifiedMessageId === undefined) fail("A verified packet message identifier is required for compact posts.");
    const id = uuid(verifiedMessageId, "Verified packet message identifier");
    if (frame.length < 1 + IV_BYTES + 3 + TAG_BYTES || frame.length > MAX_FRAME_BYTES) fail("Incomplete compact message frame.");
    const boardDomain = domain(context, COMPACT_PROTOCOL), key = await keyForBoard(context, boardDomain);
    const additionalData = compactAdditionalData(boardDomain, id, frame[0]);
    let plaintext: ArrayBuffer;
    try {
      plaintext = await cryptoApi().subtle.decrypt({ name: "AES-GCM", iv: frame.slice(1, 1 + IV_BYTES),
        additionalData, tagLength: 128 }, key, frame.slice(1 + IV_BYTES));
    } catch { return fail("Post verification failed: missing, reordered, or altered packets, or the wrong board or message identifier."); }
    return deserializeCompact(new Uint8Array(plaintext), id, frame[0]);
  }
  const message = await decodeFrame(frame, context, 2);
  if (verifiedMessageId !== undefined && message.id !== uuid(verifiedMessageId, "Verified packet message identifier")) {
    fail("Post verification failed: packet message identifier does not match its frame.");
  }
  return message;
}

async function decodeFrame(frame: Uint8Array<ArrayBuffer>, context: BoardCodecContext, version: 1 | 2): Promise<BoardMessage> {
  const magic = version === 1 ? MAGIC : SWAP_MAGIC;
  if (frame.length < magic.length + IV_BYTES + 45 + TAG_BYTES || frame.length > MAX_FRAME_BYTES ||
      magic.some((byte, index) => frame[index] !== byte)) {
    fail("Transfer packets do not contain a supported complete message frame.");
  }
  const additionalData = domain(context, version === 1 ? PROTOCOL : SWAP_PROTOCOL);
  const key = await keyForBoard(context, additionalData);
  const iv = frame.slice(magic.length, magic.length + IV_BYTES);
  const encrypted = frame.slice(magic.length + IV_BYTES);
  let plaintext: ArrayBuffer;
  try {
    plaintext = await cryptoApi().subtle.decrypt(
      { name: "AES-GCM", iv, additionalData, tagLength: 128 }, key, encrypted,
    );
  } catch {
    fail("Post verification failed: missing, reordered, or altered packets, or the wrong board decoding key.");
  }
  return deserialize(new Uint8Array(plaintext));
}

