# Funky Bomb, Sandhogs, and terrain collapse

These corrections use Scorched Earth 1.5's actual weapon dispatch table and
handlers. The earlier Python-derived implementation attributed Funky Bomb to a
laser routine and Sandhog to an unrelated target selector. Its differential
vectors reproduced those mistakes, so they cannot validate these corrections.

## Reference and address convention

The locally installed `SCORCH.EXE` is 415,456 bytes, SHA-256
`05e4a11643ec7055b1c811531a73c5b4f5c67c463612f3e4910e557301c3179f`.
It matches the executable in the local `scorch15.zip` archive. The installed
executable and configuration were left unchanged.

Addresses below use the existing analysis convention: add `0x1000` to a stored
code segment. For these routines, a code address maps to file offset
`0x6a00 + (segment - 0x1000) * 16 + offset`; data segment `5f38` starts at
file offset `0x55d80`. Borland's `INT 34..3b` floating-point instructions must be
decoded at instruction boundaries, not by replacing matching bytes throughout
the executable.

The weapon table at `DS:1200` has 52-byte entries:

| Item | Handler | Base value | Meaning |
| --- | --- | --- | --- |
| Funky Bomb (5) | `2dce:0000` | 80 | Horizontal destination range |
| Baby Sandhog (22) | `251b:000a` | 10 | Total tunnel births |
| Sandhog (23) | `251b:000a` | 20 | Total tunnel births |
| Heavy Sandhog (24) | `251b:000a` | 35 | Total tunnel births |

## Recovered behavior

Funky Bomb starts with a colored radius-20 burst, then sends 5–10 curved trails
to destinations within 80 pixels horizontally of the impact. These use the
signed 16.16 recurrence at `2dce:05df..0820`, rather than ballistic projectiles or
instantaneous scatter explosions. Trails stop at terrain, tanks, or field edges.
Their landing bursts have scaled radii of 15–24. The five VGA color ramps come
from `DS:1f62`; the colored circles remain during the palette cycle. Cleanup ends
with the ordinary scaled radius-40 blast referenced at `2dce:05c5`. A shield
intercepts the original projectile and ends the chain. The interception costs
up to 10 shield HP in DOS and 25 in the browser.

The DOS fired range is exactly `x + random(160) - 80`, clipped to the field.
The browser uses this range and the original 5–10 trails on Normal. For fired
shots on Medium and Large, the seeded game RNG selects 2–5 trails with 75%
probability or 6–10 with 25% probability, uniformly within each range. The
average is 4.625 trails per shot. Scatter extends 1.5 × 80 × the relative area
scale to either side of impact. Each destination is sampled uniformly inside
the available field. Each trail independently draws its arc-height parameter
from 1 through impact Y minus 20, with a minimum of 1.

For these fired shots, opening, secondary and final blast radii grow with the
square root of the relative area scale. The radii below are in game pixels.

| Field width | Scale | Opening | Secondary | Final |
| --- | --- | ---: | ---: | ---: |
| 320 | Medium | 24 | 9–15 | 24 |
| 320 | Large | 28 | 11–17 | 28 |
| Wider than 320 | Medium | 28 | 21–34 | 57 |
| Wider than 320 | Large | 35 | 26–42 | 69 |

These are intentional browser balance adjustments. The separate Funky tank-death
case (`271b:01f2`) passes -1 to `2dce:01b4`. Its branch at `01e9` picks 5–10
destinations across the entire clip width, with the right endpoint exclusive.
In the browser, the death effect opens at radius 20, uses the same secondary
radii as a fired shot, and ends at radius 40 times the ordinary explosion scale.

