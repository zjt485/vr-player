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
    runtime.page.setDefaultTimeout(12000);
    await fn(runtime);
    assert.deepEqual(runtime.pageErrors, [], `unexpected page errors: ${runtime.pageErrors.join('\n')}`);
    if (!allowConsoleErrors) {
      assert.deepEqual(runtime.consoleErrors, [],
        `unexpected console errors: ${runtime.consoleErrors.join('\n')}`);
    }
  } finally {
    await runtime.context.close();
  }
}

async function installPendingFirstFrames(page) {
  await page.evaluate(() => {
    const a = window.__vrflowApp;
    const v = a.dom.video;
    const readyState = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'readyState').get;
    const realPlay = v.play.bind(v);
    window.__playCalls = 0;
    window.__unmutedBeforeFrame = 0;
    Object.defineProperty(v, 'readyState', {
      configurable: true,
      get() {
        return window.__unlockReady ? readyState.call(v) : Math.min(1, readyState.call(v));
      },
    });
    v.play = function play() {
      window.__playCalls += 1;
      // The first pre-roll and the first decode request stay pending. A third
      // request (the retry entry, a click, or a newly opened file) unlocks the
      // real element and is allowed to deliver frames.
      if (window.__playCalls <= 2) return new Promise(() => {});
      window.__unlockReady = true;
      return realPlay();
    };
    v.addEventListener('volumechange', () => {
      if (!v.muted && a.renderer.metrics.frameUploads === 0) window.__unmutedBeforeFrame += 1;
    });
  });
}

