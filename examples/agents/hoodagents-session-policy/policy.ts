import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import type { BotId, Channel, HistoryMessage, ModelMessage } from './types.ts';

export const MODEL_CALLS_PER_SESSION = 8;
export const MAX_WORKSPACE_BYTES = 2 * 1024 * 1024;
export const MAX_HISTORY_MESSAGES = 20;
export const MAX_REPLY_CHARS = 8_000;
export const MAX_INPUT_CHARS = 8_000;

export function numericXId(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,24}$/.test(value)) throw new Error(`${label} must be a numeric X ID`);
  return value;
}

export function botId(value: unknown): BotId {
  if (value !== 'fable-5.1' && value !== 'astra-6') throw new Error('unknown bot');
  return value;
}

export function channel(value: unknown): Channel {
  if (value !== 'mention' && value !== 'reply' && value !== 'dm') throw new Error('unknown channel');
  return value;
}

export function inputText(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_INPUT_CHARS) throw new Error('message text is empty or too long');
  return value;
}

export function replyText(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_REPLY_CHARS) throw new Error('reply is empty or too long');
  return value;
}

export function cleanHistory(value: unknown): HistoryMessage[] {
  if (!Array.isArray(value) || value.length > MAX_HISTORY_MESSAGES) throw new Error('invalid history length');
  return value.map((part) => {
    if (!part || (part.role !== 'user' && part.role !== 'assistant') || typeof part.content !== 'string' || part.content.length > MAX_INPUT_CHARS)
      throw new Error('invalid history message');
    return { role: part.role, content: part.content };
  });
}

export function modelMessages(value: unknown): ModelMessage[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 24) throw new Error('invalid model messages');
  let total = 0;
  return value.map((part) => {
    if (!part || !['system', 'user', 'assistant'].includes(part.role) || typeof part.content !== 'string') throw new Error('invalid model message');
    total += part.content.length;
    if (part.content.length > 20_000 || total > 80_000) throw new Error('model context too large');
    return { role: part.role, content: part.content };
  });
}

export function workspaceArchive(value: unknown): Buffer | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || value.length > Math.ceil(MAX_WORKSPACE_BYTES * 4 / 3) + 8 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))
    throw new Error('invalid workspace archive');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length > MAX_WORKSPACE_BYTES || bytes[0] !== 0x1f || bytes[1] !== 0x8b) throw new Error('workspace archive must be gzip and at most 2 MB');
  // Bound decompression too: a tiny archive can otherwise expand without limit.
  try { gunzipSync(bytes, { maxOutputLength: 16 * 1024 * 1024 }); } catch { throw new Error('workspace archive is invalid or expands beyond 16 MB'); }
  return bytes;
}

export function newSessionToken(): { sessionId: string; token: string; tokenHash: string } {
  const sessionId = crypto.randomUUID();
  const token = `${sessionId}.${randomBytes(32).toString('base64url')}`;
  return { sessionId, token, tokenHash: hashToken(token) };
}

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export function validSessionToken(token: unknown, expectedHash: string): boolean {
  if (typeof token !== 'string' || token.length > 160 || !/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/.test(token) || !/^[0-9a-f]{64}$/.test(expectedHash)) return false;
  return timingSafeEqual(Buffer.from(hashToken(token), 'hex'), Buffer.from(expectedHash, 'hex'));
}

export function sessionIdFromToken(token: unknown): string | null {
  return typeof token === 'string' && /^[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/.test(token) ? token.slice(0, 36) : null;
}

export function usdMicros(value: string | undefined, fallback: number, label: string): number {
  const n = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(`${label} must be a positive integer in USDG micro-units`);
  return n;
}

export function dayUTC(now: number): string { return new Date(now).toISOString().slice(0, 10); }