Sandhogs follow available neighboring dirt instead of homing on a tank. The
direction and widening tables are at `DS:0ad6` and `DS:0af6`. `251b:03f1` consumes
a direction choice, then applies direction persistence with a 20-step counter.
`251b:0665` widens tunnels randomly, advances the heads, and creates a branch
every eight eligible ticks. There are at most 20 live heads; the table values
above limit total births on Normal. Medium and Large increase the browser’s
total birth budget. A head without neighboring dirt fires a charge and
retires. `251b:017f` applies rounded radial damage multiplied by item index + 1;
the radius is `10 * explosion_scale` (`DS:0b1c`). Charges briefly paint red stipple
and remove those pixels. Direct tank contact chips 10 points. Shield-ring
contact costs up to 10 shield HP in DOS and 25 in the browser. The hull is
safe on the hit that breaks the shield.

Terrain settling waits for the weapon effect to finish. The old implementation
dropped only the first dirt run in each column, leaving deeper Sandhog tunnels
open. In the executable, `2a1e:01e6` scans through and merges dirt below the falling
run, and `2a1e:0234..024a` calls `0059` again to find another suspended run.
The corrected port compacts all unsupported layers to their resting positions,
preserving dirt quantity and shade order. The existing Suspend Dirt probability
gate remains in effect. This fixes the shared settling routine for other
explosions too.

## Reproduce the checks

```bash
python oracle/extract_weapon_reference.py /path/to/SCORCH.EXE
npm test
npm run build

# With npm run dev in another terminal:
node test-browser/run.mjs http://localhost:5173
node test-browser/weapons.mjs http://localhost:5173
```

The extractor requires the checksum above. It reads table values, direction
tables, colors, and charge constants directly. Its curve vectors independently
transcribe the fixed-point recurrence; its collapse vectors describe terminal
column geometry using one-pixel falling steps. These are static-analysis
fixtures, **not recorded DOS execution traces**. They are checked in at
`test/fixtures/dos_weapons.json`, so ordinary tests need no original executable.

`test/weapon_effects.test.ts` checks exact curve pixels, tunnel budgets, branching,
charges, direct contact, ownership, deterministic replay, effect lifetime, volley
integration, and complete collapse after all three Sandhogs. The separate
`test/terrain_collapse.test.ts` checks complete resting columns, fixed supports,
shade conservation, idempotence, affected ranges, and Suspend Dirt gating.
Historical Python expectations for the corrected behavior are superseded, not
silently regenerated from the TypeScript implementation.

The browser harness exercises all four weapons on flat and hilly terrain,
checks completion and page errors, verifies that no unsupported dirt remains,
and saves intermediate and settled screenshots under `test-browser/out/weapons/`.

| Funky Bomb | Heavy Sandhog tunnels | After terrain collapse |
| --- | --- | --- |
| ![Funky Bomb](../screenshots/weapons/funky-bomb.png) | ![Tunnels](../screenshots/weapons/sandhog-tunnels.png) | ![Collapsed terrain](../screenshots/weapons/sandhog-collapsed.png) |

## Visual reference and limits

DOSBox 0.74-3 was also run against a temporary copy, with a software SDL surface
and fixed 20,000 cycles. To make reference shots available without shopping,
the temporary Baby Missile entry's handler and base value (its first six bytes)
were replaced with the selected weapon's entry. The weapon handlers themselves
were unmodified. Those captures demonstrate the colored Funky trails and bursts,
branching Sandhog tunnels, and subsequent collapse. Their HUD still says Baby
Missile and their item-index-dependent damage is **not** a valid damage reference.
No DOS executable or modified executable is distributed here.

The port retains its seeded Mersenne Twister rather than DOS's RNG, so equal seeds
do not produce equal DOS and browser shots. Browser cadence is fixed: 16 tunnel
ticks per frame; Funky growth advances 3 pixels and curves up to 64 distinct
pixels per frame. This adapts DOS's CPU-dependent timing. Terrain collapse still
resolves to the resting geometry in one update rather than animating each falling
pixel. Canvas circle rasterization, the separate terrain/effect planes, and
preserved dirt shades also prevent a claim of pixel-identical VGA output.
