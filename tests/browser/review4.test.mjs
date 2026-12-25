import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createStaticServer } from '../serve.mjs';
import { createTestPage, fixturePath, launchTestBrowser } from './helpers.mjs';

let server;
let browser;
let baseUrl;

const longClip = () => fixturePath('vr180-sbs-long.mp4');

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

async function seedRecord(page, { muted = true, yaw = 35 } = {}) {
  await page.setInputFiles('#fileInput', longClip());
  await page.waitForFunction(() => window.__vrflowApp.pipelineActive);
  const record = await page.evaluate(async ({ wantMuted, wantYaw }) => {
    const a = window.__vrflowApp;
    a.media.pause();
    a.setView({ yaw: wantYaw }, { immediate: true });
    if (a.state.muted !== wantMuted) a.toggleMute();
    const done = new Promise((resolve) => a.dom.video.addEventListener('seeked', resolve, { once: true }));
    a.media.seek(12);
    await done;
    await a.goHome();
    const latest = await a.store.latestRecord();
    return { position: latest.position, yaw: latest.config.yaw, muted: latest.config.muted };
  }, { wantMuted: muted, wantYaw: yaw });
  assert.ok(record.muted === muted && record.yaw === yaw && Math.abs(record.position - 12) < 0.05,
    JSON.stringify(record));
  return record;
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

test('T. Retry after a cached IndexedDB connection was closed opens a fresh connection', { timeout: 60000 }, async () => {
  await withPage({ viewport: { width: 740, height: 360 } }, async ({ page }) => {
    await seedRecord(page);
    await page.evaluate(() => {
      const a = window.__vrflowApp;
      a.store.db.close();
      // Another healthy connection must not be cleared by the failed read.
      window.__healthyStore = new a.store.constructor();
    });
    assert.equal(await page.evaluate(async () => Boolean(await window.__healthyStore.open())), true);

    await page.setInputFiles('#fileInput', longClip());
    await page.waitForFunction(() => window.__vrflowApp.pipelineActive || window.__vrflowApp.recordIssue);
    if (await page.isVisible('#recordIssueDialog')) {
      assert.equal(await page.evaluate(() => window.__vrflowApp.recordIssue?.kind), 'read');
      await page.locator('#recordIssueRetryBtn').click();
      await page.waitForFunction(() => window.__vrflowApp.pipelineActive
        || !window.__vrflowApp.recordIssue?.busy);
    }
    await page.waitForTimeout(250);
    const s = await page.evaluate(async () => {
      const a = window.__vrflowApp;
      const fresh = new a.store.constructor();
      const record = await fresh.getRecord(a.currentIdentity.id);
      fresh.db?.close();
      const healthy = window.__healthyStore;
      const healthyRecord = await healthy.getRecord(a.currentIdentity.id);
      const healthyStillOpen = Boolean(healthy.db);
      healthy.db?.close();
      return {
        dialog: a.recordIssue?.kind ?? null,
        problem: a.store.lastError?.name ?? null,
        active: a.pipelineActive,
        t: a.dom.video.currentTime,
        muted: a.dom.video.muted,
        yaw: a.state.yaw,
        cachedOpen: Boolean(a.store.db),
        freshPosition: record?.position ?? null,
        healthyPosition: healthyRecord?.position ?? null,
        healthyStillOpen,
      };
    });
    assert.ok(s.active && s.t >= 11.9 && s.muted && s.yaw === 35, JSON.stringify(s));
    assert.equal(s.dialog, null);
    assert.equal(s.problem, null);
    assert.equal(s.cachedOpen, true);
    assert.ok(s.freshPosition >= 11.9, JSON.stringify(s));
    assert.ok(s.healthyPosition >= 11.9 && s.healthyStillOpen, JSON.stringify(s));
  });
});

test('U. Retry after an explicit from-start seek failure keeps targeting zero', { timeout: 60000 }, async () => {
  await withPage({ viewport: { width: 740, height: 360 } }, async ({ page }) => {
    await seedRecord(page);
    await page.evaluate(() => {
      const a = window.__vrflowApp;
      const v = a.dom.video;
      const read = a.store.getRecord.bind(a.store);
      window.__seekTargets = [];
      a.store.getRecord = async (id) => {
        const record = await read(id);
        // Leave a nonzero pre-roll, so starting from 0 requires a real seek.
        a.media.pause();
        const done = new Promise((resolve) => v.addEventListener('seeked', resolve, { once: true }));
        v.currentTime = 0.2;
        await done;
        const seek = a.media.seek.bind(a.media);
        a.media.seek = (t) => {
          window.__seekTargets.push(t);
          return window.__seekTargets.length <= 2 ? false : seek(t);
        };
        return record;
      };
    });
    await page.setInputFiles('#fileInput', longClip());
    await page.waitForFunction(() => window.__vrflowApp.recordIssue?.kind === 'seek');
    await page.locator('#recordIssueContinueBtn').click();
    await page.waitForFunction(() => {
      const a = window.__vrflowApp;
      return a.recordIssue?.kind === 'seek' && a.recordIssue.startAt === 0
        && a.recordIssue.explicitRestart === true;
    });
    const afterContinue = await page.evaluate(() => ({
      targets: [...window.__seekTargets],
      startAt: window.__vrflowApp.recordIssue.startAt,
      explicitRestart: window.__vrflowApp.recordIssue.explicitRestart,
    }));
    assert.ok(afterContinue.targets[0] > 11.9 && afterContinue.targets[0] < 12.2,
      JSON.stringify(afterContinue));
    assert.deepEqual(afterContinue.targets.slice(1), [0], JSON.stringify(afterContinue));

    await page.locator('#recordIssueRetryBtn').click();
    await page.waitForFunction(() => {
      const a = window.__vrflowApp;
      return a.pipelineActive && !a.recordIssue && a.renderer.metrics.frameUploads > 0;
    });
    const s = await page.evaluate(() => ({
      targets: [...window.__seekTargets],
      t: window.__vrflowApp.dom.video.currentTime,
      muted: window.__vrflowApp.dom.video.muted,
      yaw: window.__vrflowApp.state.yaw,
    }));
    assert.equal(s.targets.length, 3, JSON.stringify(s));
    assert.equal(s.targets[2], 0, JSON.stringify(s));
    assert.ok(s.t < 2, JSON.stringify(s));
    assert.equal(s.muted, true);
    assert.equal(s.yaw, 35);
  });
});

async function installStalledFirstFrame(page) {
  await page.evaluate(() => {
    const a = window.__vrflowApp;
    const v = a.dom.video;
    const get = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'readyState').get;
    const play = v.play.bind(v);
    window.__attempts = 0;
    Object.defineProperty(v, 'readyState', { configurable: true, get() { return Math.min(1, get.call(v)); } });
    v.play = () => {
      window.__attempts += 1;
      // The first pre-roll and the first decode request stay pending.
      if (window.__attempts <= 2) return new Promise(() => {});
      delete v.readyState;
      return play();
    };
    window.__setHidden = (flag) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: flag });
      document.dispatchEvent(new Event('visibilitychange'));
    };
  });
}

