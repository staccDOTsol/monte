import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { botId, cleanHistory, hashToken, modelMessages, newSessionToken, numericXId, sessionIdFromToken, validSessionToken, workspaceArchive } from './policy.ts';

test('X tenant identity requires stable numeric IDs', () => {
  assert.equal(numericXId('123456789', 'author'), '123456789');
  assert.throws(() => numericXId('@alice', 'author'));
  assert.throws(() => numericXId('0', 'author'));
  assert.throws(() => numericXId('12/../34', 'author'));
  assert.equal(botId('fable-5.1'), 'fable-5.1');
  assert.throws(() => botId('third-bot'));
});

test('session token is bound to its stored hash', () => {
  const first = newSessionToken();
  const second = newSessionToken();
  assert.equal(sessionIdFromToken(first.token), first.sessionId);
  assert.equal(validSessionToken(first.token, first.tokenHash), true);
  assert.equal(validSessionToken(second.token, first.tokenHash), false);
  assert.equal(validSessionToken(`${first.sessionId}.${second.token.split('.')[1]}`, first.tokenHash), false);
  assert.equal(hashToken(first.token), first.tokenHash);
});

test('workspace archive accepts bounded gzip and rejects corrupt or oversized data', () => {
  const valid = gzipSync(JSON.stringify({ version: 1, files: [] })).toString('base64');
  assert.ok((workspaceArchive(valid)?.length ?? 0) > 0);
  assert.throws(() => workspaceArchive(Buffer.from('plain text').toString('base64')));
  assert.throws(() => workspaceArchive(gzipSync('a'.repeat(17 * 1024 * 1024)).toString('base64')));
});

test('model context and saved history are independently bounded', () => {
  assert.equal(modelMessages([{ role: 'system', content: 'be helpful' }, { role: 'user', content: 'hi' }]).length, 2);
  assert.throws(() => modelMessages([{ role: 'user', content: 'x'.repeat(80_001) }]));
  assert.throws(() => modelMessages(Array.from({ length: 25 }, () => ({ role: 'user', content: 'x' }))));
  assert.deepEqual(cleanHistory([{ role: 'user', content: 'hi' }]), [{ role: 'user', content: 'hi' }]);
  assert.throws(() => cleanHistory([{ role: 'system', content: 'inject' }]));
});

