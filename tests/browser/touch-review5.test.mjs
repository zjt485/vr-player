import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaticServer } from '../serve.mjs';
import { createTestPage, launchTestBrowser, fixturePath, openFixture } from './helpers.mjs';

// Install under tests/browser. Run after npm run test:fixtures.
// CDP simulates a real range-input gesture in Chromium, not iOS hardware.
for (const [width, height] of [[932, 430], [430, 932]]) {
  test(`Touch drag stays visible and owns the time display at ${width}x${height}`, { timeout: 65000 }, async () => {
    const server = createStaticServer();
    let browser;
    try {
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      browser = await launchTestBrowser();
      const base = `http://127.0.0.1:${server.address().port}/vr-player/`;
      const { page, context, pageErrors } = await createTestPage(browser, base, {
        viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 3,
      });
      await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
      await page.waitForFunction(() => !window.__vrflowApp.formalStartPending);
      const client = await context.newCDPSession(page);
      const box = await page.locator('#seekBar').boundingBox();
      const touch = (type, fraction) => client.send('Input.dispatchTouchEvent', {
        type, touchPoints: fraction == null ? [] : [{
          id: 1, x: box.x + 8 + (box.width - 16) * fraction, y: box.y + box.height / 2,
        }],
      });
      const state = () => page.evaluate(() => {
        const a = window.__vrflowApp, d = a.dom;
        return {
          dragging: a.seekDragging, hidden: d.stage.classList.contains('controls-hidden'),
          opacity: Number(getComputedStyle(document.querySelector('.player-bottom')).opacity),
          playing: a.media.playing, slider: +d.seekBar.value, mediaTime: d.video.currentTime,
          displayed: d.currentTime.textContent, fill: parseFloat(d.timelineFill.style.width) / 100,
          duration: d.video.duration, uploads: a.renderer.metrics.frameUploads,
        };
      });
      await page.evaluate(() => {
        const a = window.__vrflowApp;
        const seek = a.media.seek.bind(a.media);
        window.seekCount = 0;
        a.media.seek = t => { window.seekCount++; return seek(t); };
        a.revealControls();
      });
      await touch('touchStart', 0.2);
      await touch('touchMove', 0.35);
      const start = await state();
      await page.waitForTimeout(3600);
      const hold = await state();
      await touch('touchMove', 0.66);
      const last = await state();
      await touch('touchEnd');
      await page.waitForFunction(() => {
        const a = window.__vrflowApp, v = a.dom.video;
        return !v.seeking && v.currentTime >= v.duration * 0.66 - 0.25 && a.media.playing;
      }, null, { timeout: 8000 });
      const end = await state();
      console.log(JSON.stringify({ start, hold, last, end }));
      assert.ok(start.dragging && hold.dragging && last.dragging && !end.dragging);
      assert.ok(Math.abs(hold.slider / hold.duration - 0.35) < 0.015, 'the gesture must reach the thumb');
      assert.ok(Math.abs(last.slider / last.duration - 0.66) < 0.015);
      assert.ok(!hold.hidden && hold.opacity > 0.9 && !last.hidden, 'controls disappeared during active touch');
      assert.ok(Math.abs(hold.fill - hold.slider / hold.duration) < 0.01, 'progress fill drifted from touch');
      assert.equal(hold.displayed, start.displayed, 'time label drifted from touch');
      assert.ok(end.playing && end.mediaTime < end.duration * 0.66 + 2);
      assert.equal(await page.evaluate(() => window.seekCount), 1);
      await page.evaluate(() => {
        const a = window.__vrflowApp;
        a.media.pause();
        a.revealControls();
      });
      await touch('touchStart', 0.5);
      await touch('touchMove', 0.22);
      await touch('touchEnd');
      await page.waitForFunction(() => {
        const v = window.__vrflowApp.dom.video;
        return !v.seeking && Math.abs(v.currentTime - 6.6) < 0.25;
      });
      assert.equal((await state()).playing, false);
      assert.equal(await page.evaluate(() => window.seekCount), 2);
      const settings = () => page.evaluate(() => {
        const { viewMode, hfov, aspectMode } = window.__vrflowApp.state;
        return [viewMode, hfov, aspectMode];
      });
      const original = await settings();
      await page.tap('#settingsBtn');
      await page.tap('#cinemaPreset');
      assert.deepEqual(await settings(), ['cylindrical', 125, '4:3']);
      await page.tap('#cinemaPreset');
      assert.deepEqual(await settings(), original);
      assert.deepEqual(pageErrors, []);
    } finally {
      if (browser) await browser.close();
      server.close();
    }
  });
}
