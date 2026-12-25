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

// Save alongside package.json. Run: node --test VRFlow-review-3.test.mjs
// Regression probes for 4f60797. Each assertion expects corrected behavior.
test('N. After interrupted preplay, metadata-only loading allows another play attempt',async()=>{
  await inBrowser(async(p,load)=>{
    await p.evaluate(()=>{
      const a=window.__vrflowApp,v=a.dom.video;
      const real=v.play.bind(v);
      const rs=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'readyState').get;
      window.calls=0;
      // Model metadata-only preload until the next play request. The first
      // request is pending, not rejected for missing permission.
      Object.defineProperty(v,'readyState',{configurable:true,get(){return Math.min(1,rs.call(v))}});
      v.play=function(){
        if(++window.calls===1){
          return new Promise((resolve,reject)=>{
            const pause=v.pause.bind(v);
            // A slow first request would finish on its own unless interrupted.
            const timer=setTimeout(()=>{
              v.pause=pause;
              delete v.readyState;
              real().then(()=>{v.dispatchEvent(new Event('canplay'));resolve()},reject);
            },900);
            v.pause=()=>{clearTimeout(timer);pause();v.pause=pause;reject(new DOMException('preplay paused','AbortError'))};
          });
        }
        delete v.readyState;
        return real();
      };
    });
    await load();
    await p.waitForFunction(()=>window.__vrflowApp.pipelineReady||window.calls>1||window.__vrflowApp.media.playing);
    await p.waitForTimeout(800);
    if(await p.evaluate(()=>window.calls===1 && !window.__vrflowApp.media.playing)){
      const button=await p.isVisible('#playPrompt')?'#playPrompt':'#playBtn';
      await p.click(button);
    }
    await p.waitForTimeout(500);
    const s=await p.evaluate(()=>{
      const a=window.__vrflowApp;
      return {attempts:window.calls,loading:a.loading,ready:a.dom.video.readyState,
        paused:a.dom.video.paused,prompt:!a.dom.playPrompt.hidden,active:a.pipelineActive};
    });
    assert.ok(s.attempts>=2 || (s.active && !s.paused),JSON.stringify(s));
    await p.waitForFunction(()=>window.__vrflowApp.renderer.metrics.frameUploads>0);
  });
});

async function seedRecord(p,load,ready){
  await load(); await ready();
  const before=await p.evaluate(async()=>{
    const a=window.__vrflowApp;
    a.media.pause();
    a.setView({yaw:35},{immediate:true});
    if(!a.state.muted) a.toggleMute();
    const done=new Promise(r=>a.dom.video.addEventListener('seeked',r,{once:true}));
    a.media.seek(12);
    await done;
    await a.goHome();
    return a.store.latestRecord();
  });
  assert.ok(before.config.muted && before.config.yaw===35 && Math.abs(before.position-12)<0.05);
}

test('O. A failed resume seek should not overwrite the old position on exit',async()=>{
  await inBrowser(async(p,load,ready)=>{
    await seedRecord(p,load,ready);
    await p.evaluate(()=>{
      const v=window.__vrflowApp.dom.video;
      const descriptor=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'currentTime');
      window.rejected=0;
      Object.defineProperty(v,'currentTime',{configurable:true,get(){return descriptor.get.call(v)},
        set(t){
          if(t>10){window.rejected++;throw new DOMException('Cannot seek','InvalidStateError')}
          descriptor.set.call(v,t);
        }});
    });
    await load(); await p.waitForFunction(()=>window.rejected>0);
    await p.waitForTimeout(650);
    const s=await p.evaluate(async()=>{
      const a=window.__vrflowApp;
      const info={eligible:a.canSaveCurrent?.(),t:a.dom.video.currentTime,error:a.errorActive};
      await a.goHome();
      return {...info,stored:(await a.store.latestRecord()).position};
    });
    assert.ok(s.stored>=11.9,JSON.stringify(s));
  });
});

