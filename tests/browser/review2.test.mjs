import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createStaticServer } from '../serve.mjs';
import {
  createTestPage,
  fixturePath,
  launchTestBrowser,
  openFixture,
} from './helpers.mjs';

let server;
let browser;
let baseUrl;

const stateOf = (page) => page.evaluate(() => window.__vrflowTest.getState());

async function withPage(options, fn, { allowConsoleErrors = false } = {}) {
  const runtime = await createTestPage(browser, baseUrl, options);
  try {
    await fn(runtime);
    assert.deepEqual(runtime.pageErrors, [], `unexpected page errors: ${runtime.pageErrors.join('\n')}`);
    if (!allowConsoleErrors) {
      assert.deepEqual(runtime.consoleErrors, [], `unexpected console errors: ${runtime.consoleErrors.join('\n')}`);
    }
  } finally {
    await runtime.context.close();
  }
}

before(async () => {
  server = createStaticServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/vr-player/`;
  browser = await launchTestBrowser();
});

after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('Save eligibility: switching files or hiding while a record is pending preserves it; later edits save', { timeout: 120000 }, async () => {
  await withPage({ viewport: { width: 640, height: 360 } }, async ({ page }) => {
    page.setDefaultTimeout(12000);
    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    const saved = await page.evaluate(async () => {
      const a = window.__vrflowApp;
      a.media.pause();
      a.setView({ yaw: 35 }, { immediate: true });
      const done = new Promise((resolve) => a.dom.video.addEventListener('seeked', resolve, { once: true }));
      a.media.seek(12);
      await done;
      await a.goHome();
      const record = await a.store.latestRecord();
      return { position: record.position, yaw: record.config.yaw, muted: record.config.muted };
    });
    assert.ok(Math.abs(saved.position - 12) < 0.2 && saved.yaw === 35 && saved.muted === false,
      JSON.stringify(saved));

    // Load the same file again with its record read blocked; while the old
    // record has not been applied, switch to another file.
    await page.evaluate(() => {
      const a = window.__vrflowApp;
      const get = a.store.getRecord.bind(a.store);
      a.store.getRecord = async (id) => {
        const record = await get(id);
        if (!window.__blockedOnce) {
          window.__blockedOnce = true;
          window.__blockedRead = true;
          await new Promise((resolve) => { window.__releaseRead = resolve; });
        }
        return record;
      };
    });
    await page.setInputFiles('#fileInput', fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => window.__blockedRead === true);
    await page.setInputFiles('#fileInput', fixturePath('flat-16x9.mp4'));
    await page.waitForFunction(() => {
      const a = window.__vrflowTest.getState();
      return a.playerActive && a.pipelineActive && !a.loading
        && document.querySelector('#fileName').textContent === 'flat-16x9.mp4';
    });
    // The older record lookup resolves only now — it must not make the newer
    // (already switched) file eligible, nor rewrite the old record.
    await page.evaluate(() => { window.__blockedRead = false; window.__releaseRead(); window.__releaseRead = null; });
    await page.waitForTimeout(350);
    const afterSwitch = await page.evaluate(async () => {
      const records = await window.__vrflowTest.listRecords();
      const old = records.find((item) => item.name === 'vr180-sbs-long.mp4');
      const state = window.__vrflowTest.getState();
      return {
        old: old ? { position: old.position, yaw: old.config.yaw, muted: old.config.muted } : null,
        name: document.querySelector('#fileName').textContent,
        active: state.playerActive,
      };
    });
    assert.deepEqual(afterSwitch.old, saved);
    assert.equal(afterSwitch.name, 'flat-16x9.mp4');
    assert.equal(afterSwitch.active, true);

    // Normal adjusted playback after the record is applied must still save.
    const edited = await page.evaluate(async () => {
      const a = window.__vrflowApp;
      a.media.pause();
      a.setView({ yaw: 22 }, { immediate: true });
      const done = new Promise((resolve) => a.dom.video.addEventListener('seeked', resolve, { once: true }));
      a.media.seek(1.5);
      await done;
      await a.goHome();
      const records = await window.__vrflowTest.listRecords();
      const flat = records.find((item) => item.name === 'flat-16x9.mp4');
      return flat ? { position: flat.position, yaw: flat.config.yaw } : null;
    });
    assert.ok(edited && Math.abs(edited.position - 1.5) < 0.25 && edited.yaw === 22,
      JSON.stringify(edited));

    // Same wait, but the page is hidden while the old record is still pending.
    await page.evaluate(() => {
      const a = window.__vrflowApp;
      const get = a.store.getRecord.bind(a.store);
      a.store.getRecord = async (id) => {
        const record = await get(id);
        window.__blockedRead = true;
        await new Promise((resolve) => { window.__releaseRead = resolve; });
        return record;
      };
    });
    await page.setInputFiles('#fileInput', fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => window.__blockedRead === true && window.__vrflowTest.getState().loading);
    await page.evaluate(() => {
      window.__simulatedHidden = true;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__simulatedHidden });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.evaluate(() => { window.__blockedRead = false; window.__releaseRead(); });
    await page.waitForFunction(() => window.__vrflowTest.getState().saveReady === true
      && window.__vrflowTest.getState().yaw === 35);
    await page.waitForTimeout(200);
    const hiddenRecord = await page.evaluate(async () => {
      const records = await window.__vrflowTest.listRecords();
      const old = records.find((item) => item.name === 'vr180-sbs-long.mp4');
      return old ? { position: old.position, yaw: old.config.yaw, muted: old.config.muted } : null;
    });
    assert.ok(hiddenRecord && Math.abs(hiddenRecord.position - saved.position) < 0.2
      && hiddenRecord.yaw === saved.yaw && hiddenRecord.muted === saved.muted,
    JSON.stringify(hiddenRecord));
    await page.evaluate(() => {
      window.__simulatedHidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => window.__vrflowTest.getState().pipelineActive, null, { timeout: 6000 });
  });
});

test('Formal start position: resumed record, completed record, and a short clip with slow storage start from frame zero', { timeout: 120000 }, async () => {
  await withPage({ viewport: { width: 640, height: 360 } }, async ({ page }) => {
    page.setDefaultTimeout(12000);
    const installFirstUpload = () => page.evaluate(() => {
      const a = window.__vrflowApp;
      window.__firstUploadTimes = [];
      const original = a.renderer.uploadVideo.bind(a.renderer);
      if (!window.__uploadWrapped) {
        a.renderer.uploadVideo = (video, ...args) => {
          const time = video.currentTime;
          const result = original(video, ...args);
          if (result.uploaded) window.__firstUploadTimes.push(time);
          return result;
        };
        window.__uploadWrapped = true;
      }
    });

    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    await page.evaluate(async () => {
      const a = window.__vrflowApp;
      a.media.pause();
      const done = new Promise((resolve) => a.dom.video.addEventListener('seeked', resolve, { once: true }));
      a.media.seek(12);
      await done;
      await a.goHome();
    });
    await installFirstUpload();

    // Normal resume: the first displayed frame is at the saved position.
    await page.setInputFiles('#fileInput', fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => {
      const s = window.__vrflowTest.getState();
      return s.pipelineActive && s.metrics.frameUploads > 0;
    });
    let first = await page.evaluate(() => window.__firstUploadTimes[0]);
    assert.ok(first > 11.5 && first < 13, `resumed first upload at ${first} s`);

    // A saved record at the end (normalized to 0 by the saver) must replay
    // from the beginning rather than starting at the end.
    await page.evaluate(async () => {
      const a = window.__vrflowApp;
      a.media.pause();
      const target = Math.max(0, a.media.duration - 0.1);
      const done = new Promise((resolve) => a.dom.video.addEventListener('seeked', resolve, { once: true }));
      a.media.seek(target);
      await done;
      await a.goHome();
      const record = await a.store.latestRecord();
      window.__completedRecordPosition = record.position;
    });
    assert.equal(await page.evaluate(() => window.__completedRecordPosition), 0);
    await page.evaluate(() => { window.__firstUploadTimes.length = 0; });
    await page.setInputFiles('#fileInput', fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => {
      const s = window.__vrflowTest.getState();
      return s.pipelineActive && s.metrics.frameUploads > 0;
    });
    first = await page.evaluate(() => window.__firstUploadTimes[0]);
    assert.ok(first < 0.5, `completed record restarted at ${first} s`);
    let state = await stateOf(page);
    assert.ok(state.video.currentTime < 1 && !state.video.ended, JSON.stringify(state.video));

    await page.evaluate(async () => {
      await window.__vrflowApp.goHome();
      const a = window.__vrflowApp;
      const get = a.store.getRecord.bind(a.store);
      a.store.getRecord = async (id) => {
        const record = await get(id);
        await new Promise((resolve) => setTimeout(resolve, 3000));
        return record;
      };
      window.__firstUploadTimes.length = 0;
    });
    // Two seconds of video with a three-second record lookup must not be
    // pre-rolled to its end: the bounded muted pre-roll pauses, then rewinds.
    await page.setInputFiles('#fileInput', fixturePath('vr360-seam.mp4'));
    await page.waitForFunction(() => window.__vrflowTest.getState().loading === true);
    await page.waitForTimeout(1200);
    state = await stateOf(page);
    assert.equal(state.video.paused, true, 'muted pre-roll should be bounded');
    assert.ok(state.video.currentTime < 1 && !state.video.ended,
      `pre-roll reached ${state.video.currentTime}, ended=${state.video.ended}`);
    await page.waitForFunction(() => {
      const s = window.__vrflowTest.getState();
      return s.pipelineActive && s.metrics.frameUploads > 0;
    }, null, { timeout: 12000 });
    first = await page.evaluate(() => window.__firstUploadTimes[0]);
    assert.ok(first < 0.5, `short clip first upload at ${first} s`);
    state = await stateOf(page);
    assert.ok(state.video.currentTime < 1 && !state.video.ended, JSON.stringify(state.video));
  });
});

test('A wake lock request that resolves after a fatal error is released', { timeout: 60000 }, async () => {
  const initScripts = [() => {
    window.__wakeReleases = 0;
    window.__wakeRequested = false;
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request: () => {
          window.__wakeRequested = true;
          return new Promise((resolve) => {
            window.__resolveWake = () => resolve(Object.assign(new EventTarget(), {
              release: async () => { window.__wakeReleases += 1; },
            }));
          });
        },
      },
    });
  }];
  await withPage({ viewport: { width: 640, height: 360 }, initScripts }, async ({ page }) => {
    page.setDefaultTimeout(12000);
    await page.setInputFiles('#fileInput', fixturePath('vr180-sbs.mp4'));
    await page.waitForFunction(() => window.__wakeRequested
      && window.__vrflowTest.getState().pipelineActive
      && window.__vrflowTest.getState().metrics.frameUploads >= 2);
    await page.evaluate(() => {
      window.__vrflowApp.renderer.gl.texSubImage2D = () => { throw Error('late wake lock test upload failure'); };
    });
    await page.waitForFunction(() => window.__vrflowTest.getState().errorActive);
    const pending = await page.evaluate(() => ({
      holding: Boolean(window.__vrflowApp.wakeLock),
      pending: window.__vrflowApp.wakeLockRequestPending,
      released: window.__wakeReleases,
    }));
    assert.equal(pending.holding, false);
    assert.equal(pending.pending, true);
    assert.equal(pending.released, 0);
    await page.evaluate(() => window.__resolveWake());
    await page.waitForFunction(() => window.__wakeReleases >= 1);
    const after = await page.evaluate(() => ({
      holding: Boolean(window.__vrflowApp.wakeLock),
      released: window.__wakeReleases,
    }));
    assert.equal(after.released, 1);
    assert.equal(after.holding, false);
  });
});

test('Fallback without a usable frame counter labels its video FPS as estimated', { timeout: 60000 }, async () => {
  const initScripts = [() => {
    for (const key of ['requestVideoFrameCallback', 'cancelVideoFrameCallback']) {
      Object.defineProperty(HTMLVideoElement.prototype, key, { configurable: true, value: undefined });
    }
    Object.defineProperty(HTMLVideoElement.prototype, 'getVideoPlaybackQuality', {
      configurable: true, value: undefined,
    });
  }];
  await withPage({ viewport: { width: 640, height: 360 }, initScripts }, async ({ page }) => {
    page.setDefaultTimeout(12000);
    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => window.__vrflowTest.getState().stats.videoFpsEstimated === true);
    const state = await stateOf(page);
    assert.equal(state.hasRVFC, false);
    assert.equal(state.stats.videoFpsEstimated, true);
    await page.evaluate(() => window.__vrflowApp.setDebugVisible(true));
    const text = await page.evaluate(() => window.__vrflowTest.getDebugText());
    assert.match(text, /视频新帧.*rAF 估算/);
  });
});
