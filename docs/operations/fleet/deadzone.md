# Deadzone arber

`com.stacc.torosol.deadzone` runs `src/27_meteora_deadzone_arber.ts` in a
KeepAlive loop every 10 seconds. The script's own default is dry-run unless
`DRY_RUN=0` and `--execute` are both set. Source:
[torosol `95f6d2b`](https://github.com/staccDOTsol/torosol/blob/95f6d2b18adbbef99f48392163d242fae2d43df6/src/27_meteora_deadzone_arber.ts).

## The Mac flag that does not carry over

The exported plist passed `--min-mid-sol 0.0593`. In the public file that flag
must be at least `0.185` or the process throws before it loops. The Mac's
uncommitted diff lowered the floor to `0.02`, which is why the loaded job
could use `0.0593`. That diff is not in this repo. The template omits
`--min-mid-sol` and leaves the script default, which is `0.25`.

Do not put `0.0593` back on a checkout of `95f6d2b`. It exits immediately.

## Provenance

The job was running on Williams-MacBook-Pro-2 on 2026-12-09 (KeepAlive, last
signal was SIGTERM from a restart, not a clean exit 1). The file last moved
in [`89af7de`](https://github.com/staccDOTsol/torosol/commit/89af7defe79fa92983f09d965a6342b308828043)
and the harvester family it belongs to landed in
[`4247df7`](https://github.com/staccDOTsol/torosol/commit/4247df7317917383ab1be93d6b3d020cc99fc6f0).
