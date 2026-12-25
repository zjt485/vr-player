import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaticServer } from '../serve.mjs';
import {
  createTestPage,
  launchTestBrowser,
  fixturePath,
  openFixture,
  ensureControls,
  pausePlayback,
  openSettings,
  closeSettings,
} from './helpers.mjs';

async function withPage(fn) {
  const server = createStaticServer();
  let browser;
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    browser = await launchTestBrowser();
    const baseUrl = `http://127.0.0.1:${server.address().port}/vr-player/`;
    const session = await createTestPage(browser, baseUrl, {
      viewport: { width: 1280, height: 720 },
    });
    try {
      await fn(session);
      assert.deepEqual(session.pageErrors, []);
    } finally {
      await session.context.close();
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

test('Window blur during viewport drag resets GestureController instead of sticking in pinch mode', { timeout: 60000 }, async () => {
  await withPage(async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => !window.__vrflowApp.formalStartPending);
    const vpBox = await page.locator('#viewport').boundingBox();
    await page.evaluate(({ x, y }) => {
      const vp = document.getElementById('viewport');
      vp.dispatchEvent(new PointerEvent('pointerdown', {
        pointerId: 77, pointerType: 'mouse', button: 0, clientX: x, clientY: y, bubbles: true,
      }));
      window.dispatchEvent(new Event('blur'));
    }, { x: vpBox.x + 200, y: vpBox.y + 200 });

    assert.equal(await page.evaluate(() => window.__vrflowApp.gestures.pointers.size), 0);

    await page.mouse.move(vpBox.x + 500, vpBox.y + 360);
    await page.mouse.down();
    await page.mouse.move(vpBox.x + 660, vpBox.y + 360, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(180);

    const state = await page.evaluate(() => ({
      yaw: window.__vrflowApp.state.yaw,
      hfov: window.__vrflowApp.state.hfov,
      pointers: window.__vrflowApp.gestures.pointers.size,
    }));
    assert.equal(state.pointers, 0);
    assert.ok(Math.abs(state.yaw) > 3, `single drag after blur must pan yaw, got ${state.yaw}`);
    assert.ok(Math.abs(state.hfov - 90) < 0.05, `single drag after blur must not pinch-zoom hfov, got ${state.hfov}`);
  });
});

test('AB loop takes precedence over native video.loop when B is near the end', { timeout: 60000 }, async () => {
  await withPage(async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => !window.__vrflowApp.formalStartPending);
    await page.evaluate(() => {
      const a = window.__vrflowApp;
      const dur = a.media.duration;
      a.applyConfigPatch({ loop: true, abA: 10, abB: dur - 0.02, abEnabled: true });
      a.media.seek(dur - 0.18);
      a.media.play();
    });
    await page.waitForTimeout(900);
    const state = await page.evaluate(() => ({
      t: window.__vrflowApp.dom.video.currentTime,
      videoLoop: window.__vrflowApp.dom.video.loop,
      stateLoop: window.__vrflowApp.state.loop,
      playing: window.__vrflowApp.media.playing,
    }));
    assert.equal(state.stateLoop, true);
    assert.equal(state.videoLoop, false, 'native video.loop must be disabled while AB loop is active');
    assert.ok(state.t >= 9.5 && state.t < 15, `AB loop must wrap to A (~10s), not 0s: got ${state.t}`);
    assert.equal(state.playing, true);
  });
});

test('Seekbar stays disabled during loading and resets drag state on tab hide', { timeout: 60000 }, async () => {
  await withPage(async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => !window.__vrflowApp.formalStartPending);

    // 1. Slow getRecord on switch: seekBar must remain disabled while loading=true.
    await page.evaluate(() => {
      const a = window.__vrflowApp;
      const origGet = a.store.getRecord.bind(a.store);
      a.store.getRecord = async (id) => {
        await new Promise((r) => setTimeout(r, 900));
        return origGet(id);
      };
    });
    await ensureControls(page);
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.locator('#switchBtn').click(),
    ]);
    await chooser.setFiles(fixturePath('vr180-sbs.mp4'));
    await page.waitForFunction(() => window.__vrflowApp.dom.video.readyState >= 1 && window.__vrflowApp.loading);
    assert.equal(await page.evaluate(() => window.__vrflowApp.dom.seekBar.disabled), true);
    await page.waitForFunction(() => !window.__vrflowApp.loading && !window.__vrflowApp.formalStartPending);
    assert.equal(await page.evaluate(() => window.__vrflowApp.dom.seekBar.disabled), false);

    // 2. Hiding tab during seek drag must clear dragTarget and restore current time UI.
    await page.evaluate(() => {
      const a = window.__vrflowApp;
      a.media.seek(1.5);
      a.media.play();
    });
    await page.waitForTimeout(150);
    await ensureControls(page);
    const barBox = await page.locator('#seekBar').boundingBox();
    await page.mouse.move(barBox.x + barBox.width * 0.4, barBox.y + barBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(barBox.x + barBox.width * 0.75, barBox.y + barBox.height / 2);
    assert.equal(await page.evaluate(() => window.__vrflowApp.seekDragging), true);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.mouse.up();
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const afterHide = await page.evaluate(() => ({
      seekDragging: window.__vrflowApp.seekDragging,
      dragTarget: window.__vrflowApp.dragTarget,
      resumeAfterDrag: window.__vrflowApp.resumeAfterDrag,
      seekPointer: window.__vrflowApp.seekPointer,
    }));
    assert.deepEqual(afterHide, {
      seekDragging: false,
      dragTarget: null,
      resumeAfterDrag: false,
      seekPointer: null,
    });
  });
});

