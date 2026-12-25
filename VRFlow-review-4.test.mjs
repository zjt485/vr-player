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
async function inBrowser(run, options = {}) {
  browser ??= await launchTestBrowser();
  const {context, page} = await createTestPage(browser, url, {viewport:{width:740,height:360},...options});
  try {
    page.setDefaultTimeout(12000);
    const load = () => page.setInputFiles('#fileInput',video());
    const ready = () => page.waitForFunction(() => window.__vrflowTest.getState().pipelineActive);
    await run(page,load,ready);
  } finally { await context.close(); }
}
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

// Place beside package.json and run node --test VRFlow-review-4.test.mjs
// 1.0.3 (f5bf87d), using the synthetic clips in tests/fixtures only.
test('T. Retry should obtain a usable connection when the cached IndexedDB handle is closed',async()=>{
  await inBrowser(async(p,load,ready)=>{
    await seedRecord(p,load,ready);
    await p.evaluate(()=>{
      const a=window.__vrflowApp;
      a.store.db.close();
    });
    await load();
    await p.waitForFunction(()=>window.__vrflowApp.pipelineActive || window.__vrflowApp.recordIssue);
    if(await p.isVisible('#recordIssueDialog')){
      await p.click('#recordIssueRetryBtn');
      await p.waitForFunction(()=>window.__vrflowApp.pipelineActive || !window.__vrflowApp.recordIssue?.busy);
    }
    await p.waitForTimeout(250);
    const s=await p.evaluate(async()=>{
      const a=window.__vrflowApp;
      const fresh=new a.store.constructor();
      const rec=await fresh.getRecord(a.currentIdentity.id);
      fresh.db?.close();
      return {dialog:a.recordIssue?.kind,problem:a.store.lastError?.name,active:a.pipelineActive,
        t:a.dom.video.currentTime,muted:a.dom.video.muted,yaw:a.state.yaw,freshPosition:rec?.position};
    });
    assert.ok(s.active && s.t>=11.9 && s.muted && s.yaw===35,JSON.stringify(s));
  });
});

test('U. Retry after an explicit restart must target 0, not the old position',async()=>{
  await inBrowser(async(p,load,ready)=>{
    await seedRecord(p,load,ready);
    await p.evaluate(()=>{
      const a=window.__vrflowApp, v=a.dom.video;
      const read=a.store.getRecord.bind(a.store);
      window.targets=[];
      a.store.getRecord=async id=>{
        const record=await read(id);
        // Leave a nonzero pre-roll, so starting from 0 requires a real seek.
        a.media.pause();
        const done=new Promise(r=>v.addEventListener('seeked',r,{once:true}));
        v.currentTime=0.2;
        await done;
        const seek=a.media.seek.bind(a.media);
        a.media.seek=t=>{
          window.targets.push(t);
          return window.targets.length<=2 ? false : seek(t);
        };
        return record;
      };
    });
    await load();
    await p.waitForFunction(()=>window.__vrflowApp.recordIssue?.kind==='seek');
    await p.click('#recordIssueContinueBtn');
    await p.waitForFunction(()=>window.__vrflowApp.recordIssue?.startAt===0);
    await p.click('#recordIssueRetryBtn');
    await ready();
    const s=await p.evaluate(()=>({targets:window.targets,t:window.__vrflowApp.dom.video.currentTime}));
    assert.ok(s.targets[2]===0 && s.t<2,JSON.stringify(s));
  });
});

test('V. First-frame recovery stays reachable when its timer fires in the background',async()=>{
  await inBrowser(async(p,load)=>{
    await p.evaluate(()=>{
      const a=window.__vrflowApp,v=a.dom.video;
      const get=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'readyState').get;
      const play=v.play.bind(v);
      window.attempts=0;
      Object.defineProperty(v,'readyState',{configurable:true,get(){return Math.min(1,get.call(v))}});
      v.play=()=>{
        if(++window.attempts<=2)return new Promise(()=>{});
        delete v.readyState;
        return play();
      };
      window.setHidden=flag=>{
        Object.defineProperty(document,'hidden',{configurable:true,value:flag});
        document.dispatchEvent(new Event('visibilitychange'));
      };
    });
    await load();
    await p.waitForFunction(()=>window.attempts>=2 && window.__vrflowApp.formalStartPending);
    await p.evaluate(()=>window.setHidden(true));
    await p.waitForTimeout(2250);
    await p.evaluate(()=>window.setHidden(false));
    await p.waitForTimeout(2450);
    const s=await p.evaluate(()=>{
      const a=window.__vrflowApp;
      return {attempts:window.attempts,loading:a.loading,active:a.pipelineActive,
        prompt:!a.dom.playPrompt.hidden,checkPending:a.firstFrameStallTimer!==null};
    });
    assert.ok(s.active || s.prompt,JSON.stringify(s));
    if(!s.active) await p.click('#playPrompt');
    await p.waitForFunction(()=>window.__vrflowApp.pipelineActive);
  });
});

test('W. The keep-record exit is reachable on a short landscape screen',async()=>{
  await inBrowser(async(p,load)=>{
    await p.evaluate(()=>{
      const a=window.__vrflowApp;
      a.store.getRecord=async()=>{
        throw new DOMException("Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing.",'InvalidStateError');
      };
    });
    await load();
    await p.waitForSelector('#recordIssueDialog[open]');
    await p.tap('#recordIssueRetryBtn');
    await p.waitForFunction(()=>!window.__vrflowApp.recordIssue?.busy);
    const s=await p.evaluate(()=>{
      const d=document.querySelector('#recordIssueDialog');
      const b=document.querySelector('#recordIssueHomeBtn');
      const style=getComputedStyle(d);
      const size={overflow:style.overflowY,available:d.clientHeight,content:d.scrollHeight};
      for(let parent=b.parentElement;parent;parent=parent.parentElement){
        if(['scroll','auto'].includes(getComputedStyle(parent).overflowY)) parent.scrollTop=parent.scrollHeight;
      }
      const r=b.getBoundingClientRect();
      const x=r.left+r.width/2,y=r.top+r.height/2;
      return {...size,hit:b.contains(document.elementFromPoint(x,y)),x,y};
    });
    assert.ok(s.hit,JSON.stringify(s));
    await p.touchscreen.tap(s.x,s.y);
    await p.waitForFunction(()=>!window.__vrflowApp.playerActive);
  },{viewport:{width:667,height:270},isMobile:true,hasTouch:true});
});
