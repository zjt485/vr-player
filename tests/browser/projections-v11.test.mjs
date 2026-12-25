import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaticServer } from '../serve.mjs';
import {
  assertChecksClose,
  createTestPage,
  fixturePath,
  getReferenceChecks,
  launchTestBrowser,
  openFixture,
  seekToPaused,
} from './helpers.mjs';

test('GPU shader matches CPU reference for General Panini (d=0/1/1.5 + squeeze) and Stereographic', { timeout: 90000 }, async () => {
  const server = createStaticServer();
  let browser;
  try {
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const baseUrl = `http://127.0.0.1:${server.address().port}/vr-player/`;
    browser = await launchTestBrowser();
    const { context, page, pageErrors } = await createTestPage(browser, baseUrl, {
      viewport: { width: 1280, height: 720 },
    });
    try {
      await openFixture(page, fixturePath('vr180-sbs.mp4'));
      await page.waitForFunction(() => !window.__vrflowApp.formalStartPending);
      await seekToPaused(page, 0.5);

      const samplePts = [];
      for (let gy = 0; gy < 8; gy += 1) {
        for (let gx = 0; gx < 8; gx += 1) {
          samplePts.push([(gx + 0.5) / 8, (gy + 0.5) / 8]);
        }
      }

      const modes = [
        { viewMode: 'panini', paniniD: 1.0, paniniSqueeze: 0.0, hfov: 120, yaw: 0, pitch: 0 },
        { viewMode: 'panini', paniniD: 1.5, paniniSqueeze: 0.35, hfov: 145, yaw: 12, pitch: -8 },
        { viewMode: 'panini', paniniD: 0.0, paniniSqueeze: 0.0, hfov: 110, yaw: 0, pitch: 0 },
        { viewMode: 'stereographic', hfov: 110, yaw: 0, pitch: 0 },
        { viewMode: 'stereographic', hfov: 140, yaw: -15, pitch: 10 },
      ];

      const snapshots = [];
      for (const cfg of modes) {
        await page.evaluate((patch) => {
          const a = window.__vrflowApp;
          a.applyConfigPatch({ projection: 'vr180', layout: 'sbs-lr', eye: 'left', aspectMode: '16:9', ...patch });
          a.snapSmoothToState();
          a.syncRenderParams();
          a.renderNow(performance.now());
        }, cfg);
        await page.waitForTimeout(40);
        const checks = await getReferenceChecks(page, samplePts);
        assertChecksClose(assert, checks, 10);
        snapshots.push({ cfg, checks });
      }

      // Verify Panini d=1 and Stereographic produce genuinely different off-center pixels from each other and Rectilinear.
      await page.evaluate(() => {
        const a = window.__vrflowApp;
        a.applyConfigPatch({ viewMode: 'rectilinear', hfov: 120, yaw: 0, pitch: 0, aspectMode: '16:9' });
        a.snapSmoothToState();
        a.syncRenderParams();
        a.renderNow(performance.now());
      });
      await page.waitForTimeout(40);
      const rectChecks = await getReferenceChecks(page, samplePts);
      assertChecksClose(assert, rectChecks, 10);

      const panDiff = snapshots[0].checks.reduce((acc, c, i) => (
        acc + Math.abs(c.actual[0] - rectChecks[i].actual[0])
          + Math.abs(c.actual[1] - rectChecks[i].actual[1])
          + Math.abs(c.actual[2] - rectChecks[i].actual[2])
      ), 0);
      assert.ok(panDiff > 120, `Panini 120 must genuinely differ from Rectilinear 120 (total RGB diff=${panDiff})`);

      // Stage 3 framing modes, raw single-eye toggle, quick aspect cycle, live FOV HUD and minimap.
      await page.evaluate(() => {
        const a = window.__vrflowApp;
        a.applyFramingMode('full-scene');
      });
      assert.deepEqual(
        await page.evaluate(() => [window.__vrflowApp.state.framingMode, window.__vrflowApp.state.aspectMode, window.__vrflowApp.state.hfov]),
        ['full-scene', '1:1', 155],
      );
      assert.match(await page.locator('#fovReadout').textContent(), /H 155° · V /);

      await page.evaluate(() => window.__vrflowApp.toggleRawSingleEye());
      assert.equal(await page.evaluate(() => window.__vrflowApp.state.viewMode), 'raw');
      assert.equal(await page.locator('#fovReadout').textContent(), '原始单眼');
      await page.evaluate(() => window.__vrflowApp.toggleRawSingleEye());
      assert.equal(await page.evaluate(() => window.__vrflowApp.state.viewMode), 'cylindrical');

      await page.evaluate(() => window.__vrflowApp.setMinimapVisible(true));
      assert.equal(await page.locator('#fovMinimapWrap').isHidden(), false);
      assert.match(await page.locator('#fovMinimapLabel').textContent(), /覆盖 \d+%/);

      assert.deepEqual(pageErrors, []);
    } finally {
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
});
