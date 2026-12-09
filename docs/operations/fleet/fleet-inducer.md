# Fleet inducer

`com.stacc.torosol.fleet` runs `src/08_fleet_inducer.ts`. The public script
walks Orca fee authorities, simulates before it sends, and can harvest
protocol fees when it is not in dry-run. The source of record is
[torosol `95f6d2b`](https://github.com/staccDOTsol/torosol/commit/95f6d2b18adbbef99f48392163d242fae2d43df6)
([`08_fleet_inducer.ts`](https://github.com/staccDOTsol/torosol/blob/95f6d2b18adbbef99f48392163d242fae2d43df6/src/08_fleet_inducer.ts)),
last touched in
[`89af7de`](https://github.com/staccDOTsol/torosol/commit/89af7defe79fa92983f09d965a6342b308828043).

The Mac job was KeepAlive with a 15 second throttle and no extra CLI flags.
The launchd template keeps that and sets `DRY_RUN` from `FLEET_DRY_RUN`, which
installs as `1` unless `--allow-live` is passed.

An uncommitted edit on the Mac returned early while a flagship standby helper
held the pools. That helper was not in the text export, so it is not applied.
The checked-in inducer is the one this service names.

[@STACCoverflow on why the LST's pool looks quiet](https://x.com/STACCoverflow/status/2127430783941931103)
is the public description of operator flow around these pools. The inducer is
part of that flow. Its implementation stays in torosol.