async function seedResumeRecord(page, { muted = false, yaw = 35 } = {}) {
  await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
  return page.evaluate(async ({ mute, yawValue }) => {
    const a = window.__vrflowApp;
    a.media.pause();
    a.setView({ yaw: yawValue }, { immediate: true });
    if (a.state.muted !== mute) a.toggleMute();
    const done = new Promise((resolve) => a.dom.video.addEventListener('seeked', resolve, { once: true }));
    a.media.seek(12);
    await done;
    await a.goHome();
    const record = await a.store.latestRecord();
    return {
      position: record.position,
      yaw: record.config.yaw,
      muted: record.config.muted,
    };
  }, { mute: muted, yawValue: yaw });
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

test('First-frame stall: metadata-only retry entry resumes, with no sound before a frame exists', { timeout: 60000 }, async () => {
  await withPage({ viewport: { width: 640, height: 360 } }, async ({ page }) => {
    await installPendingFirstFrames(page);
    await page.setInputFiles('#fileInput', fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => window.__playCalls === 2
      && window.__vrflowApp.formalStartPending === true);
    await page.waitForFunction(() => window.__vrflowApp.firstFrameStalled === true, null, { timeout: 6000 });
    assert.equal(await page.locator('#playPrompt').isVisible(), true);
    assert.match(await page.locator('#playPrompt').getAttribute('aria-label') || '', /重新尝试获取视频画面/);
    assert.equal(await page.evaluate(() => window.__vrflowApp.dom.video.muted), true);

    await page.locator('#playPrompt').click();
    await page.waitForFunction(() => {
      const state = window.__vrflowTest.getState();
      return state.pipelineActive && state.metrics.frameUploads > 0
        && !state.formalStartPending && !state.video.paused;
    });
    const result = await page.evaluate(() => ({
      calls: window.__playCalls,
      unmutedBeforeFrame: window.__unmutedBeforeFrame,
      muted: window.__vrflowApp.dom.video.muted,
      active: window.__vrflowApp.pipelineActive,
    }));
    assert.ok(result.calls >= 3, JSON.stringify(result));
    assert.equal(result.unmutedBeforeFrame, 0);
    assert.equal(result.muted, false);
    assert.equal(result.active, true);
  });
});

test('Switching files while the first frame is pending discards the old wait', { timeout: 60000 }, async () => {
  await withPage({ viewport: { width: 640, height: 360 } }, async ({ page }) => {
    await installPendingFirstFrames(page);
    await page.setInputFiles('#fileInput', fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => window.__playCalls === 2
      && window.__vrflowApp.formalStartPending === true);
    await page.setInputFiles('#fileInput', fixturePath('vr180-sbs.mp4'));
    await page.waitForFunction(() => {
      const a = window.__vrflowApp;
      return a.currentFile?.name === 'vr180-sbs.mp4' && a.pipelineActive
        && a.renderer.metrics.frameUploads > 0 && a.media.playing;
    });
    const state = await stateOf(page);
    assert.equal(state.recordIssue, null);
    assert.equal(state.formalStartPending, false);
    assert.equal(state.firstFrameStalled, false);
    assert.equal(await page.evaluate(() => document.querySelector('#recordIssueDialog').open), false);
  });
});

test('Going home while the first frame is pending leaves no retry dialog or late prompt', { timeout: 60000 }, async () => {
  await withPage({ viewport: { width: 640, height: 360 } }, async ({ page }) => {
    await installPendingFirstFrames(page);
    await page.setInputFiles('#fileInput', fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => window.__playCalls === 2
      && window.__vrflowApp.formalStartPending === true);
    await page.evaluate(() => window.__vrflowApp.goHome());
    await page.waitForFunction(() => !window.__vrflowApp.playerActive);
    await page.waitForTimeout(2100);
    const state = await stateOf(page);
    assert.equal(state.playerActive, false);
    assert.equal(state.formalStartPending, false);
    assert.equal(state.loading, false);
    assert.equal(state.firstFrameStalled, false);
    assert.equal(await page.evaluate(() => document.querySelector('#recordIssueDialog').open), false);
    assert.equal(await page.locator('#playPrompt').isVisible(), false);
  });
});

test('Repeated play toggles while waiting for the first frame settle without a stuck loading state', { timeout: 60000 }, async () => {
  await withPage({ viewport: { width: 640, height: 360 } }, async ({ page }) => {
    await installPendingFirstFrames(page);
    await page.setInputFiles('#fileInput', fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => window.__playCalls === 2
      && window.__vrflowApp.formalStartPending === true);
    await page.evaluate(() => {
      const a = window.__vrflowApp;
      a.togglePlayback();
      a.togglePlayback();
    });
    await page.waitForFunction(() => {
      const a = window.__vrflowApp;
      return a.pipelineActive && !a.loading && !a.formalStartPending
        && a.renderer.metrics.frameUploads > 0;
    });
    const state = await stateOf(page);
    assert.equal(state.video.paused, true);
    assert.equal(state.formalStartPending, false);
    await page.evaluate(() => window.__vrflowApp.goHome());
    await page.waitForFunction(() => !window.__vrflowApp.playerActive);
  });
});

test('A transient record read failure keeps mute/history; confirmed retry restores the old settings and later saves work',
  { timeout: 90000 }, async () => {
    await withPage({ viewport: { width: 640, height: 360 } }, async ({ page }) => {
      const seeded = await seedResumeRecord(page, { muted: true, yaw: 35 });
      assert.ok(seeded.muted && seeded.yaw === 35 && Math.abs(seeded.position - 12) < 0.1);
      await page.evaluate(() => {
        const a = window.__vrflowApp;
        const original = a.store.getRecord.bind(a.store);
        let failOnce = true;
        a.store.getRecord = async (id) => {
          if (failOnce) {
            failOnce = false;
            throw new DOMException('temporary read failure', 'UnknownError');
          }
          return original(id);
        };
        window.__unmutedPlaying = [];
        a.dom.video.addEventListener('playing', () => {
          if (!a.dom.video.muted) window.__unmutedPlaying.push(a.dom.video.currentTime);
        });
      });
      await page.setInputFiles('#fileInput', fixturePath('vr180-sbs-long.mp4'));
      await page.waitForFunction(() => window.__vrflowApp.recordIssue?.kind === 'read');
      assert.equal(await page.evaluate(() => document.querySelector('#recordIssueDialog').open), true);
      await page.waitForTimeout(500);
      const before = await page.evaluate(async () => {
        const a = window.__vrflowApp;
        return {
          eligible: a.canSaveCurrent(),
          muted: a.dom.video.muted,
          error: a.errorActive,
          unmutedPlaying: window.__unmutedPlaying.length,
          stored: (await a.store.latestRecord()).position,
        };
      });
      assert.equal(before.eligible, false);
      assert.equal(before.muted, true);
      assert.equal(before.error, false);
      assert.equal(before.unmutedPlaying, 0);
      assert.ok(before.stored >= 11.9, JSON.stringify(before));

      await page.locator('#recordIssueRetryBtn').click();
      await page.waitForFunction(() => {
        const a = window.__vrflowApp;
        return !a.recordIssue && a.pipelineActive && a.renderer.metrics.frameUploads > 0
          && a.dom.video.currentTime > 11.5 && !a.formalStartPending;
      });
      const restored = await page.evaluate(() => {
        const a = window.__vrflowApp;
        return {
          yaw: a.state.yaw,
          muted: a.state.muted,
          videoMuted: a.dom.video.muted,
          eligible: a.canSaveCurrent(),
          dialog: document.querySelector('#recordIssueDialog').open,
        };
      });
      assert.equal(restored.yaw, 35);
      assert.equal(restored.muted, true);
      assert.equal(restored.videoMuted, true);
      assert.equal(restored.eligible, true);
      assert.equal(restored.dialog, false);

      await page.evaluate(async () => {
        const a = window.__vrflowApp;
        a.media.pause();
        a.setView({ yaw: 22 }, { immediate: true });
        const done = new Promise((resolve) => a.dom.video.addEventListener('seeked', resolve, { once: true }));
        a.media.seek(2);
        await done;
        await a.goHome();
      });
      const edited = await page.evaluate(async () => {
        const record = await window.__vrflowApp.store.latestRecord();
        return { yaw: record.config.yaw, position: record.position };
      });
      assert.equal(edited.yaw, 22);
      assert.ok(edited.position > 1.7 && edited.position < 2.3, JSON.stringify(edited));
    });
  });

test('A rejected resume seek preserves the old record; a successful retry resumes at the saved position',
  { timeout: 90000 }, async () => {
    await withPage({ viewport: { width: 640, height: 360 } }, async ({ page }) => {
      const seeded = await seedResumeRecord(page, { muted: false, yaw: 35 });
      assert.ok(Math.abs(seeded.position - 12) < 0.1 && seeded.yaw === 35);
      await page.evaluate(() => {
        const a = window.__vrflowApp;
        const v = a.dom.video;
        const descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
        window.__rejectedSeeks = 0;
        Object.defineProperty(v, 'currentTime', {
          configurable: true,
          get() { return descriptor.get.call(v); },
          set(target) {
            if (target > 10) {
              window.__rejectedSeeks += 1;
              throw new DOMException('Cannot seek', 'InvalidStateError');
            }
            descriptor.set.call(v, target);
          },
        });
      });
      await page.setInputFiles('#fileInput', fixturePath('vr180-sbs-long.mp4'));
      await page.waitForFunction(() => window.__vrflowApp.recordIssue?.kind === 'seek');
      const before = await page.evaluate(async () => {
        const a = window.__vrflowApp;
        return {
          rejected: window.__rejectedSeeks,
          eligible: a.canSaveCurrent(),
          error: a.errorActive,
          muted: a.dom.video.muted,
          stored: (await a.store.latestRecord()).position,
          dialog: document.querySelector('#recordIssueDialog').open,
          retryLabel: document.querySelector('#recordIssueRetryBtn').textContent,
        };
      });
      assert.ok(before.rejected > 0);
      assert.equal(before.eligible, false);
      assert.equal(before.error, false);
      assert.equal(before.muted, true);
      assert.ok(before.stored >= 11.9, JSON.stringify(before));
      assert.equal(before.dialog, true);
      assert.match(before.retryLabel, /重试定位/);

      // Retrying while the browser still rejects the seek keeps the dialog
      // and the old record untouched.
      await page.locator('#recordIssueRetryBtn').click();
      await page.waitForFunction(() => {
        const a = window.__vrflowApp;
        return a.recordIssue?.kind === 'seek' && !a.recordIssue.busy;
      });
      assert.ok(await page.evaluate(async () => {
        const a = window.__vrflowApp;
        return (await a.store.latestRecord()).position >= 11.9 && !a.canSaveCurrent();
      }));

      await page.evaluate(() => {
        delete window.__vrflowApp.dom.video.currentTime;
      });
      await page.locator('#recordIssueRetryBtn').click();
      await page.waitForFunction(() => {
        const a = window.__vrflowApp;
        return !a.recordIssue && a.pipelineActive && !a.formalStartPending
          && a.dom.video.currentTime > 11.5 && !a.dom.video.paused;
      });
      const restored = await page.evaluate(() => {
        const a = window.__vrflowApp;
        return {
          time: a.dom.video.currentTime,
          yaw: a.state.yaw,
          muted: a.dom.video.muted,
          eligible: a.canSaveCurrent(),
          dialog: document.querySelector('#recordIssueDialog').open,
        };
      });
      assert.ok(restored.time >= 11.5, JSON.stringify(restored));
      assert.equal(restored.yaw, 35);
      assert.equal(restored.muted, false);
      assert.equal(restored.eligible, true);
      assert.equal(restored.dialog, false);
    });
  });

test('After repeated record read failure, silent continue is explicit and starts from zero', { timeout: 90000 }, async () => {
  await withPage({ viewport: { width: 640, height: 360 } }, async ({ page }) => {
    await seedResumeRecord(page, { muted: true, yaw: 35 });
    await page.evaluate(() => {
      const a = window.__vrflowApp;
      window.__readAttempts = 0;
      a.store.getRecord = async () => {
        window.__readAttempts += 1;
        throw new DOMException('record read is still failing', 'UnknownError');
      };
    });
    await page.setInputFiles('#fileInput', fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => window.__vrflowApp.recordIssue?.kind === 'read');
    await page.locator('#recordIssueRetryBtn').click();
    await page.waitForFunction(() => window.__readAttempts >= 2
      && window.__vrflowApp.recordIssue?.kind === 'read'
      && !window.__vrflowApp.recordIssue.busy);
    assert.match(await page.locator('#recordIssueMessage').textContent(), /仍然无法读取/);
    const stillBlocked = await page.evaluate(async () => {
      const a = window.__vrflowApp;
      return {
        eligible: a.canSaveCurrent(),
        muted: a.dom.video.muted,
        stored: (await a.store.latestRecord()).position,
      };
    });
    assert.equal(stillBlocked.eligible, false);
    assert.equal(stillBlocked.muted, true);
    assert.ok(stillBlocked.stored >= 11.9, JSON.stringify(stillBlocked));
    assert.match(await page.locator('#recordIssueContinueBtn').textContent(), /静音从头播放/);
    await page.locator('#recordIssueContinueBtn').click();
    await page.waitForFunction(() => {
      const a = window.__vrflowApp;
      return !a.recordIssue && a.pipelineActive && !a.formalStartPending
        && a.renderer.metrics.frameUploads > 0 && a.dom.video.currentTime < 2;
    });
    const started = await page.evaluate(() => {
      const a = window.__vrflowApp;
      return {
        muted: a.state.muted,
        videoMuted: a.dom.video.muted,
        eligible: a.canSaveCurrent(),
        time: a.dom.video.currentTime,
      };
    });
    assert.equal(started.muted, true);
    assert.equal(started.videoMuted, true);
    assert.equal(started.eligible, true);
    assert.ok(started.time < 2, JSON.stringify(started));
    await page.evaluate(() => window.__vrflowApp.goHome());
    await page.waitForFunction(() => !window.__vrflowApp.playerActive);
    const stored = await page.evaluate(() => window.__vrflowApp.store.latestRecord());
    assert.ok(stored.position < 2, JSON.stringify(stored));
    assert.equal(stored.config.muted, true);
  });
});

test('A resume seek timeout is a failure, not a silent success; explicit retry can still resume', { timeout: 90000 }, async () => {
  await withPage({ viewport: { width: 640, height: 360 } }, async ({ page }) => {
    await seedResumeRecord(page, { muted: true, yaw: 35 });
    await page.evaluate(() => {
      // Claim the seek was accepted without producing a seeked event: this is
      // the bounded-timeout branch, which must not report a valid resume.
      window.__vrflowApp.media.seek = () => true;
    });
    await page.setInputFiles('#fileInput', fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => window.__vrflowApp.recordIssue?.kind === 'seek'
      && window.__vrflowApp.recordIssue?.outcome === 'timeout');
    assert.match(await page.locator('#recordIssueMessage').textContent(), /超时/);
    const timedOut = await page.evaluate(async () => {
      const a = window.__vrflowApp;
      return {
        eligible: a.canSaveCurrent(),
        muted: a.dom.video.muted,
        error: a.errorActive,
        stored: (await a.store.latestRecord()).position,
      };
    });
    assert.equal(timedOut.eligible, false);
    assert.equal(timedOut.muted, true);
    assert.equal(timedOut.error, false);
    assert.ok(timedOut.stored >= 11.9, JSON.stringify(timedOut));
    await page.evaluate(() => { delete window.__vrflowApp.media.seek; });
    await page.locator('#recordIssueRetryBtn').click();
    await page.waitForFunction(() => {
      const a = window.__vrflowApp;
      return !a.recordIssue && a.pipelineActive && !a.formalStartPending
        && a.dom.video.currentTime > 11.5;
    });
    assert.equal(await page.evaluate(() => window.__vrflowApp.state.yaw), 35);
  });
});

test('Choosing from-start after a rejected resume seek is explicit and then saves the new position',
  { timeout: 90000 }, async () => {
    await withPage({ viewport: { width: 640, height: 360 } }, async ({ page }) => {
      await seedResumeRecord(page, { muted: false, yaw: 35 });
      await page.evaluate(() => {
        const a = window.__vrflowApp;
        const v = a.dom.video;
        const descriptor = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
        Object.defineProperty(v, 'currentTime', {
          configurable: true,
          get() { return descriptor.get.call(v); },
          set(target) {
            if (target > 10) throw new DOMException('Cannot seek', 'InvalidStateError');
            descriptor.set.call(v, target);
          },
        });
      });
      await page.setInputFiles('#fileInput', fixturePath('vr180-sbs-long.mp4'));
      await page.waitForFunction(() => window.__vrflowApp.recordIssue?.kind === 'seek');
      assert.match(await page.locator('#recordIssueContinueBtn').textContent(), /从头播放/);
      await page.locator('#recordIssueContinueBtn').click();
      await page.waitForFunction(() => {
        const a = window.__vrflowApp;
        return !a.recordIssue && a.pipelineActive && !a.formalStartPending
          && a.renderer.metrics.frameUploads > 0 && a.dom.video.currentTime < 2;
      });
      const started = await page.evaluate(async () => {
        const a = window.__vrflowApp;
        const time = a.dom.video.currentTime;
        const yaw = a.state.yaw;
        const eligible = a.canSaveCurrent();
        await a.goHome();
        const record = await a.store.latestRecord();
        return { time, yaw, eligible, stored: record.position, storedYaw: record.config.yaw };
      });
      assert.ok(started.time < 2, JSON.stringify(started));
      assert.equal(started.yaw, 35);
      assert.equal(started.eligible, true);
      assert.ok(started.stored < 2, JSON.stringify(started));
      assert.equal(started.storedYaw, 35);
    });
  });

test('Wake Lock denial does not retry in a loop and a later clip can acquire a lock', { timeout: 60000 }, async () => {
  const initScripts = [() => {
    window.__wakeMode = 'deny';
    window.__wakeRequests = 0;
    window.__wakeReleases = 0;
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request: async () => {
          window.__wakeRequests += 1;
          if (window.__wakeMode === 'deny') throw new DOMException('denied', 'NotAllowedError');
          return Object.assign(new EventTarget(), {
            release: async () => { window.__wakeReleases += 1; },
          });
        },
      },
    });
  }];
  await withPage({ viewport: { width: 640, height: 360 }, initScripts }, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs.mp4'));
    await page.waitForTimeout(600);
    const denied = await page.evaluate(() => ({
      requests: window.__wakeRequests,
      holding: Boolean(window.__vrflowApp.wakeLock),
      pending: window.__vrflowApp.wakeLockRequestPending,
    }));
    await page.waitForTimeout(600);
    const stable = await page.evaluate(() => window.__wakeRequests);
    assert.equal(stable, denied.requests, 'denied requests must not be polled');
    assert.ok(denied.requests <= 2, JSON.stringify(denied));
    assert.equal(denied.holding, false);
    assert.equal(denied.pending, false);

    await page.evaluate(() => { window.__wakeMode = 'allow'; });
    await page.setInputFiles('#fileInput', fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => window.__vrflowApp.pipelineActive && window.__vrflowApp.media.playing);
    await page.waitForFunction(() => Boolean(window.__vrflowApp.wakeLock));
    const allowed = await page.evaluate(() => ({
      requests: window.__wakeRequests,
      holding: Boolean(window.__vrflowApp.wakeLock),
      pending: window.__vrflowApp.wakeLockRequestPending,
    }));
    assert.ok(allowed.requests > denied.requests, JSON.stringify(allowed));
    assert.equal(allowed.holding, true);
    assert.equal(allowed.pending, false);
  });
});