test('P. One transient IndexedDB read failure preserves mute and resume history',async()=>{
  await inBrowser(async(p,load,ready)=>{
    await seedRecord(p,load,ready);
    await p.evaluate(()=>{
      const a=window.__vrflowApp;
      window.audio=[];
      const get=IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get=function(...args){
        IDBObjectStore.prototype.get=get;
        window.faultInjected=true;
        throw new DOMException('temporary failure','UnknownError');
      };
      a.dom.video.addEventListener('playing',()=>{
        if(!a.dom.video.muted) window.audio.push(a.dom.video.currentTime);
      });
    });
    await load(); await p.waitForFunction(()=>window.faultInjected);
    await p.waitForTimeout(1000);
    const s=await p.evaluate(async()=>{
      const a=window.__vrflowApp;
      const before={unmutedPlaying:window.audio,eligible:a.canSaveCurrent?.(),error:a.errorActive};
      await a.goHome();
      const r=await a.store.latestRecord();
      return {...before,stored:r.position,yaw:r.config.yaw,muted:r.config.muted};
    });
    assert.ok(!s.unmutedPlaying.length && s.stored>=11.9 && s.muted && s.yaw===35,JSON.stringify(s));
  });
});

test('Q. A pending wake lock for an old clip should not prevent locking the next clip',async()=>{
  await inBrowser(async(p,load,ready)=>{
    await load(); await ready();
    await p.waitForFunction(()=>window.grant && window.__vrflowApp.media.playing);
    await p.setInputFiles('#fileInput',fixturePath('vr180-sbs-timecode.mp4'));
    await p.waitForFunction(()=>{
      const a=window.__vrflowApp;
      return a.currentFile?.name.includes('timecode') && a.pipelineActive && a.media.playing;
    });
    await p.waitForTimeout(150);
    await p.evaluate(()=>window.grant());
    await p.waitForTimeout(500);
    const s=await p.evaluate(()=>{
      const a=window.__vrflowApp;
      return {requests:window.requests,released:window.releases,held:!!a.wakeLock,playing:a.media.playing};
    });
    assert.ok(s.playing && s.released>=1 && s.held,JSON.stringify(s));
  },[()=>{
    window.requests=0;
    window.releases=0;
    Object.defineProperty(navigator,'wakeLock',{configurable:true,value:{
      request:async()=>{
        if(++window.requests===1)await new Promise(r=>window.grant=r);
        return Object.assign(new EventTarget(),{release:async()=>{window.releases++}});
      }
    }});
  }]);
});

test('R. A stale quality API must not turn real video-frame callbacks into 1 fps',async()=>{
  await inBrowser(async(p,load,ready)=>{
    await load(); await ready();
    await p.waitForFunction(()=>window.__vrflowApp.media.playing && window.__vrflowApp.renderer.metrics.frameUploads>2);
    const s=await p.evaluate(async()=>{
      const a=window.__vrflowApp,v=a.dom.video;
      if(!a.scheduler.hasRVFC)throw Error('Requires requestVideoFrameCallback');
      a.stopStatsLoop();
      let presented=0;
      const seen=()=>{presented++;v.requestVideoFrameCallback(seen)};
      v.requestVideoFrameCallback(seen);
      v.getVideoPlaybackQuality=()=>({totalVideoFrames:0,droppedVideoFrames:0});
      a.resetMetricsSample();
      const t=performance.now(), step=a.autoStep;
      for(let i=0;i<2;i++){
        await new Promise(r=>setTimeout(r,1050));
        a.sampleStats();
      }
      return {presented,seconds:(performance.now()-t)/1000,uploadsPerSecond:a.stats.uploadsPerSecond,
        reported:a.stats.videoFps,before:step,after:a.autoStep};
    });
    assert.ok(s.presented>=6 && s.uploadsPerSecond>3,'Insufficient actual frames: '+JSON.stringify(s));
    assert.ok(s.reported>1.5 || s.reported===null,JSON.stringify(s));
  });
});

test('S. Fallback must subtract dropped frames from its new-frame ceiling',async()=>{
  await inBrowser(async(p,load,ready)=>{
    await load(); await ready();
    const s=await p.evaluate(()=>{
      const a=window.__vrflowApp;
      a.stopStatsLoop();
      a.dom.video.getVideoPlaybackQuality=()=>({totalVideoFrames:130,droppedVideoFrames:18});
      a.statsPrev={time:performance.now()-1000,frames:0,uploads:0,total:100,dropped:0};
      a.renderer.metrics.framesRendered=60;
      a.renderer.metrics.frameUploads=60;
      a.scheduler.frameRateEstimated=false;
      a.sampleStats();
      return {fallback:!a.scheduler.hasRVFC,total:30,dropped:a.stats.droppedDelta,reported:a.stats.videoFps};
    });
    assert.ok(s.fallback && s.reported<=13.1,JSON.stringify(s));
  },[()=>{
    for(const key of ['requestVideoFrameCallback','cancelVideoFrameCallback']){
      Object.defineProperty(HTMLVideoElement.prototype,key,{configurable:true,value:undefined});
    }
  }]);
});