test('V. First-frame stall check is re-armed after the page returns from the background', { timeout: 60000 }, async () => {
  await withPage({ viewport: { width: 740, height: 360 } }, async ({ page }) => {
    await installStalledFirstFrame(page);
    await page.setInputFiles('#fileInput', longClip());
    await page.waitForFunction(() => window.__attempts >= 2 && window.__vrflowApp.formalStartPending);

    await page.evaluate(() => window.__setHidden(true));
    await page.waitForTimeout(2250);
    const hidden = await page.evaluate(() => {
      const a = window.__vrflowApp;
      return { stalled: a.firstFrameStalled, timer: a.firstFrameStallTimer };
    });
    assert.equal(hidden.stalled, false, 'a hidden page must not show the retry prompt');
    assert.equal(hidden.timer, null);

    await page.evaluate(() => window.__setHidden(false));
    await page.waitForFunction(() => window.__vrflowApp.firstFrameStallTimer !== null, null, { timeout: 1500 });
    await page.waitForFunction(() => {
      const a = window.__vrflowApp;
      return a.pipelineActive || (a.firstFrameStalled && !a.dom.playPrompt.hidden);
    }, null, { timeout: 5000 });
    const resumed = await page.evaluate(() => {
      const a = window.__vrflowApp;
      return { attempts: window.__attempts, loading: a.loading, active: a.pipelineActive,
        prompt: !a.dom.playPrompt.hidden, checkPending: a.firstFrameStallTimer !== null };
    });
    assert.ok(resumed.active || resumed.prompt, JSON.stringify(resumed));
    if (!resumed.active) await page.click('#playPrompt');
    await page.waitForFunction(() => {
      const a = window.__vrflowApp;
      return a.pipelineActive && a.renderer.metrics.frameUploads > 0;
    }, null, { timeout: 12000 });
  });
});

