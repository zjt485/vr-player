// Place at the vr-player repository root. Run: node --test VRFlow-review.test.mjs
// Focused regression tests for 9f5f8cd. Tests expect the corrected behavior.
// No actual 8K allocation or device-specific Safari behavior is assumed.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createStaticServer } from './tests/serve.mjs';
import { launchTestBrowser, createTestPage, fixturePath } from './tests/browser/helpers.mjs';
import { computeSourceUv } from './js/projection.js';
import { DEFAULT_STATE } from './js/config.js';

let browser, server, url;
before(async () => {
  server = createStaticServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  url = 'http://127.0.0.1:' + server.address().port + '/vr-player/';
});
after(async () => { await browser?.close(); server?.close(); });

const video = () => fixturePath('vr180-sbs-long.mp4');
async function inBrowser(run) {
  browser ??= await launchTestBrowser();
  const {context, page} = await createTestPage(browser, url, {viewport:{width:640,height:360}});
  try {
    page.setDefaultTimeout(12000);
    const load = () => page.setInputFiles('#fileInput',video());
    const ready = () => page.waitForFunction(() => window.__vrflowTest.getState().pipelineActive);
    await run(page,load,ready);
  } finally { await context.close(); }
}

test('A. A saved mute choice applies from the first playing event', async () => {
  await inBrowser(async (p,load,ready) => {
    await load(); await ready();
    await p.evaluate(async () => {
      const a = window.__vrflowApp;
      a.media.pause();
      if (!a.state.muted) a.toggleMute();
      await a.goHome();
      const get = a.store.getRecord.bind(a.store);
      a.store.getRecord = async id => {
        const record = await get(id);
        if (!record?.config.muted) throw new Error('Failed to seed mute preference');
        await new Promise(r => setTimeout(r,800));
        return record;
      };
      window.unmutedTimes = [];
      for (const type of ['playing','timeupdate']) a.dom.video.addEventListener(type, () => {
        if (!a.dom.video.paused && !a.dom.video.muted) window.unmutedTimes.push(a.dom.video.currentTime);
      });
    });
    await load(); await ready();
    await p.waitForFunction(() => window.__vrflowApp.state.muted || window.unmutedTimes.length);
    assert.deepEqual(await p.evaluate(() => window.unmutedTimes),[]);
  });
});

test('B. Autoplay rejected with only metadata available allows a manual retry', async () => {
  await inBrowser(async (p,load) => {
    await p.evaluate(() => {
      const v = document.querySelector('video');
      const realPlay = v.play.bind(v);
      const get = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'readyState').get;
      Object.defineProperty(v,'readyState',{configurable:true,get(){return Math.min(1,get.call(v))}});
      window.playAttempts = 0;
      v.play = function () {
        if (++window.playAttempts===1) return Promise.reject(new DOMException('Need gesture','NotAllowedError'));
        delete v.readyState;
        return realPlay();
      };
    });
    await load();
    await p.waitForFunction(() => window.playAttempts && document.querySelector('video').readyState===1);
    await p.waitForTimeout(400);
    const button = await p.isVisible('#playPrompt') ? '#playPrompt' : '#playBtn';
    await p.click(button);
    assert.ok(await p.evaluate(() => window.playAttempts >= 2),'No second play() call');
    await p.waitForFunction(() => window.__vrflowTest.getState().metrics.frameUploads>0);
  });
});

test('C. Persistent WebGL allocation failure stops playback and gives an actionable error',async () => {
  await inBrowser(async (p,load) => {
    await p.evaluate(async () => {
      const app=window.__vrflowApp;
      await app.renderer.readyPromise;
      const gl=app.renderer.gl;
      const realGet=gl.getError.bind(gl);
      let flag=false;
      window.allocations=0;
      gl.texImage2D=()=>{flag=true;window.allocations++};
      gl.getError=()=>{if(flag){flag=false;return gl.OUT_OF_MEMORY} return realGet()};
    });
    await load();
    await p.waitForFunction(()=>window.allocations>0);
    await p.waitForFunction(()=>window.allocations>5 || window.__vrflowTest.getState().errorActive);
    const result=await p.evaluate(()=>{
      const s=window.__vrflowTest.getState();
      return {attempts:window.allocations,paused:s.video.paused,error:s.errorActive,running:s.pipelineActive};
    });
    assert.ok(result.error && result.paused && !result.running && result.attempts<=5,JSON.stringify(result));
  });
});

test('D. Cylindrical projection preserves the shape of near-axis objects', () => {
  for (const hfov of [90,110,130]) {
    const config={...DEFAULT_STATE,projection:'vr180',layout:'sbs-lr',aspect:16/9,
      sourceWidth:7680,sourceHeight:3840,viewMode:'cylindrical',hfov};
    const du=computeSourceUv(2/1920,0,config).eyeU-0.5;
    const dv=0.5-computeSourceUv(0,2/1080,config).eyeV;
    assert.ok(Math.abs(dv/du-1)<0.005,'hfov '+hfov+' center W/H '+dv/du);
  }
});

