import assert from 'node:assert/strict';
import {
  buildRpcHeaders,
  buildRpcPool,
  getHolosolTokens,
  isHolosolUrl,
  redactRpcLabel,
  resolveHolosolHttpUrl,
} from './rpcRace.ts';

assert.equal(isHolosolUrl('https://rpc.holosol.xyz/health'), true);
assert.equal(isHolosolUrl('https://solana-rpc.publicnode.com'), false);

assert.equal(resolveHolosolHttpUrl({}), 'https://rpc.holosol.xyz/');
assert.equal(resolveHolosolHttpUrl({ HOLOSOL_RPC_URL: ' https://rpc.example.test/ ' }), 'https://rpc.example.test/');

assert.deepEqual(getHolosolTokens({}), []);
assert.deepEqual(getHolosolTokens({ HOLOSOL_API_KEY: ' alpha, beta alpha ' }), ['alpha', 'beta']);

const headers = buildRpcHeaders('https://rpc.holosol.xyz/', { HOLOSOL_API_KEY: 'uat-token' });
assert.equal(headers.Authorization, 'Bearer uat-token');
const publicHeaders = buildRpcHeaders('https://solana-rpc.publicnode.com', { HOLOSOL_API_KEY: 'uat-token' });
assert.equal(publicHeaders.Authorization, undefined);

const pool = buildRpcPool({ SOLANA_RPC_URL: 'https://rpc.example.test' });
assert.equal(pool[0], 'https://rpc.example.test');
assert.ok(pool.includes('https://solana-rpc.publicnode.com'));
assert.ok(!pool.includes('https://api.mainnet-beta.solana.com'));
assert.equal(redactRpcLabel('https://user:uat-key@rpc.holosol.xyz/path?api-key=uat-key'), 'rpc.holosol.xyz');
assert.equal(redactRpcLabel('not a url'), 'rpc');

console.log('rpc-race ok');
