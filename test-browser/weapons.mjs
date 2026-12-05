// Run against npm run dev (default :5173). Advances every effect frame and
// captures representative PNGs, including the terrain after settling.
import { chromium } from "playwright";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const base = process.argv[2] ?? "http://localhost:5173";
const out = new URL("./out/weapons/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || ["/usr/bin/chromium", "/usr/bin/google-chrome"].find(existsSync),
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"],
});
try {
  const page = await browser.newPage({ viewport: { width: 1050, height: 810 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${base}/test-browser/harness.html`);
  await page.evaluate(() => window.harnessReady);
  const laserRanges = [];
  for (const dirt of [false, true]) for (const [power, airSamples, dirtSamples] of [[200, 134, 107], [500, 334, 267], [800, 534, 427]]) {
    // Continuous dirt needs a cut every four samples: 75 energy per group.
    const samples = dirt ? dirtSamples : airSamples;
    const meta = await page.evaluate(([p, d]) => window.laserRangeDemo(p, d), [power, dirt]);
    assert.equal(meta.samples, samples);
    assert.equal(meta.last[0] - meta.first[0], samples - 1);
    assert.equal(meta.active, false);
    assert.equal(meta.ammo, 1);
    assert.equal(meta.health, 100);
    await page.locator("#game").screenshot({ path: `${out}/laser-range-${dirt ? "dirt" : "air"}-${power}.png` });
    laserRanges.push({ power, dirt, ...meta });
  }
  writeFileSync(`${out}/laser-range.json`, JSON.stringify(laserRanges, null, 2));
  const tunneling = [];
  for (const kind of ["thick", "thin", "off", "contact"]) {
    await page.evaluate((k) => window.startTunnelingDemo(k), kind);
    await page.locator("#game").screenshot({ path: `${out}/tunneling-${kind}-entry.png` });
    let meta, captured = false;
    for (let step = 0; step < 1000; step++) {
      meta = await page.evaluate(() => window.advanceTunnelingDemo(1));
      if (!captured && meta.active && meta.speed < 1000) {
        await page.locator("#game").screenshot({ path: `${out}/tunneling-${kind}-inside.png` });
        captured = true;
      }
      if (!meta.active || (kind === "thin" && meta.x > 430)) break;
    }
    if (kind === "thin") {
      assert.ok(meta.active && meta.x > 430);
      assert.equal(meta.speed, 1000 * 0.75 ** 3);
    } else {
      assert.equal(meta.active, false);
      assert.deepEqual(meta.landing, [kind === "thick" ? 410 : 400, 400]);
      assert.equal(meta.effects, 1);
      assert.equal(meta.cleared.length, kind === "thick" ? 10 : 0);
    }
    await page.locator("#game").screenshot({ path: `${out}/tunneling-${kind}-result.png` });
    tunneling.push({ kind, ...meta });
  }
  writeFileSync(`${out}/tunneling.json`, JSON.stringify(tunneling, null, 2));
  await page.evaluate(() => window.startSimultaneousSettleDemo());
  await page.locator("#game").screenshot({ path: `${out}/simultaneous-before.png` });
  let sim;
  for (let frame = 0; frame < 400; frame++) {
    sim = await page.evaluate(() => window.advanceSimultaneousSettleDemo(1));
    if (sim.settling) break;
  }
  assert.ok(sim.settling && sim.airborne && !sim.blast, "completed explosion did not settle with another shot airborne");
  assert.ok(sim.unsupported > 0);
  const falling = sim;
  const firstFall = await page.locator("#game").screenshot({ path: `${out}/simultaneous-falling.png` });
  sim = await page.evaluate(() => window.advanceSimultaneousSettleDemo(4));
  const nextFall = await page.locator("#game").screenshot({ path: `${out}/simultaneous-falling-later.png` });
  assert.ok(!firstFall.equals(nextFall), "terrain fall was not animated");
  assert.deepEqual(sim.flight, falling.flight);
  for (let frame = 0; frame < 300 && sim.settling; frame++) {
    sim = await page.evaluate(() => window.advanceSimultaneousSettleDemo(1));
    assert.deepEqual(sim.flight, falling.flight, "in-flight shot advanced during collapse");
    assert.equal(sim.dirt, falling.dirt, "collapse changed soil quantity");
  }
  assert.equal(sim.settling, false);
  assert.equal(sim.unsupported, 0);
  assert.equal(sim.phase, "sim_live");
  await page.locator("#game").screenshot({ path: `${out}/simultaneous-settled.png` });
  const resumed = await page.evaluate(() => window.advanceSimultaneousSettleDemo(1));
  assert.ok(resumed.airborne && resumed.flight[0] > sim.flight[0], "paused shot did not resume");
  writeFileSync(`${out}/simultaneous.json`, JSON.stringify({ falling, settled: sim, resumed }, null, 2));
  for (const scale of ["MEDIUM", "LARGE"]) for (const terrain of ["flat", "hill"]) {
    await page.evaluate(([t, s]) => window.startWeaponDemo(5, t, s), [terrain, scale]);
    let meta, captured = false;
    for (let frame = 0; frame < 4000; frame++) {
      meta = await page.evaluate(() => window.advanceWeaponDemo(1));
      if (!captured && meta.completedFunkyTrails > 0) {
        assert.ok(meta.completedFunkyTrails >= 2 && meta.completedFunkyTrails <= 10);
        await page.locator("#game").screenshot({ path: `${out}/funky-${scale.toLowerCase()}-${terrain}.png` });
        captured = true;
      }
      if (meta.phase !== "firing") break;
    }
    assert.ok(captured, `${scale} Funky did not emit its secondary bursts`);
    assert.notEqual(meta.phase, "firing");
    assert.equal(meta.effects, 0);
    for (let frame = 0; frame < 300 && meta.phase === "settle"; frame++) {
      meta = await page.evaluate(() => window.advanceWeaponDemo(1));
    }
    assert.ok(["aim", "round_end", "game_over"].includes(meta.phase), `${scale} Funky did not finish its turn`);
  }
  const napalmScales = [];
  for (const terrain of ["flat", "basin"]) {
    let previousPixels = 0;
    for (const scale of ["NORMAL", "MEDIUM", "LARGE"]) {
      await page.evaluate(([t, s]) => window.startWeaponDemo(8, t, s), [terrain, scale]);
      let fluid;
      for (let frame = 0; frame < 500; frame += 10) {
        fluid = (await page.evaluate(() => window.advanceWeaponDemo(10))).fluid[0];
        if (fluid?.phase === "burn") break;
      }
      assert.equal(fluid?.phase, "burn");
      assert.ok(fluid.pixels > previousPixels, `${scale} napalm should cover more ${terrain} terrain`);
      previousPixels = fluid.pixels;
      await page.locator("#game").screenshot({ path: `${out}/napalm-${terrain}-${scale.toLowerCase()}.png` });
      napalmScales.push({ terrain, scale, pixels: fluid.pixels, emitters: fluid.emitter });
    }
  }
  writeFileSync(`${out}/napalm-scales.json`, JSON.stringify(napalmScales, null, 2));
  // Verify successive real canvas frames, not just the final flame shape.
  for (const idx of [8, 9]) {
    await page.evaluate((i) => window.startWeaponDemo(i), idx);
    let meta;
    for (let n = 0; n < 200; n++) {
      meta = await page.evaluate(() => window.advanceWeaponDemo(1));
      if (meta.fluid[0]?.phase === "ignite") break;
    }
    assert.equal(meta.fluid[0]?.phase, "ignite");
    let previous = await page.locator("#game").screenshot();
    let disks = meta.fluid[0].disks;
    for (let row = 0; row < 4; row++) {
      meta = await page.evaluate(() => window.advanceWeaponDemo(1));
      assert.ok(meta.fluid[0].disks > disks, `item ${idx} did not grow a flame row`);
      const next = await page.locator("#game").screenshot({ path: `${out}/${idx}-ignite-${row}.png` });
      assert.ok(!next.equals(previous), `item ${idx} rendered a static flame`);
      previous = next; disks = meta.fluid[0].disks;
    }
  }
  const summary = [];
  for (const idx of Array.from({ length: 33 }, (_, i) => i)) for (const terrain of ["flat", "hill"]) {
    await page.evaluate(([i, t]) => window.startWeaponDemo(i, t), [idx, terrain]);
    const captures = new Set([0, 5, 10, 20, 40, 80, 120]);
    let meta;
    const start = performance.now();
    for (let frame = 0; frame <= 4000; frame += frame < 120 ? 1 : 10) {
      meta = await page.evaluate((n) => window.advanceWeaponDemo(n), frame ? (frame <= 120 ? 1 : 10) : 0);
      if (captures.has(frame) || (frame > 0 && meta.phase !== "firing")) {
        await page.locator("#game").screenshot({ path: `${out}/${idx}-${terrain}-${String(frame).padStart(4, "0")}.png` });
      }
      if (frame > 0 && meta.phase !== "firing") break;
    }
    assert.notEqual(meta.phase, "firing", `item ${idx} failed to finish`);
    assert.equal(meta.effects, 0);
    const before = await page.evaluate(() => window.weaponDemoTerrainStats());
    let settled;
    for (let i = 0; i < 300; i++) {
      settled = await page.evaluate(() => window.advanceWeaponDemo(1));
      if (["aim", "round_end", "game_over"].includes(settled.phase)) break;
    }
    assert.ok(["aim", "round_end", "game_over"].includes(settled.phase), `item ${idx} failed to settle`);
    const after = await page.evaluate(() => window.weaponDemoTerrainStats());
    assert.equal(after.unsupported, 0, `item ${idx} left suspended dirt`);
    assert.equal(after.dirt, before.dirt, `item ${idx} lost dirt while settling`);
    await page.locator("#game").screenshot({ path: `${out}/${idx}-${terrain}-settled.png` });
    summary.push({ idx, terrain, ...meta, unsupportedBefore: before.unsupported,
      unsupportedAfter: after.unsupported, captureMs: Math.round(performance.now() - start) });
  }
  assert.deepEqual(errors, []);
  writeFileSync(`${out}/summary.json`, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
} finally { await browser.close(); }
