# Blender sources recovered from the fleet Mac

These files were untracked under `~/qwencoin-antigravity/torosol` and dropped
from the first text export. Hashed copies of `web/public/blender/assets/`
(`index-*.js`, `TradingTerminal-*.js`) were not copied. They are built
bundles, several of them identical, and not source.

`web/blender-program-navigation/test.mjs` passes under Node. It checks that
the retired Vaults and Venue programs stay out of the Blender page and that
the hashed script body is left unchanged.

`web/src/lib/hypeLink.ts` accepts only `https` URLs with a dotted host and
no username or password. `off` disables the link.

`src/blender_venue_upgrade.ts` is the mainnet loader upgrade script. `execute`
signs through torosol's `config.ts`, which is not in this tree, and the test
reads `.so` fixtures that were not exported. That test was not run. The
script is here so the source is not lost. It is not wired to a launchd label
in this repo.

`web/functions/api/rpc-health.ts` imports `./_shared`, which was not in this
batch, so that handler was not executed.

Provenance: Williams-MacBook-Pro-2 export, 2026-12-09. Public program ids in
the navigation worker match
[blender-vaults `00edf967`](https://github.com/staccDOTsol/blender-vaults/commit/00edf9676e6f70b7c79c8234d03171b98a8357eb).
The oracle heartbeat that launchd runs is
[`scripts/mainnet-oracle-refresh.ts`](https://github.com/staccDOTsol/blender-vaults/blob/00edf9676e6f70b7c79c8234d03171b98a8357eb/scripts/mainnet-oracle-refresh.ts).