test('E. Icons actually switch in the rendered DOM', async () => {
  await inBrowser(async (p,load,ready) => {
    await load();await ready();
    await p.waitForFunction(()=>!document.querySelector('video').paused);
    const visible=()=>p.evaluate(()=>[...document.querySelectorAll('#playBtn svg,#muteBtn svg,#fullscreenBtn svg')]
      .filter(el=>getComputedStyle(el).display!=='none').map(el=>el.id));
    const playing=await visible();
    await p.evaluate(()=>{const a=window.__vrflowApp;a.media.pause();a.toggleMute();a.enterPseudoFullscreen()});
    await p.waitForFunction(()=>document.querySelector('#playBtn').getAttribute('aria-label')==='播放');
    assert.deepEqual([playing,await visible()],[['pauseIcon','volumeIcon','fullscreenIcon'],['playIcon','muteIcon','exitFullscreenIcon']]);
  });
});

test('F. Seek thumb follows playback after drag release even if still focused',async()=>{
  await inBrowser(async (p,load,ready)=>{
    await load();await ready();
    await p.evaluate(()=>{
      const bar=document.querySelector('#seekBar');
      bar.focus();bar.value='5';
      bar.dispatchEvent(new Event('input',{bubbles:true}));
      bar.dispatchEvent(new Event('change',{bubbles:true}));
    });
    await p.waitForFunction(()=>document.querySelector('video').currentTime>6.3);
    const [thumb,time]=await p.evaluate(()=>[+document.querySelector('#seekBar').value,document.querySelector('video').currentTime]);
    assert.ok(Math.abs(thumb-time)<0.8,JSON.stringify({thumb,time}));
  });
});

test('G. Flat rectilinear view zooms in when horizontal FOV narrows',()=>{
  const sample=hfov=>computeSourceUv(0.5,0.25,{...DEFAULT_STATE,projection:'flat',layout:'mono',hfov,
    sourceWidth:1920,sourceHeight:1080,aspect:16/9}).u;
  assert.ok(sample(40)<sample(90)-0.01,JSON.stringify([sample(40),sample(90)]));
});

test('H. Repainting a stalled video during a drag must not trigger a quality increase',async()=>{
  await inBrowser(async (p,load,ready)=>{
    await load();await ready();
    const result=await p.evaluate(()=>{
      const a=window.__vrflowApp;
      a.setQualityMode('auto');
      a.probe={fps:30};
      a.readVideoQuality=()=>({droppedVideoFrames:0,totalVideoFrames:150});
      const m=a.renderer.metrics;
      const before=a.autoStep;
      // Five hypothetical one-second windows. Only 10 new video frames/s,
      // 50 additional camera draws/s. No decoder drops reported.
      for(let i=0;i<5;i++){
        a.statsPrev={time:performance.now()-1000,frames:m.framesRendered,uploads:m.frameUploads,dropped:0,total:140};
        m.framesRendered+=60;
        m.frameUploads+=10;
        m.uploadMsEma=0.4;
        m.renderMsEma=0.2;
        a.sampleStats();
      }
      return {before,after:a.autoStep,draws:a.stats.fps,uploads:a.stats.uploadsPerSecond};
    });
    assert.ok(result.after<=result.before,JSON.stringify(result));
  });
});

test('D2. Independent GLSL check using a circular 4-degree cap around the optical axis',async()=>{
  await inBrowser(async p=>{
    const result=await p.evaluate(async()=>{
      const app=window.__vrflowApp,r=app.renderer;
      await r.readyPromise;
      const gl=r.gl,n=1024,w=1280,h=720;
      const img=new Uint8Array(n*n*4), threshold=Math.cos(4*Math.PI/180);
      // Longitude/latitude in VR180. No use of the app CPU projection code.
      for(let y=0;y<n;y++)for(let x=0;x<n;x++) {
        const lat=Math.PI*(0.5-(y+0.5)/n),lon=Math.PI*((x+0.5)/n-0.5);
        const offset=4*(y*n+x);
        img[offset]=Math.cos(lat)*Math.cos(lon)>=threshold ? 255:0;
        img[offset+3]=255;
      }
      r.canvas.width=w;r.canvas.height=h;
      r.setSourceSize(n,n);
      r.createSourceTexture();
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,n,n,gl.RGBA,gl.UNSIGNED_BYTE,img);
      const pixels=new Uint8Array(4*w*h);
      return [0,1].flatMap(viewMode=>[90,130].map(fov=>{
        r.render({...app.renderParams,projection:1,layout:0,viewMode,hfov:fov*Math.PI/180});
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        let width=0,height=0;
        for(let i=0;i<w;i++) if(pixels[4*(h/2*w+i)]>=128)width++;
        for(let j=0;j<h;j++) if(pixels[4*(j*w+w/2)]>=128)height++;
        return {viewMode,fov,width,height};
      }));
    });
    assert.ok(result.every(({width,height})=>width>10 && Math.abs(width-height)<=2),JSON.stringify(result));
  });
});
