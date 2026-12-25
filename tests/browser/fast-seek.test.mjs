import test from 'node:test';
import assert from 'node:assert/strict';
import { createStaticServer } from '../serve.mjs';
import { createTestPage, launchTestBrowser, fixturePath, openFixture } from './helpers.mjs';

test('slider modes, local thumbnails, single seek, and cache disposal', {timeout:90000}, async () => {
  const server = createStaticServer();
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await launchTestBrowser();
    const base = `http://127.0.0.1:${server.address().port}/vr-player/`;
    const {page, pageErrors, requests} = await createTestPage(browser, base, {
      viewport:{width:932,height:430},isMobile:true,hasTouch:true
    });
    await openFixture(page,fixturePath('vr180-sbs-long.mp4'));
    await page.waitForFunction(()=>window.__vrflowApp.probe && !window.__vrflowApp.formalStartPending);
    const result = await page.evaluate(async () => {
      const a=window.__vrflowApp, d=a.dom;
      a.media.pause();
      // Exercise the sampling path on a decoded frame, including overloaded fallback.
      a.scrubFrames.clear();
      a.nextPreviewAt=0;
      const oldCost=a.renderer.metrics.uploadMsEma;
      const playing=Object.getOwnPropertyDescriptor(a.media,'playing');
      Object.defineProperty(a.media,'playing',{configurable:true,value:true});
      a.renderer.metrics.uploadMsEma=100;
      a.rememberScrubFrame(5000,0);
      const skipped=a.scrubFrames.size===0;
      a.renderer.metrics.uploadMsEma=1;
      a.renderNow();
      const stamp=d.video.currentTime;
      a.rememberScrubFrame(10000,stamp);
      delete a.media.playing;
      if(playing)Object.defineProperty(a.media,'playing',playing);
      a.renderer.metrics.uploadMsEma=oldCost;
      const drag = time => {
        d.seekBar.value=String(time);
        d.seekBar.dispatchEvent(new Event('input',{bubbles:true}));
      };
      const choose = mode => {
        d.seekMode.value=mode;
        d.seekMode.dispatchEvent(new Event('change',{bubbles:true}));
      };
      const attempted=[];
      const original=a.media.seek.bind(a.media);
      a.media.seek=(t,opts)=>{attempted.push(t);return original(t,opts)};
      choose('fast');
      d.seekBar.dispatchEvent(new PointerEvent('pointerdown',{pointerId:4,isPrimary:true,button:0}));
      drag(stamp);
      const preview=!d.scrubPreview.hidden && !d.scrubPreview.querySelector('canvas').hidden;
      drag(22.87);
      const timeOnly=d.scrubPreview.querySelector('canvas').hidden && !d.scrubPreview.hidden;
      const end = () => new Promise(r=>d.video.addEventListener('seeked',r,{once:true}));
      const first=end();
      window.dispatchEvent(new PointerEvent('pointerup',{pointerId:4}));
      const label=d.bufferingText.textContent;
      await first;
      choose('exact');
      const second=end();
      a.seekFromSlider(7.88);
      await second;
      choose('fast');
      a.applyConfigPatch({abEnabled:true,abA:2,abB:15});
      const third=end();
      a.seekFromSlider(8.85);
      await third;
      const hidden=d.scrubPreview.hidden;
      await a.goHome();
      const saved=await a.store.latestRecord();
      return {keys:a.scrubFrames.size,attempted,preview,timeOnly,hidden,skipped,label,mode:saved.config.seekMode};
    });
    assert.deepEqual(result, {keys:0,attempted:[23.001,7.88,8.85],preview:true,timeOnly:true,
      hidden:true,skipped:true,label:'正在定位画面…',mode:'fast'});
    assert.deepEqual(pageErrors,[]);
    assert.ok(requests.every(r=>r.method==='GET'));
  } finally {
    if(browser)await browser.close();
    server.close();
  }
});