test('Seeking backward from ended clears playPrompt overlay', { timeout: 60000 }, async () => {
  await withPage(async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => !window.__vrflowApp.formalStartPending);
    await page.evaluate(() => {
      const a = window.__vrflowApp;
      a.media.seek(Math.max(0, a.media.duration - 0.3));
      a.media.play();
    });
    await page.waitForFunction(() => window.__vrflowApp.dom.video.ended, null, { timeout: 8000 });
    assert.equal(await page.locator('#playPrompt').isVisible(), true);
    assert.match(await page.locator('#playPrompt').textContent(), /重新播放/);

    await ensureControls(page);
    await page.locator('#rewindBtn').click();
    await page.waitForFunction(() => !window.__vrflowApp.dom.video.ended && !window.__vrflowApp.dom.video.seeking);
    assert.equal(await page.locator('#playPrompt').isHidden(), true);
    assert.equal(await page.evaluate(() => window.__vrflowApp.needsPlayGesture), false);

    // Also verify clicking seekBar directly from ended immediately clears playPrompt.
    await page.evaluate(() => {
      const a = window.__vrflowApp;
      a.media.seek(Math.max(0, a.media.duration - 0.3));
      a.media.play();
    });
    await page.waitForFunction(() => window.__vrflowApp.dom.video.ended, null, { timeout: 8000 });
    assert.equal(await page.locator('#playPrompt').isVisible(), true);
    const barBox = await page.locator('#seekBar').boundingBox();
    await page.mouse.click(barBox.x + barBox.width * 0.3, barBox.y + barBox.height / 2);
    await page.waitForFunction(() => !window.__vrflowApp.dom.video.ended && !window.__vrflowApp.dom.video.seeking);
    assert.equal(await page.locator('#playPrompt').isHidden(), true);
    assert.equal(await page.evaluate(() => window.__vrflowApp.needsPlayGesture), false);
  });
});

test('cinemaPreset resets its toggle label after resetView, manual changes, or goHome', { timeout: 60000 }, async () => {
  await withPage(async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => !window.__vrflowApp.formalStartPending);

    await openSettings(page);
    await page.locator('#cinemaPreset').click();
    assert.equal(await page.locator('#cinemaPreset').textContent(), '撤销人物观影');

    // Manual viewMode change clears preset undo state.
    await page.selectOption('#viewModeSelect', 'rectilinear');
    assert.equal(await page.locator('#cinemaPreset').textContent(), '人物观影 · 柱面 125° · 4:3');
    assert.equal(await page.evaluate(() => window.__vrflowApp.beforeCinema), null);

    // Preset -> resetView clears preset undo state.
    await page.locator('#cinemaPreset').click();
    assert.equal(await page.locator('#cinemaPreset').textContent(), '撤销人物观影');
    await closeSettings(page);
    await page.locator('#resetBtn').click();
    await openSettings(page);
    assert.equal(await page.locator('#cinemaPreset').textContent(), '人物观影 · 柱面 125° · 4:3');
    assert.equal(await page.evaluate(() => window.__vrflowApp.beforeCinema), null);

    // Preset -> goHome clears preset undo state.
    await page.locator('#cinemaPreset').click();
    assert.equal(await page.locator('#cinemaPreset').textContent(), '撤销人物观影');
    await closeSettings(page);
    await page.locator('#backBtn').click();
    await page.waitForFunction(() => !window.__vrflowApp.playerActive);
    assert.equal(await page.evaluate(() => window.__vrflowApp.beforeCinema), null);
    assert.equal(await page.locator('#cinemaPreset').textContent(), '人物观影 · 柱面 125° · 4:3');
  });
});

test('viewLocked reveals controls on plain tap without toast, and hints only on drag/wheel attempt', { timeout: 60000 }, async () => {
  await withPage(async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => !window.__vrflowApp.formalStartPending);
    await pausePlayback(page);
    const vpBox = await page.locator('#viewport').boundingBox();
    const cx = vpBox.x + vpBox.width / 2;
    const cy = vpBox.y + vpBox.height / 2;

    await page.evaluate(() => {
      const a = window.__vrflowApp;
      a.applyConfigPatch({ viewLocked: true });
      a.dom.stage.classList.add('controls-hidden');
      a.lastLockedHintAt = 0;
      a.dom.playerToast.classList.remove('is-visible');
      a.dom.playerToast.textContent = '';
    });

    // Plain tap reveals controls without firing the locked toast.
    await page.mouse.click(cx, cy);
    await page.waitForTimeout(80);
    const afterTap = await page.evaluate(() => ({
      controlsHidden: window.__vrflowApp.dom.stage.classList.contains('controls-hidden'),
      toastVisible: window.__vrflowApp.dom.playerToast.classList.contains('is-visible'),
    }));
    assert.equal(afterTap.controlsHidden, false);
    assert.equal(afterTap.toastVisible, false);

    // Actual drag shows the locked hint and keeps camera yaw unchanged.
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 60, cy, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(80);
    const afterDrag = await page.evaluate(() => ({
      yaw: window.__vrflowApp.state.yaw,
      toastVisible: window.__vrflowApp.dom.playerToast.classList.contains('is-visible'),
      toastText: window.__vrflowApp.dom.playerToast.textContent,
    }));
    assert.equal(afterDrag.yaw, 0);
    assert.equal(afterDrag.toastVisible, true);
    assert.match(afterDrag.toastText, /视角已锁定/);
  });
});