test('V2. Returning from the background does not re-arm the stall check after a user pause', { timeout: 60000 }, async () => {
  await withPage({ viewport: { width: 740, height: 360 } }, async ({ page }) => {
    await page.evaluate(() => {
      const a = window.__vrflowApp;
      const v = a.dom.video;
      const get = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'readyState').get;
      // The real media element can play, but the app only sees metadata, so the
      // first frame is never uploaded and formalStartPending stays true.
      Object.defineProperty(v, 'readyState', { configurable: true, get() { return Math.min(1, get.call(v)); } });
      window.__setHidden = (flag) => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: flag });
        document.dispatchEvent(new Event('visibilitychange'));
      };
    });
    await page.setInputFiles('#fileInput', longClip());
    await page.waitForFunction(() => {
      const a = window.__vrflowApp;
      if (!(a.formalStartPending && a.media.playing)) return false;
      // Pause while the first frame is still pending, inside the same task that
      // observes playback, so the 1.8 s stall timer cannot fire first.
      a.togglePlayback();
      return true;
    });
    assert.equal(await page.evaluate(() => window.__vrflowApp.userPausedBeforeStart), true);
    await page.waitForFunction(() => window.__vrflowApp.dom.video.paused);

    await page.evaluate(() => window.__setHidden(true));
    await page.waitForTimeout(2250);
    await page.evaluate(() => window.__setHidden(false));
    await page.waitForTimeout(2450);
    const s = await page.evaluate(() => {
      const a = window.__vrflowApp;
      return { userPausedBeforeStart: a.userPausedBeforeStart, stalled: a.firstFrameStalled,
        timer: a.firstFrameStallTimer, prompt: !a.dom.playPrompt.hidden, active: a.pipelineActive };
    });
    assert.equal(s.userPausedBeforeStart, true, JSON.stringify(s));
    assert.equal(s.stalled, false, JSON.stringify(s));
    assert.equal(s.timer, null, JSON.stringify(s));
    assert.equal(s.prompt, false, JSON.stringify(s));
  });
});

test('W. Record-issue exit is reachable on a short landscape touch viewport and keeps the record', { timeout: 60000 }, async () => {
  await withPage({ viewport: { width: 667, height: 270 }, isMobile: true, hasTouch: true }, async ({ page }) => {
    await seedRecord(page);
    await page.evaluate(() => {
      const a = window.__vrflowApp;
      a.store.getRecord = async () => {
        throw new DOMException("Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing.",
          'InvalidStateError');
      };
    });
    await page.setInputFiles('#fileInput', longClip());
    await page.waitForSelector('#recordIssueDialog[open]');
    await page.tap('#recordIssueRetryBtn');
    await page.waitForFunction(() => !window.__vrflowApp.recordIssue?.busy);

    const s = await page.evaluate(() => {
      const d = document.querySelector('#recordIssueDialog');
      const b = document.querySelector('#recordIssueHomeBtn');
      const style = getComputedStyle(d);
      const size = { overflow: style.overflowY, available: d.clientHeight, content: d.scrollHeight };
      for (let parent = b.parentElement; parent; parent = parent.parentElement) {
        if (['scroll', 'auto'].includes(getComputedStyle(parent).overflowY)) parent.scrollTop = parent.scrollHeight;
      }
      const r = b.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      return { ...size, hit: b.contains(document.elementFromPoint(x, y)), x, y };
    });
    assert.equal(s.overflow, 'auto', JSON.stringify(s));
    assert.ok(s.content > s.available, JSON.stringify(s));
    assert.ok(s.hit, JSON.stringify(s));

    await page.touchscreen.tap(s.x, s.y);
    await page.waitForFunction(() => !window.__vrflowApp.playerActive);
    const after = await page.evaluate(async () => {
      const a = window.__vrflowApp;
      const record = await a.store.latestRecord();
      return { position: record?.position ?? null, yaw: record?.config.yaw ?? null,
        muted: record?.config.muted ?? null, dialog: document.querySelector('#recordIssueDialog').open };
    });
    assert.ok(after.position >= 11.9 && after.yaw === 35 && after.muted === true, JSON.stringify(after));
    assert.equal(after.dialog, false);
  });
});
