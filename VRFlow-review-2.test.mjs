import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createStaticServer } from './tests/serve.mjs';
import { launchTestBrowser, createTestPage, fixturePath } from './tests/browser/helpers.mjs';

let browser, server, url;
before(async () => {
  server = createStaticServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  url = 'http://127.0.0.1:' + server.address().port + '/vr-player/';
});
after(async () => { await browser?.close(); server?.close(); });

const video = () => fixturePath('vr180-sbs-long.mp4');
async function inBrowser(run, initScripts = []) {
  browser ??= await launchTestBrowser();
  const {context, page} = await createTestPage(browser, url, {initScripts,viewport:{width:360,height:210}});
  try {
    page.setDefaultTimeout(12000);
    const load = () => page.setInputFiles('#fileInput',video());
    const ready = () => page.waitForFunction(() => window.__vrflowTest.getState().pipelineActive);
    await run(page,load,ready);
  } finally { await context.close(); }
}

// At repo root run: node --test VRFlow-review-2.test.mjs
// Baseline 81a46c9. Assertions express expected behavior after fixes.
test('I. Going home while reading a saved record must preserve it', async () => {
  await inBrowser(async (p,load,ready) => {
    await load(); await ready();
    const saved = await p.evaluate(async () => {
      const a=window.__vrflowApp;
      a.media.pause();
      a.setView({yaw:35},{immediate:true});
      const done = new Promise(r=>a.dom.video.addEventListener('seeked',r,{once:true}));
      a.media.seek(12);
      await done;
      await a.goHome();
      const before=await a.store.latestRecord();
      const get=a.store.getRecord.bind(a.store);
      a.store.getRecord=async id=>{
        const result=await get(id);
        window.blocked=true;
        await new Promise(r=>window.releaseRead=r);
        return result;
      };
      return {position:before.position,yaw:before.config.yaw,muted:before.config.muted};
    });
    assert.ok(Math.abs(saved.position-12)<0.2 && saved.yaw===35,JSON.stringify(saved));
    await load(); await p.waitForFunction(()=>window.blocked);
    await p.locator("#backBtn").click();
    await p.waitForFunction(()=>!window.__vrflowApp.playerActive);
    const after=await p.evaluate(async()=>{
      const a=window.__vrflowApp;
      window.releaseRead();
      const record=await a.store.latestRecord();
      return {position:record.position,yaw:record.config.yaw,muted:record.config.muted};
    });
    assert.deepEqual(after,saved);
  });
});
test('J. Slow storage must not skip the first seconds of a new file',async()=>{
  await inBrowser(async(p,load,ready)=>{
    await p.evaluate(()=>{
      const a=window.__vrflowApp;
      const get=a.store.getRecord.bind(a.store);
      a.store.getRecord=async id=>{
        const record=await get(id);
        await new Promise(r=>setTimeout(r,1800));
        return record;
      };
      const original=a.renderer.uploadVideo.bind(a.renderer);
      a.renderer.uploadVideo=(v,...args)=>{
        const t=v.currentTime;
        const result=original(v,...args);
        if(result.uploaded && window.firstUpload===undefined) window.firstUpload=t;
        return result;
      };
    });
    await load();
    await p.waitForFunction(()=>window.firstUpload!==undefined);
    const time=await p.evaluate(()=>window.firstUpload);
    assert.ok(time<0.5,'First upload at '+time+' s');
  });
});
test('K. Persistent GL errors after a successful first upload stop playback',async()=>{
  await inBrowser(async(p,load,ready)=>{
    await load(); await ready();
    await p.waitForFunction(()=>window.__vrflowApp.renderer.metrics.frameUploads>=2);
    const result=await p.evaluate(async()=>{
      const a=window.__vrflowApp,r=a.renderer,g=r.gl;
      const upload=g.texSubImage2D.bind(g), n=r.metrics.frameUploads;
      if(g.getError()!==g.NO_ERROR) throw Error('GL error before injection');
      let calls=0;
      g.texSubImage2D=(...args)=>{
        // Deliberately exceed the allocated texture by one column.
        calls++; args[2]=1; return upload(...args);
      };
      await new Promise(resolve=>setTimeout(resolve,2500));
      return {calls,credited:r.metrics.frameUploads-n,errorCode:g.getError(),
        paused:a.dom.video.paused,active:a.pipelineActive,error:a.errorActive};
    });
    assert.ok(result.calls>=1 && result.error && result.paused && !result.active,JSON.stringify(result));
  });
});
test('L. A fatal upload failure releases the screen wake lock',async()=>{
  await inBrowser(async(p,load,ready)=>{
    await load(); await ready();
    await p.waitForFunction(()=>window.__vrflowApp.wakeLock && window.__vrflowApp.renderer.metrics.frameUploads>=2);
    await p.evaluate(()=>{
      window.__vrflowApp.renderer.gl.texSubImage2D=()=>{throw Error('test upload failure')};
    });
    await p.waitForFunction(()=>window.__vrflowApp.errorActive);
    await p.waitForTimeout(250);
    const result=await p.evaluate(()=>{
      const a=window.__vrflowApp;
      return {released:window.released,holding:!!a.wakeLock,paused:a.dom.video.paused,error:a.errorKind};
    });
    assert.ok(result.released && !result.holding && result.paused,JSON.stringify(result));
  },[()=>{
    window.released=false;
    Object.defineProperty(navigator,'wakeLock',{configurable:true,value:{
      request: async()=>Object.assign(new EventTarget(),{release:async()=>{window.released=true}})
    }});
  }]);
});
test('M. Fallback video FPS should not count reuploads of identical frames',async()=>{
  await inBrowser(async(p,load,ready)=>{
    await load(); await ready();
    const result=await p.evaluate(async()=>{
      const a=window.__vrflowApp,v=a.dom.video;
      v.playbackRate=0.5;
      await new Promise(r=>setTimeout(r,350));
      a.stopStatsLoop();
      a.resetMetricsSample();
      const start=a.statsPrev.time, startFrames=v.getVideoPlaybackQuality().totalVideoFrames;
      const n=a.renderer.metrics.frameUploads;
      await new Promise(r=>setTimeout(r,2200));
      a.sampleStats();
      const seconds=(a.statsPrev.time-start)/1000;
      const total=v.getVideoPlaybackQuality().totalVideoFrames-startFrames;
      return {total,uploads:a.renderer.metrics.frameUploads-n,reported:a.stats.videoFps,
        totalPerSecond:total/seconds,seconds,rvfc:a.scheduler.hasRVFC};
    });
    assert.equal(result.rvfc,false);
    assert.ok(result.total>0 && result.reported<=result.totalPerSecond+2,JSON.stringify(result));
  },[()=>{
    for(const key of ['requestVideoFrameCallback','cancelVideoFrameCallback']){
      Object.defineProperty(HTMLVideoElement.prototype,key,{configurable:true,value:undefined});
    }
  }]);
});