test('rVFC reports real callback rate even when the optional quality counter stays at zero', { timeout: 60000 }, async () => {
  await withPage({ viewport: { width: 640, height: 360 } }, async ({ page }) => {
    await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(() => {
      const a = window.__vrflowApp;
      return a.media.playing && a.scheduler.hasRVFC && a.renderer.metrics.frameUploads > 2;
    });
    await page.evaluate(() => {
      const a = window.__vrflowApp;
      a.stopStatsLoop();
      a.dom.video.getVideoPlaybackQuality = () => ({ totalVideoFrames: 0, droppedVideoFrames: 0 });
      a.resetMetricsSample();
    });
    await page.waitForTimeout(1100);
    const result = await page.evaluate(() => {
      const a = window.__vrflowApp;
      a.sampleStats();
      return {
        reported: a.stats.videoFps,
        estimated: a.stats.videoFpsEstimated,
        uploads: a.stats.uploadsPerSecond,
        deliveries: a.videoFrameDeliveries,
      };
    });
    assert.ok(result.uploads > 2 && result.deliveries > 2, JSON.stringify(result));
    assert.ok(result.reported > 1.5, JSON.stringify(result));
    assert.equal(result.estimated, false);
  });
});

test('Fallback FPS subtracts drops, tolerates zero drops, and labels reset/stalled counters as estimates',
  { timeout: 60000 }, async () => {
    const initScripts = [() => {
      for (const key of ['requestVideoFrameCallback', 'cancelVideoFrameCallback']) {
        Object.defineProperty(HTMLVideoElement.prototype, key, { configurable: true, value: undefined });
      }
    }];
    await withPage({ viewport: { width: 640, height: 360 }, initScripts }, async ({ page }) => {
      await openFixture(page, fixturePath('vr180-sbs-long.mp4'));
      const result = await page.evaluate(() => {
        const a = window.__vrflowApp;
        const m = a.renderer.metrics;
        a.stopStatsLoop();
        a.state.quality = 'standard';
        const cases = {};
        const run = (name, {
          prevTotal, prevDropped, total, dropped, delivery = 60, qualityAvailable = true,
        }) => {
          a.scheduler.frameRateEstimated = false;
          a.readVideoQuality = qualityAvailable
            ? () => ({ totalVideoFrames: total, droppedVideoFrames: dropped })
            : () => null;
          a.statsPrev = {
            time: performance.now() - 1000,
            frames: 0,
            uploads: 0,
            deliveries: 0,
            dropped: prevDropped,
            total: prevTotal,
          };
          m.framesRendered = 60;
          m.frameUploads = 60;
          a.videoFrameDeliveries = delivery;
          a.sampleStats();
          cases[name] = {
            videoFps: a.stats.videoFps,
            uploads: a.stats.uploadsPerSecond,
            estimated: a.stats.videoFpsEstimated,
            droppedDelta: a.stats.droppedDelta,
          };
        };
        run('zeroDrops', { prevTotal: 100, prevDropped: 0, total: 130, dropped: 0 });
        run('partialDrops', { prevTotal: 100, prevDropped: 0, total: 130, dropped: 18 });
        run('counterReset', { prevTotal: 100, prevDropped: 10, total: 40, dropped: 5 });
        run('counterStalled', { prevTotal: 100, prevDropped: 0, total: 100, dropped: 0 });
        run('apiUnavailable', {
          prevTotal: 100, prevDropped: 0, total: 100, dropped: 0, qualityAvailable: false,
        });
        return cases;
      });
      assert.ok(result.zeroDrops.videoFps > 25 && result.zeroDrops.videoFps <= 32,
        JSON.stringify(result.zeroDrops));
      assert.equal(result.zeroDrops.estimated, false);
      assert.ok(result.partialDrops.videoFps > 10 && result.partialDrops.videoFps <= 13.1,
        JSON.stringify(result.partialDrops));
      assert.equal(result.partialDrops.estimated, false);
      assert.ok(result.partialDrops.uploads > 50, JSON.stringify(result.partialDrops));
      assert.equal(result.counterReset.estimated, true);
      assert.equal(result.counterStalled.estimated, true);
      assert.equal(result.apiUnavailable.estimated, true);
      assert.ok(result.counterReset.videoFps > 50 && result.counterStalled.videoFps > 50,
        JSON.stringify(result));
      assert.ok(result.apiUnavailable.videoFps > 50, JSON.stringify(result.apiUnavailable));
    });
  });
