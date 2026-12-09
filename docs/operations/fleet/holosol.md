# Holosol gemlog and local proxy

Two Holosol agents were loaded next to the toroSOL fleet on
Williams-MacBook-Pro-2.

## Gemlog

`com.stacc.holosol.gemlog` runs `scripts/gemlog_stream.ts` from a
holosol-iaas checkout. The script appends a local log, serves a unix
socket, and redacts bearer tokens and 64-hex seeds before it writes.
It was added in
[`9833e24`](https://github.com/staccDOTsol/holosol-iaas/commit/9833e249dc44ba734245ae0d3b66e2826565bae7)
and is on main at
[`d40f8b5`](https://github.com/staccDOTsol/holosol-iaas/commit/d40f8b5536f497cfd907f3c8d0a84715838fb0f5)
([`scripts/gemlog_stream.ts`](https://github.com/staccDOTsol/holosol-iaas/blob/d40f8b5536f497cfd907f3c8d0a84715838fb0f5/scripts/gemlog_stream.ts)).

The published script defaults the log and socket to the process home
directory. `monte.fleet.holosol.gemlog_paths` does not. Unset paths land
under the state directory the operator passes, and a home-directory prefix
is refused. `redact_secrets` is the same mask, so a test can hold the
patterns without running the daemon. The launchd template sets
`GEMLOG_FILE`, `GEMLOG_SOCK`, and `GEMLOG_CURSOR_FILE` under `@STATE_DIR@`.

## Local proxy

`com.stacc.holosol.local-proxy` ran `holosol_local_proxy.mjs` from Application
Support. That script was in the second export. The copy in this repo is
`ops/holosol/local_proxy.mjs`. Point `HOLOSOL_PROXY_SCRIPT` at it. It binds
`127.0.0.1` only and reads session tokens from `HOLOSOL_SESSION_FILE`. It does
not look in the process home directory, and the health response reports how
many tokens loaded, not the tokens. It is not
[`zeroknows-local-router` `5c4ee53`](https://github.com/staccDOTsol/zeroknows-local-router/commit/5c4ee5317db60152902ae36ca24a53b7c2c6f904),
which is a Windows llama.cpp gateway.

## Not a monte recorder

`crates/holo-gw` replays Solana slots from a RAM ring and a cold archive
([`d40f8b5`](https://github.com/staccDOTsol/holosol-iaas/commit/d40f8b5536f497cfd907f3c8d0a84715838fb0f5)).
monte recorders write one Avro segment per instrument, stream, and
15-minute UTC window, and they register that segment with the spool. The
slot hub does not do that, so it is not wired in as a market-data source.
The piece that does apply here is the gemlog mask and the parameterized
paths.

[@STACCoverflow on Holosol after the hosted RPC lapsed](https://x.com/STACCoverflow/status/2130146016577917291),
[the bare-metal follow-up](https://x.com/STACCoverflow/status/2130174696326881590),
and [Holosol as something that runs at home](https://x.com/STACCoverflow/status/2130526286288179701).
