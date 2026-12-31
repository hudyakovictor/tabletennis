/* Real Chromium + WebGL smoke/regression tests, no external requests. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');
const puppeteer = require('puppeteer-core');
const chromium = process.env.CHROME_BIN ? null : require('@sparticuz/chromium');
const { appFrame } = require('./helpers.cjs');

async function shellClick(page, selector) {
  await page.waitForSelector(selector, { visible: true, timeout: 30000 });
  await page.$eval(selector, el => el.scrollIntoView({ block: 'center' }));
  await page.waitForFunction(sel => {
    const el=document.querySelector(sel), sheet=el?.closest('.sheet');
    if (!el) return false;
    const transform=sheet && getComputedStyle(sheet).transform;
    if (transform && transform!=='none' && Math.abs(new DOMMatrix(transform).m42)>1) return false;
    const r=el.getBoundingClientRect(), hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return hit && (hit===el || el.contains(hit));
  }, { timeout: 30000 }, selector);
  const r=await (await page.$(selector)).boundingBox();
  if (page.viewport().hasTouch) await page.touchscreen.tap(r.x+r.width/2,r.y+r.height/2);
  else await page.mouse.click(r.x+r.width/2,r.y+r.height/2);
}

async function horizontalInputs(page, target, offset, pointerTypes) {
  let checks = 0;
  let hardwareEnd = 0;
  const cdp = await page.createCDPSession();
  await target.evaluate(() => { const g=window.__game;g._sideTestUpdate=g.update;g.update=()=>{}; });
  try {
    for (const pointerType of pointerTypes) for (const scale of [1,.3]) {
      for (const serving of [false,true]) for (const direction of [-1,1]) {
        const point=await target.evaluate(({scale,serving})=>{
          const g=window.__game;g.cancelInput();g.setPaused(false);g.frame++;g.shotId++;
          // These frozen-clock shots are independent fixtures, not a rally with no recovery.
          g.stamina=[Stamina.fresh(),Stamina.fresh()];
          g.setState(serving?GS.SERVE_TOSS:GS.RALLY);g.server=serving?1:-1;
          g.isServeBall=serving;g.recenterT=0;g.rallyBounces=serving?[]:[1];
          g.setInspectSlowmo(scale<1);g.timeScale=scale;g.targetTimeScale=scale;
          V3.set(g.player.pos,0,PH.TABLE_Y+.28,1.78);V3.copy(g.player.prevPos,g.player.pos);
          V3.set(g.player.normal,0,0,-1);V3.zero(g.player.vel);g.padYaw=0;g.padPitch=0;
          V3.set(g.ball.p,0,PH.TABLE_Y+.30,serving?1.6:1.5);
          V3.set(g.ball.v,0,serving?-1:-.1,serving?-.02:6);V3.set(g.ball.w,serving?0:120,0,0);
          g.ball.live=true;g.ball.lastHitBy=serving?0:-1;g.player.lastHitT=g.time-1;
          g.tossStartY=PH.TABLE_Y+.14;g.tossApex=PH.TABLE_Y+.40;g.shotJournal.reset();g.stats.shots=0;
          g.camReset();g.updateCamera(4);g.updateCamera(0);
          const p=g.project(g.ball.p,{}),r=g.canvas.getBoundingClientRect();
          return {x:r.left+p.x*r.width,y:r.top+p.y*r.height,width:r.width};
        },{scale,serving});
        const x=offset.x+point.x,y=offset.y+point.y;
        const label=`${pointerType}/${scale}/${serving?'serve':'rally'}/${direction}`;
        // Both devices need the same 80 ms hardware timeline. Four mouse
        // moves a few ms apart otherwise benchmark the host as a maximal
        // force gesture, which deliberately allows an out-of-court winner.
        const touchTime = Math.max(Date.now() / 1000, hardwareEnd + .01);
        hardwareEnd = touchTime + .10;
        if(pointerType==='touch') await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}],timestamp:touchTime});
        else {
          await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,buttons:0,timestamp:touchTime});
          await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1,timestamp:touchTime});
        }
        assert.equal(await target.evaluate(()=>window.__game.stats.shots),0,`${label}: down stole the swipe`);
        if(pointerType==='touch') {
          for(let i=1;i<=4;i++) await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+direction*point.width*.08*i/4,y,id:1}],timestamp:touchTime+i*.02});
        } else for(let i=1;i<=4;i++) await cdp.send('Input.dispatchMouseEvent',{
          type:'mouseMoved',x:x+direction*point.width*.08*i/4,y,buttons:1,timestamp:touchTime+i*.02});
        const result=await target.evaluate(serving=>{
          const g=window.__game,gesture=g.shotJournal.latest?.contact?.incoming?.gesture;
          const flight=predict(V3.clone(g.ball.p),V3.clone(g.ball.v),V3.clone(g.ball.w),
            {dt:PH.SIM_DT,maxT:2.6,stopAfterBounces:serving?2:1,stopOnFirstBounce:!serving,out:{}});
          const rect = g.canvas.getBoundingClientRect();
          const targetEl = document.elementFromPoint(rect.left + g.pointer.x * rect.width, rect.top + g.pointer.y * rect.height);
          return {input:{active:g.swipe.active, zone:g.swipe.pressZone, metrics:g.swipe.m,
              target:targetEl && (targetEl.id || targetEl.className || targetEl.tagName)},
             hit:g.ball.lastHitBy,stroke:g.lastShotInfo?.stroke?.id,tap:gesture?.tap===true,curl:gesture?.curl,
             gesture:gesture&&{duration:gesture.dur,path:gesture.pathLen,speed:gesture.speed,peak:gesture.peakSpeed},
            wx:g.ball.w.x,wy:g.ball.w.y,shots:g.stats.shots,
            flight:{net:!!flight.hitNet,land:flight.landed?+flight.landed.z.toFixed(2):null,
              x:flight.landed?+flight.landed.x.toFixed(2):null,
              cross:flight.planeCross?[+flight.planeCross.z.toFixed(2),+flight.planeCross.x.toFixed(2)]:null,
              assist:g.shotJournal.latest?.contact?.assist?.valid},
            kmh:+(V3.len(g.ball.v)*3.6).toFixed(0),
            solve:g.shotJournal.latest?.contact?.assist&&{el:+g.shotJournal.latest.contact.assist.elevation.toFixed(2),
              az:+g.shotJournal.latest.contact.assist.azimuth.toFixed(2),sc:+g.shotJournal.latest.contact.assist.scale.toFixed(2),
              solved:g.shotJournal.latest.contact.assist.solved},
            raw:g.shotJournal.latest?.contact?.raw&&{bat:+g.shotJournal.latest.contact.raw.speed.toFixed(1),
              /* «откуда взялся замах» без этих полей не восстановить: маршрут
               * захвата (ccd/endpoint/edge), множитель экипировки и признак
               * царапины — трое из них обходят потолок бокового удара. */
              route:g.shotJournal.latest.contact.incoming?.capture?.route,
              vmagK:g.shotJournal.latest.contact.incoming?.context?.vmagK,
              glance:!!g.lastShotInfo?.glance,
              spin:+(g.settings.spinGain ?? 1).toFixed(2)},
             q:g.shotJournal.latest?.contact?.quality,soft:!!g.lastShotInfo?.softened,
            legal:!flight.hitNet&&!!flight.landed&&Math.sign(flight.landed.z)===(serving?1:-1)&&
              (!serving||(!!flight.b2&&flight.b2.z<0))};
        },serving);
        // Release the real pointer before reporting a failed physics assertion.
        if(pointerType==='touch') await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[],timestamp:touchTime+.10});
        else await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:x+direction*point.width*.08,y,
          button:'left',buttons:0,clickCount:1,timestamp:touchTime+.10});
        assert.equal(result.hit,1,`${label}: movement did not strike ${JSON.stringify(result)}`);
        assert.equal(result.stroke,serving?'SERVE_SIDE':'SIDE',label);
        assert.equal(result.tap,false,`${label}: horizontal movement became a tap`);
        assert.ok(Math.abs(result.curl)<.05,`${label}: sidespin must not require curl`);
        assert.ok(Math.abs(result.wy)>Math.abs(result.wx)&&direction*result.wy>0,`${label}: wrong spin ${JSON.stringify(result)}`);
        assert.equal(result.legal, true, `${label}: the side stroke did not produce a playable flight ${JSON.stringify(result)}`);
        assert.equal(await target.evaluate(()=>window.__game.stats.shots),1,`${label}: release duplicated the hit`);
        checks++;
      }
    }
    return checks;
  } finally {
    await target.evaluate(()=>{const g=window.__game;g.cancelInput();g.setInspectSlowmo(false);g.update=g._sideTestUpdate;delete g._sideTestUpdate;});
    if(cdp) await cdp.detach();
  }
}

async function nativePaddleTrick(page, target, offset) {
  const cdp = await page.createCDPSession();
  await page.evaluate(() => GameHost.send('live'));
  const prepared = await target.evaluate(() => {
    const g = window.__game;
    const saved = { face: g._playerFace, racket: g._equippedRacket, reduced: g.reducedMotion,
      motionOff: g.motionOff, inputMode: g.ui.inputMode };
    g.cancelInput(); g.setPaused(false); g.demoMode = false; g.server = 1; g.prepServe();
    g._equippedRacket = 'r-standard'; g._playerFace = 1; g.reducedMotion = false; g.motionOff = false;
    g.ui.inputMode = 'mouse'; g.resetPaddle(true);
    const stats = JSON.stringify([g.stats.shots, g.stats.serves, g.stats.blocks, g.stats.totalSpin,
      g.stats.maxSpeed, g.stats.maxSpin, g.stats.byStroke]);
    const rect = g.canvas.getBoundingClientRect();
    return { saved, stats, shotId: g.shotId, x: rect.left + rect.width * .5, y: rect.top + rect.height * .60 };
  });
  try {
    const timestamp = Date.now() / 1000;
    for (let i = 0; i <= 40; i++) {
      const angle = Math.PI * 2 * i / 40;
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', buttons: 0,
        x: offset.x + prepared.x + 48 * Math.cos(angle), y: offset.y + prepared.y + 48 * Math.sin(angle), timestamp: timestamp + i * .014 });
      // Actual hardware cadence, not a synthetic completed path passed to the recognizer.
      await new Promise(resolve => setTimeout(resolve, 12));
    }
    /* Timer polling + generous timeout: the active window is .72s of
     * GAME time; under swiftshader the rAF poll (~1 FPS) can step over
     * the whole window between ticks even though the trick runs fine. */
    await target.waitForFunction(() => window.__game.paddleTrick?.active, { timeout: 30000, polling: 100 });
    assert.equal(await target.evaluate(() => window.__game.playerActiveFace), 1, 'native circle changes face only at the catch');
    await target.waitForFunction(() => window.__game.playerActiveFace === -1 && !window.__game.paddleTrick.active, { timeout: 30000, polling: 100 });
    const result = await target.evaluate(() => {
      const g = window.__game;
      const result = { angle: g.paddleTrick.angle, face: g.player.activeFace, live: g.ball.live, shotId: g.shotId,
        stats: JSON.stringify([g.stats.shots, g.stats.serves, g.stats.blocks, g.stats.totalSpin,
          g.stats.maxSpeed, g.stats.maxSpin, g.stats.byStroke]), error: g.R.gl.getError() };
      g.cancelInput(); g.resetPaddle(false); g.setPaused(true); g.setPaused(false);
      result.retained = g.playerActiveFace === -1 && g.player.activeFace === -1;
      return result;
    });
    assert.ok(Math.abs(result.angle - 3 * Math.PI) < 1e-9, 'rendered native toss completes 540 degrees');
    assert.equal(result.face, -1); assert.equal(result.live, false); assert.equal(result.error, 0);
    assert.equal(result.shotId, prepared.shotId); assert.equal(result.stats, prepared.stats, 'cosmetic circle creates no contact/spin statistics');
    assert.equal(result.retained, true, 'caught face survives pause and input reset');
  } finally {
    await target.evaluate(saved => {
      const g = window.__game; g.cancelInput(); g._playerFace = saved.face; g._equippedRacket = saved.racket;
      g.reducedMotion = saved.reduced; g.motionOff = saved.motionOff; g.ui.inputMode = saved.inputMode;
      g.syncPlayerPaddleFace();
    }, prepared.saved);
    await cdp.detach();
  }
}

(async () => {
  // Minimal Linux images may lack NSS. The Chromium npm package ships it.
  const libs = path.join(os.tmpdir(), 'topspin-browser-libs');
  if (process.platform === 'linux' && !process.env.CHROME_BIN) {
    fs.mkdirSync(libs, { recursive: true });
    const archive = path.join(path.dirname(require.resolve('@sparticuz/chromium')), '../../bin/al2023.tar.br');
    execFileSync('tar', ['xf', '-', '-C', libs], { input: zlib.brotliDecompressSync(fs.readFileSync(archive)) });
  }
  /* --lang=ru-RU: several checks assert the Russian HUD status literals
   * ('Нет контакта', 'На стол'); the shell derives its language from
   * navigator.language, so an en-US headless profile flipped the engine
   * to English and those checks failed on locale alone. */
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_BIN || await chromium.executablePath(),
    args: process.env.CHROME_BIN ? ['--no-sandbox', '--enable-unsafe-swiftshader', '--lang=ru-RU',
      '--use-gl=angle', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'] : [...chromium.args, '--lang=ru-RU'],
    headless: true,
    env: { ...process.env, LD_LIBRARY_PATH: [path.join(libs, 'lib'), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') } });
  let count = 0;
  const failures = [];
  try {
    for (const [width, height] of [[1280, 760], [390, 844]]) {
      const page = await browser.newPage();
      await page.setViewport({ width, height, isMobile:width<600, hasTouch:width<600 });
      await page.evaluateOnNewDocument(seed => {
        let state = seed;
        Math.random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
      }, width);
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      let frame = await appFrame(page);
      // Synthetic completed matches below must not navigate the real shell away.
      await page.evaluate(() => { MODE = MODES.find(mode => mode.id === 'free'); });
      // The long synchronous suite used to run before offline music init
      // resolved, hiding exceptions that only happen later in real play.
      await frame.waitForFunction(() => window.__game.music._initialized);
      const results = await frame.evaluate(() => {
        const g = window.__game, results = [];
        const check = (name, fn) => { try { if (!fn()) throw Error('assertion failed'); results.push({ name, ok: true }); }
          catch (e) { results.push({ name, ok: false, error: e.message }); } };
        const near = (a,b) => Math.abs(a-b) < 1e-9;
        g.paused = true; // freeze RAF; tests advance the actual game deterministically
        check('boot and render', () => g.R.drawCalls > 0 && !!g.R.camPos);
        check('paddle is the sole striking object: no custom pointer dot or reticle', () => {
          g.canvas.style.cursor='none';g.ui.drawOverlay(0);
          return typeof g.ui.drawHand==='undefined' && !('cursorDotPx' in MATCH_RULES) &&
            getComputedStyle(g.canvas).cursor==='default';
        });
        check('native cursor hides in live play and returns for paused or idle state', () => {
          g.startMatch(2);g.setPaused(false);g.ui.syncNativeCursor();
          if(getComputedStyle(g.canvas).cursor!=='none')return false;
          // This synchronous fixture tests core state; real host pause is checked below.
          Game.prototype.setPaused.call(g,true);g.ui.syncNativeCursor();
          if(getComputedStyle(g.canvas).cursor!=='default')return false;
          g.returnToMenu();g.ui.syncNativeCursor();
          return getComputedStyle(g.canvas).cursor==='default';
        });
        check('capture debug toggles real geometry without changing physics and restores hidden cursor when off', () => {
          g.startMatch(2);g.ui.captureDebug=true;
          g.setPaused(false);g.ui.syncNativeCursor();
          if(getComputedStyle(g.canvas).cursor!=='default')return false;
          const before=JSON.stringify([g.ball,g.player,g.settings]);
          g.ui.drawCaptureDebug(g.ui.fxg,g.ui.fx.width,g.ui.fx.height,g.ui.dpr);
          if(JSON.stringify([g.ball,g.player,g.settings])!==before)return false;
          g.ui.captureDebug=false;g.ui.syncNativeCursor();
          const ok=getComputedStyle(g.canvas).cursor==='none';
          g.returnToMenu();return ok;
        });
        check('shared controls reject individual writes without legacy preference APIs', () => {
          for(const v of [0,.3,1]) {
            g.settings.hitZone=v;g.settings.assist=v;g.settings.posAssist=v;g.settings.sensitivity=v;
            if(g.settings.hitZone!==.85 || g.settings.assist!==.85 || g.settings.posAssist!==.85 || g.settings.sensitivity!==1)return false;
          }
          return typeof g.loadSettings==='undefined' && typeof g.saveSettings==='undefined';
        });
        check('no racket cue at readiness; timing brackets follow legal incoming ball', () => {
          g.startMatch(2);g.paused=false;g.server=1;g.setState(GS.SERVE_READY);g.updateStrikeWindow(1/60);
          const noReady=!g._strike.on;
          g.setState(GS.RALLY);g.ball.live=true;g.ball.lastHitBy=-1;g.rallyBounces=[1];
          V3.copy(g.ball.p,g.player.pos);V3.set(g.ball.v,0,0,6);
          g.updateStrikeWindow(1/60);
          const cue=strikeCueModel(g._strike);
          const legal=cue && cue.hot && !cue.dashed && g._strike.x===g.ball.p.x;
          g.rallyBounces=[];g.updateStrikeWindow(1/60);
          const noVolley=!g._strike.on;
          g.returnToMenu();g.paused=true;return noReady&&legal&&noVolley;
        });
        check('grip and hand preferences update the physical paddle pose', () => {
          for (const grip of ['shakehand', 'penhold']) for (const hand of ['right', 'left']) {
            g.changePaddlePreference('grip',grip);g.changePaddlePreference('hand',hand);
            if (g.settings.grip!==grip || g.settings.hand!==hand) return false;
            g.resetPaddle(true);
            if ((g.player.roll > 0)!==(hand==='right')) return false;
          }
          g.settings.grip='shakehand';g.settings.hand='right';g.resetPaddle(true);
          return true;
        });
        check('idle paddle never accumulates rotation at 30, 60 or 120 FPS', () => {
          for (const fps of [30, 60, 120]) {
            g.startMatch(2);g.ball.live=false;g.recenterT=0;g.swipe.cancel();
            g.pointer={x:.5,y:.55};g.camVPReady=false;
            for(let i=0;i<fps*12;i++)g.updatePlayerPaddle(1/fps);
            const n=V3.clone(g.player.normal);
            if(n.z>-.93 || !Object.values(n).every(Number.isFinite))return false;
            for(let i=0;i<fps*12;i++)g.updatePlayerPaddle(1/fps);
            if(V3.dist(n,g.player.normal)>1e-8)return false;
          }
          g.returnToMenu();return true;
        });
        check('paddles remain forward-facing through lateral sweeps and rendering is read-only', () => {
          g.startMatch(2);g.ball.live=false;g.recenterT=0;g.swipe.cancel();g.camVPReady=false;
          for(const hand of ['right','left']) {
            g.settings.hand=hand;
            for(const x of [.1,.9,.1,.9,.5]) {
              g.pointer={x,y:.55};
              for(let i=0;i<30;i++) {
                g.updatePlayerPaddle(1/60);
                if(g.player.normal.z>-.85 || Math.abs(g.player.roll)>1.55001)return false;
              }
            }
            const pose=JSON.stringify(g.player);
            for(let i=0;i<20;i++)g.render();
            if(JSON.stringify(g.player)!==pose)return false;
          }
          g.settings.hand='right';g.returnToMenu();return true;
        });
        check('player has relaxed ready grip, asymmetric strokes and swipe-driven forward pitch', () => {
          g.settings.grip='shakehand';g.startMatch(2);g.ball.live=false;g.recenterT=0;g.camVPReady=false;
          const settle = () => { for(let i=0;i<120;i++)g.updatePlayerPaddle(1/60); };
          for(const hand of ['right','left']) {
            // This tests a fresh ready pose, not the previous contact's held pose.
            g.settings.hand=hand;g.resetPaddle(true);g.swipe.cancel();g.pointerDown=false;
            g.pointer={x:.5,y:.55};settle();
            const ready=g.player.roll;
            if(Math.abs(ready)<.2 || Math.abs(ready)>.4)return false;
            if((hand==='right'?1:-1)*ready<=0)return false;
            const pitch=g.player.pitch;
            g.swipe.down(.5,.55,g.time-.08);
            g.swipe.move(.5,.45,g.time-.04);
            g.swipe.move(.5,.35,g.time);
            g.pointer={x:.5,y:.35};g.pointerDown=true;settle();
            if(g.player.pitch>=pitch-.12)return false;
            g.swipe.cancel();g.pointerDown=false;g.pointer={x:.5,y:.55};settle();
            if(Math.abs(g.player.roll-ready)>.01 || Math.abs(g.player.pitch-pitch)>.01)return false;
          }
          g.settings.hand='right';g.returnToMenu();return true;
        });
        check('physical impact face survives the full update and rendering on both grips', () => {
          for (const grip of ['shakehand', 'penhold']) {
            g.settings.grip=grip;g.settings.hand='right';g.startMatch(2);
            g.demoMode=false;g.server=1;g.isServeBall=true;g.setState(GS.SERVE_TOSS);
            g.recenterT=0;g.camVPReady=false;g.tossApex=PH.TABLE_Y+.6;
            V3.set(g.player.pos,0,1.04,1.48);V3.copy(g.player.prevPos,g.player.pos);
            V3.set(g.ball.p,0,1.15,1.48);V3.set(g.ball.v,0,-1,0);V3.zero(g.ball.w);
            g.ball.live=true;g.ball.lastHitBy=0;
            g.swipe.down(.5,.5,g.time-.1);g.swipe.move(.52,.55,g.time-.05);g.swipe.up(.54,.65,g.time);
            g.swipeReleasedAt=g.time;
            let impactNormal=null;
            const apply=g.applyHit;
            g.applyHit=function(by,racket,...rest) {
              impactNormal=V3.clone(racket.normal);
              return apply.call(this,by,racket,...rest);
            };
            try { g.tryPlayerHit(V3.clone(g.ball.p)); } finally { g.applyHit=apply; }
            if(!impactNormal || g.ball.lastHitBy!==1)return false;
            const shot=g.shotJournal.latest;
            if(!shot || !shot.contact || shot.outcome!=='pending' || !shot.contact.incoming.gesture)return false;
            const cap=shot.contact.incoming.capture;
            if(!cap || cap.requiredRadius>cap.radius+1e-9 || !['serve','endpoint','ccd'].includes(cap.route))return false;
            if(Math.abs(shot.contact.spin.totalRps-V3.len(g.ball.w)/TAU)>1e-9)return false;
            g.update(1/60);
            if(V3.dist(g.player.normal,impactNormal)>1e-8 || g.player.motionStage!=='contact')return false;
            const before=JSON.stringify(g.player);g.render();
            if(JSON.stringify(g.player)!==before)return false;
          }
          g.settings.grip='shakehand';g.returnToMenu();return true;
        });
        check('changing grip cancels stale motion and converges by the shortest roll path', () => {
          g.settings.grip='shakehand';g.settings.hand='right';g.startMatch(2);
          g.resetPaddle(true);
          g.ball.live=false;g.recenterT=0;g.camVPReady=false;g.pointer={x:.5,y:.55};
          for(let i=0;i<30;i++)g.updatePlayerPaddle(1/60);
          for(let j=0;j<6;j++) for(const grip of ['penhold','shakehand']) for(const hand of ['left','right']) {
            g.paddleMotion.contact(V3.new(0,-.4,-1),g.player.roll,'LOOP',g.settings.grip,g.settings.hand);
            g.changePaddlePreference('hand',hand);g.changePaddlePreference('grip',grip);
            // At least one preference changed on every iteration.
            if(g.paddleMotion.active)return false;
            for(let i=0;i<45;i++) {
              const old=g.player.roll;g.updatePlayerPaddle(1/60);
              if(Math.abs(paddleAngleDelta(old,g.player.roll))>10/60+1e-6 || !Number.isFinite(g.player.roll))return false;
            }
            const expected=playerWristPose(g.player.pos,V3.new(),hand,{grip}).roll;
            if(Math.abs(paddleAngleDelta(g.player.roll,expected))>.02)return false;
          }
          g.settings.grip='shakehand';g.settings.hand='right';g.returnToMenu();return true;
        });
        check('current gesture pose is independent of the previous frame archetype', () => {
          const poses=[];
          for(const previous of ['CHOP','LOOP']) {
            g.settings.grip='shakehand';g.settings.hand='right';g.startMatch(2);g.setState(GS.RALLY);
            g.ball.live=false;g.recenterT=0;g.camVPReady=false;g.pointer={x:.5,y:.55};
            for(let i=0;i<90;i++)g.updatePlayerPaddle(1/60);
            g.liveStroke={stroke:{id:previous}};g._prep=.6;
            g.swipe.down(.5,.65,g.time-.1);g.swipe.move(.51,.48,g.time-.05);g.swipe.move(.52,.30,g.time);
            g.pointerDown=true;g.updatePlayerPaddle(1/60);
            poses.push(JSON.stringify([g.padPitch,g.padYaw,g.padRoll,g.liveStroke.stroke.id]));
          }
          g.returnToMenu();return poses[0]===poses[1];
        });
        check('a new swipe interrupts follow-through without a discontinuous roll', () => {
          g.startMatch(2);g.setState(GS.RALLY);g.ball.live=false;g.recenterT=0;g.camVPReady=false;
          g.pointer={x:.5,y:.55};for(let i=0;i<90;i++)g.updatePlayerPaddle(1/60);
          g.paddleMotion.contact(faceFromWrist(V3.new(),0,-.5,1),g.player.roll,'LOOP','shakehand','right');
          for(let i=0;i<8;i++)g.updatePlayerPaddle(1/60);
          const old=g.player.roll;
          g.swipe.down(.5,.65,g.time-.1);g.swipe.move(.51,.48,g.time-.05);g.swipe.move(.52,.3,g.time);
          g.pointerDown=true;g.updatePlayerPaddle(1/60);
          const result=!g.paddleMotion.active && g.player.motionStage==='swing' &&
            Math.abs(paddleAngleDelta(old,g.player.roll))<=10/60+1e-6;
          g.returnToMenu();return result;
        });
        check('expired mouse hover velocity cannot leave a permanent wrist lean', () => {
          g.startMatch(2);g.ball.live=false;g.recenterT=0;g.camVPReady=false;g.pointerFine=true;
          g.resetPaddle(true);
          g.pointer={x:.5,y:.55};g.time=10;g.mouseTrail=[{x:.4,y:.5,t:9.95},{x:.6,y:.4,t:10}];
          for(let i=0;i<60;i++)g.updatePlayerPaddle(1/60);
          const moving=g.padYaw;g.time=11;
          for(let i=0;i<120;i++)g.updatePlayerPaddle(1/60);
          const expired=g.padYaw;
          g.mouseTrail=[];
          for(let i=0;i<120;i++)g.updatePlayerPaddle(1/60);
          const result=Math.abs(moving)>.04 && Math.abs(expired-g.padYaw)<1e-6;
          g.returnToMenu();return result;
        });
        check('input instructions use pointer capabilities, not viewport width', () => {
          return g.ui.inputMode===(navigator.maxTouchPoints>0 ? 'touch' : 'mouse');
        });
        check('touch event switches the active input immediately on a hybrid device', () => {
          g.ui.setInputMode('mouse');
          document.dispatchEvent(new PointerEvent('pointerdown',{pointerType:'touch'}));
          const touch=g.ui.inputMode==='touch' && !g.ui.hasFinePointer;
          document.dispatchEvent(new PointerEvent('pointerdown',{pointerType:'mouse'}));
          return touch && g.ui.inputMode==='mouse';
        });
        check('camera presets are applied exactly and reset to the default view', () => {
          g.setCameraPreset('DYNAMIC');
          const selected=g.settings.camera==='DYNAMIC';
          // the preset takes effect on the next frame and is then exact
          g.updateCamera(0);
          const once=JSON.stringify(g.camRig);
          g.updateCamera(0);
          const applied=g.camRig.mode==='DYNAMIC' && JSON.stringify(g.camRig)===once;
          g.camReset();
          return selected && applied && g.settings.camera==='BROADCAST' && !('cameraControls' in g);
        });
        check('camera gestures cancel strokes and change camera settings', () => {
          g.startMatch(2);g.server=-1;g.prepServe();g.camReset();
          const capture=g.canvas.setPointerCapture;g.canvas.setPointerCapture=()=>{};
          try {
            for(const [id,x] of [[71,160],[72,240]]) g.canvas.dispatchEvent(new PointerEvent('pointerdown',{pointerId:id,pointerType:'touch',button:0,clientX:x,clientY:400}));
            g.canvas.dispatchEvent(new PointerEvent('pointermove',{pointerId:71,pointerType:'touch',buttons:1,clientX:130,clientY:300}));
            g.canvas.dispatchEvent(new PointerEvent('pointermove',{pointerId:72,pointerType:'touch',buttons:1,clientX:270,clientY:300}));
            const ok=g.settings.camPitch>0 && g.settings.camZoom>1 && !g.swipe.active && !g.pointerDown;
            for(const id of [71,72])g.canvas.dispatchEvent(new PointerEvent('pointerup',{pointerId:id,pointerType:'touch',button:0,clientX:200,clientY:300}));
            return ok && !g.swipe.active && !g.pointerDown;
          } finally {g.canvas.setPointerCapture=capture;g.cancelInput();g.camReset();g.returnToMenu();}
        });
        const incomingBall = () => {
          g.startMatch(2); g.setState(GS.RALLY); g.time+=1;
          g.isServeBall=false;g.rallyBounces=[1];g.ball.live=true;g.ball.lastHitBy=-1;
          V3.copy(g.ball.p,g.player.pos);V3.set(g.ball.v,0,-.1,4);V3.zero(g.ball.w);g.swipe.cancel();
        };
        check('no swipe means no automatic return, even at the racket centre', () => {
          incomingBall();g.tryPlayerHit(V3.clone(g.ball.p));return g.ball.lastHitBy===-1;
        });
        check('holding a button and tapping without movement cannot hit', () => {
          incomingBall();g.swipe.down(.5,.6,g.time);g.tryPlayerHit(V3.clone(g.ball.p));
          if(g.ball.lastHitBy!==-1)return false;
          g.swipe.up(.5,.6,g.time+.01);g.swipeReleasedAt=g.time;g.tryPlayerHit(V3.clone(g.ball.p));
          return g.ball.lastHitBy===-1;
        });
        check('a deliberate swipe hits once and cannot return the next ball automatically', () => {
          incomingBall();g.swipe.down(.5,.8,g.time-.12);g.swipe.move(.5,.55,g.time-.04);
          g.swipe.up(.5,.45,g.time);g.swipeReleasedAt=g.time;g.tryPlayerHit(V3.clone(g.ball.p));
          if(g.ball.lastHitBy!==1)return false;
          g.ball.lastHitBy=-1;V3.copy(g.ball.p,g.player.pos);V3.set(g.ball.v,0,0,4);
          g.tryPlayerHit(V3.clone(g.ball.p));return g.ball.lastHitBy===-1 && !g.swipe.lastReleased;
        });
        check('old released or held swipe cannot hit a later ball', () => {
          incomingBall();g.swipe.down(.5,.8,g.time-.6);g.swipe.move(.5,.5,g.time-.4);
          g.tryPlayerHit(V3.clone(g.ball.p));if(g.ball.lastHitBy!==-1)return false;
          g.swipe.up(.5,.4,g.time-.3);g.swipeReleasedAt=g.time-.3;
          g.tryPlayerHit(V3.clone(g.ball.p));return g.ball.lastHitBy===-1;
        });
        check('clicks and swipes meet a moving ball at normal speed and in slowmo', () => {
          const send=(type,x,y,pointerType) => {
            const rect=g.canvas.getBoundingClientRect();
            g.canvas.dispatchEvent(new PointerEvent(type,{pointerId:pointerType==='mouse'?31:41,pointerType,
               button:0,buttons:type==='pointerup'?0:1,isPrimary:true,clientX:rect.left+x,clientY:rect.top+y,bubbles:true,cancelable:true}));
          };
          try {
            for(const scale of [1,.3]) for(const pointerType of ['mouse','touch']) for(const kind of ['click','swipe']) {
              g.startMatch(0);g.paused=false;g.setState(GS.RALLY);g.server=-1;g.isServeBall=false;
              g.recenterT=0;g.cancelInput();g.ball.live=false;g.pointer={x:.5,y:.59};g.pointerFine=pointerType==='mouse';
              for(let i=0;i<30;i++)g.updatePlayerPaddle(1/60);
              const pad=g.player.pos;
              V3.set(g.ball.p,pad.x,pad.y,pad.z-(kind==='click'?.12:.84));
              V3.set(g.ball.v,0,.8,4);V3.zero(g.ball.w);g.ball.live=true;g.ball.lastHitBy=-1;
              g.ball.hist.length=0;g.rallyBounces=[1];g.player.lastHitT=g.time-1;g._acc=0;g.shotJournal.reset();
              g.setInspectSlowmo(scale<1);g.timeScale=scale;g.targetTimeScale=scale;g.updateCamera(0);
              const cp=g.contactPrediction(), rect=g.canvas.getBoundingClientRect();
              if(kind==='swipe' && !cp)throw Error('missing predicted contact');
              // A tap targets the ball, not a smoothed paddle 0.12m behind it;
              // perspective can separate those projections by more than36px.
              const p=g.project(kind==='click'?g.ball.p:cp.p,{}),x=p.x*rect.width,y=p.y*rect.height;
              const startY=Math.min(rect.height-2,y+Math.max(50,rect.height*.08));
              const endY=Math.max(2,y-Math.max(40,rect.height*.06));
              send('pointerdown',x,kind==='swipe'?startY:y,pointerType);
              const press=g.swipe.pressZone || (g.shotJournal.latest && g.shotJournal.latest.pressZone);
              if(!press || !press.accepted)throw Error(`${scale}/${pointerType}/${kind}: press rejected`);
              if(kind==='swipe') {
                g.update(.025);send('pointermove',x,(startY+endY)/2,pointerType);
                g.update(.025);send('pointermove',x,endY,pointerType);g.update(.025);
              } else {
                if(g.ball.lastHitBy!==-1)
                  throw Error(`${scale}/${pointerType}: down consumed the gesture before click confirmation`);
              }
               send('pointerup',x,kind==='swipe'?endY:y,pointerType);
               if(kind==='click'&&(g.ball.lastHitBy!==1||g.anticipation.active))throw Error(`${scale}/${pointerType}: a confirmed click waited for animation`);
              if(g.ball.lastHitBy!==1 && !g.playerStrokeIntent(false))throw Error(`${scale}/${pointerType}/${kind}: no input intent`);
              let frames=0;
              while(g.ball.lastHitBy===-1 && g.ball.live && frames++<100)g.update(1/60);
              if(g.ball.lastHitBy!==1 || !g.shotJournal.latest.contact || g.ball.v.z>=0)
                throw Error(`${scale}/${pointerType}/${kind}: ball was not returned toward the opponent`);
              if(kind==='click') {
                if(g.ball.trailGrade!=='yellow')throw Error(`${scale}/${pointerType}: a tap was misgraded as a failed or ideal swipe`);
                const flight=predict(g.ball.p,g.ball.v,g.ball.w,{dt:1/160,maxT:2.2,stopAfterBounces:2,out:{}});
                if(flight.hitNet || !flight.landed || flight.landed.z>=0)
                  throw Error(`${scale}/${pointerType}: a centred tap did not return the ball onto the far court`);
              }
              if(kind==='swipe' && g.shotJournal.latest.contact.incoming.gesture.tap)
                throw Error(`${scale}/${pointerType}: a swipe backswing was stolen by a tap`);
            }
            return true;
          } finally { g.setInspectSlowmo(false);g.cancelInput();g.returnToMenu();g.paused=true; }
        });
        check('one early released serve swipe contacts once on mouse and touch, including slowmo', () => {
          const send=(type,x,y,pointerType) => {
            const r=g.canvas.getBoundingClientRect();
            g.canvas.dispatchEvent(new PointerEvent(type,{pointerId:81,pointerType,button:0,
              buttons:type==='pointerup'?0:1,clientX:r.left+x,clientY:r.top+y,bubbles:true,cancelable:true}));
          };
          try {
            for(const pointerType of ['mouse','touch']) for(const scale of [1,.3]) {
              g.startMatch(0);g.server=1;g.prepServe();g.paused=false;g.recenterT=0;
              g.setInspectSlowmo(scale<1);g.timeScale=scale;g.targetTimeScale=scale;g._acc=0;
              g.update(1/60);
              const p=g.project(g.ball.p,{}),r=g.canvas.getBoundingClientRect(),x=p.x*r.width,y=p.y*r.height;
              send('pointerdown',x,y+50,pointerType);
              g.update(.04);send('pointermove',x,y-50,pointerType);
              g.update(.04);send('pointerup',x,y-50,pointerType);
              if(g.ball.lastHitBy!==0 || g.ball.v.y<=0 || !g.swipe.pressZone.pendingServeDrop)
                throw Error(`${pointerType}/${scale}: the early serve swipe was discarded`);
              for(let i=0;i<180 && g.ball.lastHitBy!==1;i++)g.update(1/60);
              const shot=g.shotJournal.latest;
              if(g.ball.lastHitBy!==1 || g.state!==GS.RALLY || !shot.contact || !shot.contact.incoming.pressZone.singleGestureToss)
                throw Error(`${pointerType}/${scale}: one gesture did not complete the serve`);
              // Continuity does not promise an assisted legal landing for a hard swipe.
              if(![g.ball.p,g.ball.v,g.ball.w].every(v=>[v.x,v.y,v.z].every(Number.isFinite)) || g.stats.shots!==1)
                throw Error(`${pointerType}/${scale}: the saved swipe produced invalid or duplicate contact`);
              g.tryPlayerHit(V3.clone(g.ball.p));
              if(g.stats.shots!==1)throw Error(`${pointerType}/${scale}: the released swipe struck twice`);
            }
            return true;
          } finally {g.setInspectSlowmo(false);g.cancelInput();g.returnToMenu();g.paused=true;}
        });
        check('clicks cannot volley, linger as held input, or survive cancellation', () => {
          const event=(type, timestampOffset=0)=>{
            const p=g.project(g.player.pos,{}),r=g.canvas.getBoundingClientRect();
            const e = new PointerEvent(type,{pointerId:61,pointerType:'mouse',button:0,
              buttons:type==='pointerup'?0:1,clientX:r.left+p.x*r.width,clientY:r.top+p.y*r.height,bubbles:true,cancelable:true});
            if (timestampOffset) Object.defineProperty(e, 'timeStamp', { value: e.timeStamp + timestampOffset });
            g.canvas.dispatchEvent(e);
          };
          try {
            incomingBall();g.paused=false;g.rallyBounces=[];
            event('pointerdown');event('pointerup');g.tryPlayerHit(V3.clone(g.ball.p));
            if(g.ball.lastHitBy!==-1)return false; // no volley before our bounce
            incomingBall();g.paused=false;
            g.ball.p.z-=.84; // a hold begun before contact must not arm a future tap
            // Input age uses DOM timestamps, not just the manually advanced game clock.
            event('pointerdown');g.time+=.5;g.strokeTime+=.5;event('pointerup', 500);
            if(g.playerStrokeIntent(false))return false;
            V3.copy(g.ball.p,g.player.pos);
            g.tryPlayerHit(V3.clone(g.ball.p));if(g.ball.lastHitBy!==-1)return false;
            incomingBall();g.paused=false;
            g.ball.p.z-=.84;
            event('pointerdown');event('pointercancel');event('pointerup');
            V3.copy(g.ball.p,g.player.pos);
            g.tryPlayerHit(V3.clone(g.ball.p));return g.ball.lastHitBy===-1;
          } finally {g.cancelInput();g.returnToMenu();g.paused=true;}
        });
        check('automatic endpoint tap waits for the paddle depth band, not the depth-only grace edge', () => {
          /* v3 depth band is .35 (controls.test pins depthTolerance=.35;
           * grace depth = .35*1.45 ≈ .51). −.45 sits in the grace edge
           * only — a tap must still wait; −.30 is inside the band. */
          incomingBall();g.paused=false;g.ball.p.z=g.player.pos.z-.45;V3.set(g.ball.v,0,0,5);
          try {
            g.swipe.down(.5,.6,g.time-.05);g.swipe.up(.5,.6,g.time);
            g.swipe.lastReleased=tapStrokeMetrics(g.swipe.lastReleased,.5,.6);g.swipeReleasedAt=g.time;
            const start=V3.clone(g.ball.p);g.tryPlayerHit(start);
            if(g.ball.lastHitBy!==-1)return false;
            g.ball.p.z=g.player.pos.z-.30;g.tryPlayerHit(start);
            return g.ball.lastHitBy===1 && g.ball.v.z<0;
          } finally {g.cancelInput();g.returnToMenu();g.paused=true;}
        });
        check('endpoint collision uses the paddle pose at the current physics substep', () => {
          incomingBall();g.paused=false;
          try {
            g.swipe.down(.5,.6,g.time-.05);g.swipe.up(.5,.6,g.time);
            g.swipe.lastReleased=tapStrokeMetrics(g.swipe.lastReleased,.5,.6);g.swipeReleasedAt=g.time;
            if(!g.playerStrokeIntent(false))return false;
            const far=V3.clone(g.player.pos);far.x+=1;
            g._subPad={pos:far,prevPos:V3.clone(far),normal:V3.clone(g.player.normal)};
            g.tryPlayerHit(V3.clone(g.ball.p));
            if(g.ball.lastHitBy!==-1)return false;
            V3.copy(g._subPad.pos,g.ball.p);V3.copy(g._subPad.prevPos,g.ball.p);
            g.tryPlayerHit(V3.clone(g.ball.p));
            return g.ball.lastHitBy===1;
          } finally {g._subPad=null;g.cancelInput();g.returnToMenu();g.paused=true;}
        });
        check('arena keeps only the stands: no sponsor boards, no ceiling fixtures', () =>
          g.scene.walls.length===4 && !g.scene.barriers && !g.scene.ceilingLights &&
          !g.scene.matBrand && !g.scene.mat.banner && !g.scene.mesh.bannerEnd && !g.scene.mesh.bannerSide);
        check('stand spotlight and camera flashes never appear in the dynamic effects', () => {
          const old={draw:g.R.draw, live:g.ball.live, hist:g.ball.hist, predict:g.settings.showPredict,
            trail:g.settings.showTrail, marks:g.marks, particles:g.particles, reduced:g.reducedMotion,
            flash:g._flash, trailCount:g.scene.mesh.trail.count};
          let calls=0;
          try {
            // Disable unrelated effects: any remaining draw would be a stand light.
            g.R.draw=()=>calls++;g.ball.live=false;g.ball.hist=[];g.settings.showPredict=false;g.settings.showTrail=false;
            g.marks=[];g.particles={n:0};g.reducedMotion=false;
            // Even a stale flash state cannot draw an old stand effect.
            g._flash={x:0,y:1,z:-13.8,t0:g._arenaT||0,dur:1,size:1};
            g.drawFX();return calls===0 && typeof g.updateArenaFlashes==='undefined';
          } finally {
            g.R.draw=old.draw;g.ball.live=old.live;g.ball.hist=old.hist;g.settings.showPredict=old.predict;
            g.settings.showTrail=old.trail;g.marks=old.marks;g.particles=old.particles;g.reducedMotion=old.reduced;
            g._flash=old.flash;g.scene.mesh.trail.count=old.trailCount;
          }
        });
        check('complete AI serves cannot be returned by an idle player or pointer hovering', () => {
          /* Бот имеет право честно ошибиться на подаче (errBase/3 на уровень).
           * После двух фолтов подача переходит к игроку, а он тут ничего не
           * нажимает — попытка умирает не потому, что подача отбиваема. Поэтому
           * сценарий повторяется, пока бот не отдаст ЧИСТУЮ подачу; проверяется
           * именно она: пришла на половину игрока, игрок не бил, очко боту. */
          const apply=g.applyHit,award=g.awardPoint;
          let playerHits=0,incoming=false,aiHits=0,minZ=9;const points=[],serves=[],log=[];
          g.awardPoint=function(side,reason,...rest){points.push([side,String(reason),
            +this.ball.p.x.toFixed(2),+this.ball.p.y.toFixed(2),+this.ball.p.z.toFixed(2)]);
            return award.call(this,side,reason,...rest);};
          g.applyHit=function(side,racket,...args){
            if(side===1)playerHits++;else aiHits++;
            if(side<0&&g.isServeBall){
              /* Что именно бот отдал: стиль, честную ошибку исполнения и
               * предсказанный полёт — без этого двойная ошибка неотличима
               * от «игрок не отбил». */
              const b=g.ball;const flight={};
              predict(V3.clone(b.p),V3.clone(b.v),V3.clone(b.w),
                {dt:PH.SIM_DT,maxT:2.6,stopAfterBounces:2,out:flight});
              serves.push({stroke:racket.stroke&&racket.stroke.id,err:racket.aiError||null,
                level:g.ai&&g.ai.levelIndex,
                from:[+b.p.x.toFixed(2),+b.p.y.toFixed(2),+b.p.z.toFixed(2)],
                kmh:+(V3.len(b.v)*3.6).toFixed(0),
                land:flight.landed?[+flight.landed.x.toFixed(2),+flight.landed.z.toFixed(2)]:null,
                b2:flight.b2?[+flight.b2.x.toFixed(2),+flight.b2.z.toFixed(2)]:null,
                net:!!flight.hitNet});
            }
            return apply.call(this,side,racket,...args);
          };
          try {
            for(let attempt=0;attempt<8;attempt++) {
              g.startMatch(2);g.server=-1;g.prepServe();
              playerHits=0;incoming=false;
              for(let i=0;i<60*15;i++) {
                g.pointer={x:.5+Math.sin(i*.1)*.3,y:.55}; // cursor motion, no stroke
                g.update(1/60);
                if(g.ball.lastHitBy===-1)minZ=Math.min(minZ,g.ball.p.z);
                incoming ||= g.ball.lastHitBy===-1 && g.ball.p.z>.5;
                if(incoming && g.score[1]>=1)break;
                /* Подачи больше не будет: бот отдал обе фолтом. */
                if(g.state===GS.SERVE_READY && g.server===1)break;
              }
              log.push({attempt,incoming,playerHits,score:g.score.slice(),state:g.state,
                serves:serves.slice(-2)});
              if(incoming) break;
            }
            const ok=incoming && playerHits===0 && g.score[1]>=1;
            if(!ok)throw Error(JSON.stringify({incoming,playerHits,aiHits,minZ,points,serves,log,
              score:g.score,state:g.state,time:g.time})); return true;
          } finally {g.applyHit=apply;g.awardPoint=award;}
        });
        check('one real return followed by no input never produces a second return', () => {
          incomingBall();let playerHits=0;const apply=g.applyHit;
          g.applyHit=function(side,...args){if(side===1)playerHits++;return apply.call(this,side,...args);};
          try {
            g.swipe.down(.5,.8,g.time-.12);g.swipe.move(.5,.55,g.time-.04);
            g.swipe.up(.5,.45,g.time);g.swipeReleasedAt=g.time;g.tryPlayerHit(V3.clone(g.ball.p));
            for(let i=0;i<60*20;i++)g.update(1/60);
            return playerHits===1;
          } finally {g.applyHit=apply;}
        });
        check('leaving demo clears its synthetic swipe and cannot keep playing for you', () => {
          g.startDemo(2);g.swipe.down(.5,.8,g.time);g.swipe.move(.5,.4,g.time+.1);
          g._demoGesture={active:true};g.stopDemo();
          if(g.demoMode || g.swipe.active || g.swipe.lastReleased || g._demoGesture)return false;
          g.server=-1;g.prepServe();let playerHits=0;const apply=g.applyHit;
          g.applyHit=function(side,...args){if(side===1)playerHits++;return apply.call(this,side,...args);};
          try {for(let i=0;i<60*20;i++)g.update(1/60);return playerHits===0;}
          finally {g.applyHit=apply;}
        });
        check('normal match has no serving instructions or unsolicited coaching text', () => {
          g.startMatch(2);g.server=1;g.prepServe();g.ui.showNote({text:'Explanatory text',col:'#fff'});
          g.ui.tick(0);
          const oldCues='#msgs,#note,#shot,#rally,#mpInd,#mnToast,#playStatus,#timingCue,#gestureCue';
          const noServeInstruction=!document.querySelector(oldCues);
          g.setState(GS.RALLY);g.ui.tick(0);
          return noServeInstruction && !document.querySelector(oldCues);
        });
        check('full table and opponent swing volume have safe headroom', () => {
          for(let i=0;i<80;i++)g.updateCamera(.1);
          const b=tableScreenBounds(g.R.viewProj);
          return b.top>0 && b.bottom<.91 && opponentScreenTop(g.R.viewProj)>=CAMERA_HEADROOM-.001;
        });
        check('neutral ball trail is visibly fainter than the graded contact trail', () => {
          const oldDraw=g.R.draw, oldHist=g.ball.hist, oldGrade=g.ball.trailGrade, oldSide=g.ball.lastHitBy; let opacity;
          g.ball.hist=[0,1,0, .05,1,.1, .1,1,.2, .15,1,.3];
          g.R.draw=function(mesh,matrix,mat){if(mesh===g.scene.mesh.trail)opacity=mat.opacity;};
          try {
            g.ball.trailGrade=null;g.ball.lastHitBy=-1;g.drawFX();const neutral=opacity;
            opacity=NaN;g.ball.trailGrade='green';g.ball.lastHitBy=1;g.drawFX();
            return neutral>0 && neutral<opacity && opacity<=1;
          } finally {g.R.draw=oldDraw;g.ball.hist=oldHist;g.ball.trailGrade=oldGrade;g.ball.lastHitBy=oldSide;}
        });
        check('core pause and return to idle stop simulation without further scoring', () => {
          g.startMatch(2); g.server = -1; g.prepServe();
          Game.prototype.setPaused.call(g,true);
          const paused = g.paused && document.body.classList.contains('is-paused');
          g.returnToMenu();
          const t = g.time, score = g.score.join();
          for (let i=0; i<360; i++) g.update(1/60);
          return paused && g.state === GS.MENU && !g.ball.live && g.time === t && g.score.join() === score;
        });
        check('R in menu does not start an invisible game', () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r' })); return g.state === GS.MENU;
        });
        check('keyboard shortcuts ignore text fields', () => {
          const input = document.createElement('input'); document.body.append(input);
          const camera = g.settings.camera;
          input.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true })); input.remove();
          return camera === g.settings.camera;
        });
        check('invalid dt does not corrupt game time', () => {
          g.startMatch(2); const t=g.time; g.update(NaN); g.update(-1); return g.time===t;
        });
        check('pause cancels gesture', () => {
          g.swipe.down(.5,.8,g.time); g.pointerDown = true; Game.prototype.setPaused.call(g,true);
          return !g.swipe.active && !g.pointerDown;
        });
        check('pointercancel does not release or retain an old shot', () => {
          g.setPaused(false); g.swipe.down(.5,.8,g.time); g.swipe.up(.5,.4,g.time+.1);
          g.swipe.down(.5,.8,g.time); g.pointerDown=true;
          g.canvas.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 }));
          return !g.swipe.active && !g.pointerDown && !g.swipe.lastReleased;
        });
        check('explicit input reset cancels gesture', () => {
          // cancelInput is also used for blur/visibility and abandoned multi-touch IDs.
          g.swipe.down(.5,.8,g.time); g.cancelInput(); return !g.swipe.active;
        });
        check('iframe blur clears controls without pausing a visible host application', () => {
          g.setPaused(false); g.swipe.down(.5,.8,g.time); window.dispatchEvent(new Event('blur'));
          return !g.paused && !g.swipe.active;
        });
        check('training clears autoplay and career', () => {
          g.career.start(); g.demoMode=true; g.startTraining();
          return !!g.training && !g.demoMode && !g.career.active && g.slowmo.allowed;
        });
        check('career cannot alter shared control rules', () => {
          g.returnToMenu(); g.settings.assist=.6; g.settings.posAssist=.7; g.career.start();
          PERKS.find(p=>p.id==='heavy_spin').apply(g);
          return near(g.settings.assist,.85) && near(g.settings.posAssist,.85);
        });
        check('completed career cannot be resurrected by end-of-frame save', () => {
          g.career.currentTournament=3; g.career.state='RUN_END';
          g.career.save(); return localStorage.getItem('topspin_career')===null;
        });
        check('legal net-cord serve is a let only after receiver bounce', () => {
          g.startMatch(2); g.setState(GS.RALLY); g.ball.lastHitBy=1; g.isServeBall=true;
          g.netTouched=true; g.serveBounces=0; g.rallyBounces=[];
          g.onBounce(1,3); const first=g.state===GS.RALLY; g.onBounce(-1,3);
          return first && g.state===GS.POINT && g.score.join()==='0,0' && !g.ball.live;
        });
        check('net serve that never reaches receiver loses a point', () => {
          g.startMatch(2); g.setState(GS.RALLY); g.ball.lastHitBy=1; g.isServeBall=true;
          g.netTouched=true; g.serveBounces=1; g.onFloor(); return g.score.join()==='0,1';
        });
        check('net-cord serve landing twice on server side is a fault', () => {
          g.startMatch(2); g.setState(GS.RALLY); g.ball.lastHitBy=1; g.isServeBall=true;
          g.netTouched=true; g.serveBounces=0; g.rallyBounces=[]; g.onBounce(1,3); g.onBounce(1,3);
          return g.score.join()==='0,1';
        });
        check('low-level AI impact preserves solver launch velocity/spin', () => {
          for (const level of [0,1]) {
            g.startMatch(level); g.isServeBall=true;
            V3.set(g.ball.v,.2,-2,6); V3.set(g.ball.w,180,20,0);
            const before=[g.ball.v.x,g.ball.v.y,g.ball.v.z,g.ball.w.x,g.ball.w.y,g.ball.w.z].join();
            const r=makeRacket(-1,'SERVE_FAST',{quality:1}); g.applyHit(-1,r,V3.clone(g.ball.p),1,{});
            if (before!==[g.ball.v.x,g.ball.v.y,g.ball.v.z,g.ball.w.x,g.ball.w.y,g.ball.w.z].join()) return false;
          } return true;
        });
        check('initialized music climax and emotional winner effects cannot interrupt updates', () => {
          g.startDemo(2);g.audio.init();g.audio.setMuted(false);
          g.music._triggerClimax();
          g.emotion._onWinner(g);
          g.music._playResolution(MUSIC_STATE.RESOLUTION_WIN);
          g.audio.setMuted(true);g.returnToMenu();return true;
        });
        check('miss playback system is absent, not hidden', () => {
          return !document.querySelector('#debugMissesModal,#debugReplayHud,#pauseDebugMisses,#btnDebugMisses') &&
            ['watchMiss','recordMissedPoint','playAllMissesSequential'].every(k=>typeof g[k]==='undefined') && !('missedRallies' in g);
        });
        check('recognized swipe without contact stays in the journal and never creates a hit label', () => {
          g.startMatch(2);g.setState(GS.RALLY);g.ball.live=false;
          g.swipe.down(.5,.7,g.time-.1);g.swipe.move(.52,.5,g.time-.05);g.swipe.up(.54,.3,g.time);g.swipeReleasedAt=g.time;
          g.updateShotDiagnostics();
          if(!g.shotJournal.latest.valid || g.shotJournal.latest.contact)return false;
          g.time+=.4;g.strokeTime+=.4;g.updateShotDiagnostics();g.ui.syncShotFeedback();
          const view=shotFeedbackView(g.shotJournal.latest);
          const ok=g.shotJournal.latest.outcome==='no_contact' && view.status==='Нет контакта' && !view.metrics &&
            g.ui.hitLabels.length===0 && !document.querySelector('#shot');
          g.returnToMenu();return ok;
        });
        check('both confirmed contacts populate the common HUD while the player journal stays independent', () => {
          g.startMatch(2);g.career.stop();g.setState(GS.RALLY);g.setPaused(false);g.isServeBall=false;g.ball.live=false;
          const sw=new SwipeTracker();sw.down(.5,.7,0);sw.move(.52,.5,.05);sw.up(.54,.3,.1);
          g.swipe.down(.5,.7,g.time);
          const r=deriveStroke(sw.lastReleased,{side:1,grip:'shakehand',forehand:true,ball:{y:1,z:1.5},ballSpin:V3.new(),ballSpeed:6,movePitch:-.15});
          V3.set(g.ball.v,0,1,-6);V3.set(g.ball.w,-TAU*12,TAU*3,0);
          const contact=V3.new(.14,1.09,1.45);
          g.applyHit(1,r,contact,.85,null);
          const entry=g.shotJournal.latest;
          if(!entry.contact || entry.outcome!=='pending' || !near(entry.contact.spin.topRps,12))return false;
          const first=g.getMatchSnapshot().contacts[0];
          if(!first || first.stroke!==r.stroke.id || !near(first.rps,entry.contact.spin.totalRps) ||
            !near(first.kmh,V3.len(g.ball.v)*3.6) || g.ui.hitLabels.length!==0)return false;
          const paint=[],ctx=g.ui.fxg,fill=ctx.fillText;
          ctx.fillText=function(text,x,y){paint.push({text,x,y,font:this.font,color:this.fillStyle});return fill.call(this,text,x,y);};
          try {g.ui.drawShotLabels(ctx,g.ui.fx.width,g.ui.fx.height,g.ui.dpr);}
          finally {ctx.fillText=fill;}
          if(paint.length!==0)return false;
          g.netTouched=true;g.shotJournal.net();
          if(entry.outcome!=='pending')return false;
          g.onBounce(-1,2,null);g.ui.syncShotFeedback();
          if(entry.outcome!=='table' || shotFeedbackView(entry).status!=='На стол' ||
            g.getMatchSnapshot().contacts[0].eventId!==first.eventId)return false;
          g.applyHit(-1,r,V3.clone(g.ball.p),.85,null);
          const latest=g.getMatchSnapshot(),second=latest.contacts[1];
          const ok=entry.outcome==='table' && g.shotJournal.records.length===1 && g.ui.hitLabels.length===0 &&
            second && second.side===-1 && second.eventId>first.eventId && latest.contacts[0].eventId===first.eventId &&
            !g.ui.showShot(g.lastShotInfo) && !document.querySelector('#shot');
          g.returnToMenu();return ok;
        });
        check('five consecutive match/replay/restart cycles release old clips and callbacks', () => {
          for(let match=0;match<5;match++) {
            g.startDemo(2);
            if(g.moments.kept.length || g.moments.lastClip || g.replayer.onEnd || g.replayer.moment)return false;
            for(let i=0;i<4;i++)g.moments.push(g.time+i/30,g);
            const clip=g.moments.captureClip(g.time+.1);
            const moment={...clip,shots:3,speed:30,spin:4,finish:'DRIVE',winner:1};
            g.setState(GS.MATCH_END);
            for(let view=0;view<3;view++) {
              let completed=0;
              g.watchMoment(moment,true,()=>completed++);
              for(let i=0;i<200 && g.replayer.on;i++)g.replayer.update(.1,g);
              if(g.state!==GS.MATCH_END || completed!==1 || g.replayer.moment)return false;
            }
            g.returnToMenu();
            if(g.replayer.on || g.replayer.onEnd || g.replayer.moment || g.state!==GS.MENU)return false;
          }
          return true;
        });
        check('demo cannot farm currency and match statistics', () => {
          g.startDemo(2); g.matchWinner=1; const coins=g.profile.data.coins, matches=g.profile.data.stats.matches;
          g.settleMatch(); return g.profile.data.coins===coins && g.profile.data.stats.matches===matches;
        });
        for (const level of [0,1,2,3,4]) check(`full demo match finishes with finite state, level ${level}`, () => {
          g.settings.targetScore=5; g.startDemo(level);
          for(let i=0;i<60*180 && g.state!==GS.MATCH_END;i++) g.update(1/60);
          return g.state===GS.MATCH_END && Math.max(...g.score)>=5 &&
            [g.ball.p.x,g.ball.p.y,g.ball.p.z,g.time].every(Number.isFinite);
        });
        g.returnToMenu(); g.paused = true;
        return results;
      });
      for (const r of results) { console.log(`${r.ok ? 'PASS' : 'FAIL'} ${width}x${height}: ${r.name}${r.error ? ' — '+r.error : ''}`); count++; }
      failures.push(...results.filter(r => !r.ok).map(result => ({ viewport: `${width}x${height}`, ...result })));
      const frameBefore = await frame.evaluate(() => {
        const g=window.__game;
        g.startDemo(2);g.ball.live=false;g.setState(GS.RALLY);
        g.lastShotInfo={speed:100};g.emotion.lastBigMoment=g.time-3;
        return g.frame;
      });
      // Exercise the real RAF after asynchronous music init, not just a
      // synchronous direct update. Before the fix this lost its next frame.
      // Polling by timer (not 'raf') with a generous timeout: under
      // swiftshader the loop advances ~1 FPS and a throttled tab may not
      // tick RAF at all, which used to abort the suite before the mobile
      // viewport ever ran. The assertion itself is unchanged.
      await frame.waitForFunction(before => window.__game.frame > before+4, { timeout: 180000, polling: 250 }, frameBefore);
      await frame.evaluate(() => { window.__game.returnToMenu();window.__game.paused=true; });
      console.log(`PASS ${width}x${height}: real animation loop survives winner effect after music initialization`);count++;
      await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
      await frame.waitForFunction(() => window.__game && window.__game.reducedMotion, { timeout: 60000, polling: 250 });
      const reducedMotionWorks = await frame.evaluate(() => {
        const g = window.__game;
        g.shake = 0; g.shakeIt(.8);
        const noShake = g.shake === 0;
        const camera = [g.camPos.x, g.camPos.y, g.camPos.z, g.camLook.x, g.camLook.y, g.camLook.z, g.fov];
        g.replayer.on = true; g.updateCameraReplay(1 / 60); g.replayer.on = false;
        const fixedCamera = camera.every((v, i) => Math.abs(v - [g.camPos.x, g.camPos.y, g.camPos.z, g.camLook.x, g.camLook.y, g.camLook.z, g.fov][i]) < 1e-8);
        g.particles.n=0;g.marks.length=0;g.emitParticles(0,0,0,4,.5,.4,.01,1,1,1);g.addMark(0,0,5);
        const noImpactVfx=g.particles.n===0 && g.marks.length===0;
        const oldTrail=g.settings.showTrail,oldHist=g.ball.hist;g.settings.showTrail=true;g.ball.hist=[0,1,0,.1,1,0,.2,1,0];g.buildTrail();
        const noTrail=g.scene.mesh.trail.count===0;g.settings.showTrail=oldTrail;g.ball.hist=oldHist;
        const oldRipples=g.ui.ripples.length;g.ui.ripple(.5,.5,'#fff');
        const noUiRipple=g.ui.ripples.length===oldRipples;g.ui._lastRibbon={pts:[],fade:1,col:'#fff'};g.ui.drawOverlay(1/60);
        const noUiRibbon=g.ui._lastRibbon===null;
        g.setState(GS.RALLY);g.ball.live=true;g.ball.lastHitBy=-1;
        V3.set(g.ball.p,0,PH.TABLE_Y+1,0);V3.set(g.ball.v,1,0,0);V3.zero(g.ball.w);
        g.R.post.radial=.5;g.R.post.flash=.2;
        const beforeX=g.ball.p.x,beforeTime=g.time;g.update(1/60);
        const physicsContinues=g.time>beforeTime && g.ball.p.x!==beforeX;
        const noPostFx=g.R.post.radial===0 && g.R.post.flash===0;
        g.returnToMenu();
        return g.reducedMotion && g.ui.reducedMotion && noShake && fixedCamera && noImpactVfx && noTrail &&
          noUiRipple && noUiRibbon && noPostFx && physicsContinues;
      });
      assert.equal(reducedMotionWorks, true, 'reduced motion suppresses optional camera, particle, trail, post-processing and UI movement while preserving ball simulation');
      count++; console.log(`PASS ${width}x${height}: reduced motion suppresses optional VFX and UI motion, physics remains active`);
      await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
      await frame.waitForFunction(() => window.__game && !window.__game.reducedMotion);
      await frame.evaluate(() => {
        const g=window.__game;
        g.profile.data.settings=JSON.parse('{"assist":-20,"hitZone":0,"volume":999,"sound":true,"sensitivity":"bad","difficulty":99,"camera":"missing","quality":"broken","targetScore":0,"__proto__":{"evil":true},"unknown":123}');
        g.profile.save(true);
      });
      await page.evaluate(() => {
        S.sfx=false;S.audioLevels.master=.13;saveNow();GameHost.syncSettings();
      });
      frame = await appFrame(page);
      assert.equal(await frame.evaluate(() => {
        const g = window.__game;
        return g.settings.hitZone === .85 && g.settings.assist === .85 && g.settings.difficulty === 2 &&
          CAMERA_ORDER.includes(g.settings.camera) && [5,11,21].includes(g.settings.targetScore) &&
          Number.isFinite(g.settings.sensitivity) && !g.settings.evil && !g.settings.unknown &&
          g.settings.volume === .13 && g.settings.audioLevels.master === .13 && !g.settings.sound;
      }), true, 'warm reload applies shell preferences, not poisoned legacy engine settings');
      count++; console.log(`PASS ${width}x${height}: warm reload restores shell preferences and ignores legacy engine settings`);
      let bounds = await (await page.$('#gamelayer iframe')).boundingBox();
      assert.ok(bounds, 'the production game frame must be visible');
      await page.mouse.click(bounds.x+bounds.width*.5,bounds.y+bounds.height*.65);
      await frame.waitForFunction(() => !!window.__game.audio.master);
      assert.equal(await frame.evaluate(() => {
        const a = window.__game.audio;
        return !!a.master && a.master.gain.value === 0;
      }), true, 'a real canvas gesture does not bypass saved shell mute');
      count++; console.log(`PASS ${width}x${height}: saved mute survives AudioContext creation`);
      await page.evaluate(() => { MODE = MODES.find(mode => mode.id === 'free'); });
      await frame.evaluate(()=>window.__game.startDemo(2));
      await page.mouse.move(bounds.x+bounds.width*.5,bounds.y+bounds.height*.65);await page.mouse.down();
      assert.equal(await frame.evaluate(()=>!window.__game.demoMode && !window.__game._demoGesture),true);
      await page.mouse.up();
      count++;console.log(`PASS ${width}x${height}: real mouse takes control from demo without a hidden autoplay toggle`);
      if (width >= 600) {
        await nativePaddleTrick(page, frame, bounds);
        count++; console.log(`PASS ${width}x${height}: native idle mouse circle tosses only the standard racket 540 degrees and retains the opposite face`);
      }
      const aimPoint=await frame.evaluate(()=>{
        const g=window.__game;g._testUpdate=g.update;g.update=()=>{};
        g.setState(GS.RALLY);g.server=-1;g.isServeBall=false;g.recenterT=0;g.rallyBounces=[1];
        V3.set(g.player.pos,0,1.05,1.5);V3.copy(g.player.prevPos,g.player.pos);V3.set(g.player.normal,0,0,-1);
        V3.copy(g.ball.p,g.player.pos);V3.set(g.ball.v,0,0,6);V3.zero(g.ball.w);g.ball.live=true;g.ball.lastHitBy=-1;
        g.player.lastHitT=g.time-1;g.shotJournal.reset();g.stats.shots=0;
        const p=g.project(g.ball.p),rect=g.canvas.getBoundingClientRect();return {x:rect.x+p.x*rect.width,y:rect.y+p.y*rect.height};
      });
      aimPoint.x+=bounds.x;aimPoint.y+=bounds.y;
      /* +180px, not +70: the world-scaled contact gate reaches
       * contactSideMousePx=64 * kx (up to ~96px at this depth), so +70 is
       * legitimately inside the zone now (press-zone.test.js pins both). */
      await page.mouse.move(aimPoint.x+180,aimPoint.y);await page.mouse.down();
      await frame.evaluate(()=>window.__game.time+=.05);
      await page.mouse.move(aimPoint.x,aimPoint.y-50,{steps:4});
      await frame.evaluate(()=>window.__game.time+=.05);await page.mouse.up();
      assert.equal(await frame.evaluate(()=>{
        const g=window.__game;if(!g.swipe.pressZone || g.swipe.pressZone.accepted)return false;
        g.tryPlayerHit(V3.clone(g.ball.p));return g.ball.lastHitBy===-1 && g.shotJournal.latest.outcome==='outside';
      }),true,'outside real pointer-down must not be rescued by moving into the zone or by CCD');
      await page.mouse.move(aimPoint.x,aimPoint.y);await page.mouse.down();
      assert.equal(await frame.evaluate(()=>window.__game.ball.lastHitBy),-1,'real mouse down must allow a drag before choosing a tap');
      await frame.evaluate(()=>window.__game.time+=.1);await page.mouse.up();
      assert.equal(await frame.evaluate(()=>{
        const g=window.__game,shot=g.shotJournal.latest;
        const hit=shot.pressZone.accepted && shot.contact.incoming.gesture.tap && g.ball.lastHitBy===1 && g.stats.shots===1;
        // The same click cannot return another ball without a fresh press.
        g.ball.lastHitBy=-1;g.rallyBounces=[1];V3.copy(g.ball.p,g.player.pos);V3.set(g.ball.v,0,0,6);
        g.tryPlayerHit(V3.clone(g.ball.p));
        return !!hit && g.ball.lastHitBy===-1 && !g.anticipation.active;
      }),true,'inside a legal capture window a quick click returns the ball exactly once');
      /* g.update заморожен, значит игровое время стоит и между шагами мыши:
       * весь проход свайпа через мяч попадает в 90-мс кулдаун предыдущего
       * контакта и отбрасывается ДО расчёта удара (замер: sinceHit 0.05 на
       * всех in-range сэмплах, последний шаг уже 0.30 м от мяча при радиусе
       * захвата 0.22). Следующий входящий — это новый розыгрыш, поэтому его
       * изолируем как вживую: время последнего контакта уходит в прошлое, а
       * чужой ω от предыдущей атаки сбрасывается. Саму 90-мс защиту движка
       * проверяем отдельным сценарием ниже, а не таймингом этого теста. */
      await frame.evaluate(()=>{const g=window.__game;g.player.lastHitT=g.time-1;V3.zero(g.ball.w);});
      await page.mouse.move(aimPoint.x,aimPoint.y+80);await page.mouse.down();
      await frame.evaluate(()=>window.__game.time+=.05);await page.mouse.move(aimPoint.x,aimPoint.y-70,{steps:4});
      await frame.evaluate(()=>window.__game.time+=.05);await page.mouse.up();
      const freshMiss = await frame.evaluate(()=>{
        const g=window.__game,shot=g.shotJournal.latest;
        const hit=g.ball.lastHitBy===1 && shot.contact && !shot.contact.incoming.gesture.tap;
        /* Сообщение об отказе должно говорить ЧЕМ: без этого «свежий жест не
         * стал ударом» приходится воспроизводить весь прогон. При отсутствии
         * контакта в shot.contact брать нечего, поэтому просим метрики самого
         * жеста, ближайший сэмпл захвата, причину которую движок выдал бы сам
         * (missReason) и состояние кулдауна — ранние выходы из tryInputHit
         * иначе приходится восстанавливать по всему прогону. */
        const info=hit?null:{hitBy:g.ball.lastHitBy,shots:g.stats.shots,outcome:shot&&shot.outcome,
          reason:(shot&&shot.reason)||(shot&&g.shotJournal.missReason(shot)),stroke:shot&&shot.strokeId,
          contact:!!(shot&&shot.contact),sinceHit:+(g.time-g.player.lastHitT).toFixed(3),
          tap:shot&&shot.contact&&shot.contact.incoming.gesture.tap,
          zone:shot&&shot.pressZone&&{accepted:shot.pressZone.accepted,reason:shot.pressZone.reason},
          gesture:shot&&shot.gestureMetrics&&{dx:+shot.gestureMetrics.dx.toFixed(3),
            dy:+shot.gestureMetrics.dy.toFixed(3),samples:shot.gestureMetrics.samples},
          closest:shot&&shot.closest&&{lateral:+shot.closest.lateral.toFixed(3),radius:+shot.closest.radius.toFixed(3),
            depthGap:shot.closest.depthGap&&+shot.closest.depthGap.toFixed(3),
            depthLimit:shot.closest.depthLimit&&+shot.closest.depthLimit.toFixed(3)},
          assist:shot&&shot.contact&&shot.contact.assist&&{valid:shot.contact.assist.valid,soft:shot.contact.assist.softened}};
        g.update=g._testUpdate;delete g._testUpdate;return info;
      });
      assert.equal(freshMiss,null,'inside real pointer-down plus fresh motion can make a physical hit '+JSON.stringify(freshMiss));
      count++;console.log(`PASS ${width}x${height}: real clicks and swipes hit once inside the capture window; outside starts stay rejected`);

      /* Отдельный сценарий про 90-мс блокировку повторного удара. Выше по
       * тексту она сознательно обходится таймингом фикстуры (иначе замороженное
       * время съедало весь проход мыши через мяч), значит именно здесь она и
       * есть предмет проверки: свежее нажатие внутри блокировки не бьёт, тот же
       * жест после её истечения бьёт. */
      const cool=await frame.evaluate(()=>{
        const g=window.__game;g._coolUpdate=g.update;g.update=()=>{};g.cancelInput();
        g.setState(GS.RALLY);g.server=-1;g.isServeBall=false;g.recenterT=0;g.rallyBounces=[1];
        V3.set(g.player.pos,0,1.05,1.5);V3.copy(g.player.prevPos,g.player.pos);V3.set(g.player.normal,0,0,-1);
        V3.copy(g.ball.p,g.player.pos);V3.set(g.ball.v,0,0,6);V3.zero(g.ball.w);g.ball.live=true;g.ball.lastHitBy=-1;
        g.player.lastHitT=g.time;g.shotJournal.reset();g.stats.shots=0;
        const p=g.project(g.ball.p),r=g.canvas.getBoundingClientRect();return {x:r.x+p.x*r.width,y:r.y+p.y*r.height};
      });
      cool.x+=bounds.x;cool.y+=bounds.y;
      await page.mouse.move(cool.x,cool.y+40);await page.mouse.down();
      await frame.evaluate(()=>window.__game.time+=.02);await page.mouse.move(cool.x,cool.y-40,{steps:3});
      assert.equal(await frame.evaluate(()=>window.__game.ball.lastHitBy),-1,'a fresh press inside the 90 ms re-hit lock must not strike');
      await page.mouse.up();
      await frame.evaluate(()=>{const g=window.__game;g.ball.lastHitBy=-1;g.rallyBounces=[1];V3.copy(g.ball.p,g.player.pos);V3.set(g.ball.v,0,0,6);V3.zero(g.ball.w);g.time+=.1;});
      await page.mouse.move(cool.x,cool.y+40);await page.mouse.down();
      await frame.evaluate(()=>window.__game.time+=.02);await page.mouse.move(cool.x,cool.y-40,{steps:3});
      const expiredHit=await frame.evaluate(()=>{const g=window.__game;const r=g.ball.lastHitBy===1&&g.shotJournal.latest&&!!g.shotJournal.latest.contact;
        g.update=g._coolUpdate;delete g._coolUpdate;return !!r;});
      await page.mouse.up();
      assert.equal(expiredHit,true,'the same gesture must strike once the 90 ms re-hit lock has expired');
      count++;console.log(`PASS ${width}x${height}: the re-hit lock blocks a fresh press only while it is active`);

      if (width < 600) {
        const touchPoint=await frame.evaluate(()=>{
          const g=window.__game;g._testUpdate=g.update;g.update=()=>{};g.cancelInput();
          g.setPaused(false);g.setState(GS.RALLY);g.server=-1;g.isServeBall=false;g.recenterT=0;g.rallyBounces=[1];
          V3.set(g.player.pos,0,1.05,1.5);V3.copy(g.player.prevPos,g.player.pos);V3.set(g.player.normal,0,0,-1);
          V3.copy(g.ball.p,g.player.pos);V3.set(g.ball.v,0,0,6);V3.zero(g.ball.w);g.ball.live=true;g.ball.lastHitBy=-1;
          g.player.lastHitT=g.time-1;g.shotJournal.reset();g.stats.shots=0;
          const p=g.project(g.ball.p),r=g.canvas.getBoundingClientRect();return {x:r.left+p.x*r.width,y:r.top+p.y*r.height};
        });
        const touch=await page.touchscreen.touchStart(bounds.x+touchPoint.x,bounds.y+touchPoint.y);
        assert.equal(await frame.evaluate(()=>window.__game.ball.lastHitBy),-1,'actual touch down must allow a swipe before choosing a tap');
        await touch.end();
        /* The start/end pair above may be stamped seconds apart under
         * swiftshader (a rendered frame lands between the two input
         * tasks), which ages the tap out of compactFlickMaxSec through
         * no fault of the gesture. Fire a second pair down the CDP pipe
         * without awaiting between them so both input tasks land in one
         * burst and keep true tap spacing; the assertions are unchanged. */
        const touchCdp=await page.target().createCDPSession();
        try {
          const tapX=bounds.x+touchPoint.x, tapY=bounds.y+touchPoint.y;
          const down=touchCdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:tapX,y:tapY,id:1}]});
          const up=touchCdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
          await Promise.all([down,up]);
        } finally { await touchCdp.detach(); }
        assert.equal(await frame.evaluate(()=>{
          const g=window.__game,shot=g.shotJournal.latest;
          const ok=!!shot.contact && shot.contact.incoming.gesture.tap && g.ball.lastHitBy===1 && g.ball.v.z<0 && g.stats.shots===1 && !g.anticipation.active;
          g.update=g._testUpdate;delete g._testUpdate;return ok;
        }),true,'an actual touch tap returns a legal incoming ball toward the opponent');
        count++;console.log(`PASS ${width}x${height}: actual touchscreen tap returns the ball`);
      }

      try {
        count+=await horizontalInputs(page,frame,bounds,width<600?['mouse','touch']:['mouse']);
        console.log(`PASS ${width}x${height}: native horizontal drags create signed sidespin in rally and serve at both speeds`);
      }
      catch(error) {
        failures.push({viewport:`${width}x${height}`,name:'native horizontal input',error:error.message});
        console.error(`FAIL ${width}x${height}: native horizontal input: ${error.message}`);
      }

      await frame.evaluate(() => {
        const g=window.__game; g.server=1; g.prepServe(); g.camReset(); g.updateCamera(0);
        /* Камера подводится к мячу в самом рендер-цикле (updateCamera зовётся из
         * rAF), поэтому заморозка g.update её не останавливает: за пару
         * сотен миллисекунд живого цикла camPos уходит на 0.5 мм, camShiftY на
         * 0.6 мм — и тест ловит собственную сходимость камеры вместо реакции на
         * колесо. Гасим именно updateCamera: тогда любое изменение camPos/fov/
         * shift значит, что обработчик ввода написал их напрямую. */
        g._camUpdate=g.update;g._camStep=g.updateCamera;
        g.update=()=>{};g.updateCamera=()=>{};
      });
      await page.mouse.move(bounds.x+bounds.width*.5,bounds.y+bounds.height*.45);
      const zoom0=await frame.evaluate(()=>window.__game.settings.camZoom);
      await page.mouse.wheel({deltaY:-240});
      const zoomIn=await frame.evaluate(()=>window.__game.settings.camZoom);
      await page.mouse.wheel({deltaY:240});
      const zoomOut=await frame.evaluate(()=>window.__game.settings.camZoom);
      await page.mouse.down({button:'right'});
      await page.mouse.move(bounds.x+bounds.width*.5,bounds.y+bounds.height*.45-35,{steps:4});
      await page.mouse.up({button:'right'});
      const cameraInput = await frame.evaluate(()=>{
        const g=window.__game;
        const out={pitch:g.settings.camPitch,swipe:g.swipe.active,down:g.pointerDown};
        g.update=g._camUpdate;delete g._camUpdate;
        g.updateCamera=g._camStep;delete g._camStep;return out;
      });
      assert.ok(zoomIn>zoom0 && zoomOut<zoomIn && cameraInput.pitch>0 && !cameraInput.swipe && !cameraInput.down,
        'wheel and right drag must change camera without striking: '+JSON.stringify({zoom0,zoomIn,zoomOut,cameraInput}));
      count++; console.log(`PASS ${width}x${height}: real wheel and right-drag adjust camera without a stroke`);
      if(width<600) {
        const cameraStart=await frame.evaluate(()=>{const g=window.__game;g.camReset();g.setState(GS.RALLY);g.cancelInput();g.stats.shots=0;
          return {pitch:g.settings.camPitch,zoom:g.settings.camZoom};});
        const cdp=await page.createCDPSession(), timestamp=Date.now()/1000;
        const p=(id,x,y)=>({id,x:bounds.x+x,y:bounds.y+y});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p(1,140,400)],timestamp});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p(1,140,400),p(2,240,400)],timestamp:timestamp+.02});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[p(1,110,350),p(2,270,350)],timestamp:timestamp+.04});
        // Touch delivery goes through the compositor; CDP acknowledgement does not mean both pointer moves ran.
        await frame.waitForFunction(({pitch,zoom})=>{const s=window.__game.settings;return s.camPitch===pitch && s.camZoom===zoom;},
          {timeout:10000},{pitch:cameraStart.pitch+4,zoom:cameraStart.zoom*1.6});
        const during=await frame.evaluate(()=>({pitch:window.__game.settings.camPitch,zoom:window.__game.settings.camZoom,shots:window.__game.stats.shots,active:window.__game.swipe.active}));
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[p(2,270,350)],timestamp:timestamp+.06});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[p(2,270,300)],timestamp:timestamp+.08});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[],timestamp:timestamp+.10});
        const t2=timestamp+.20;
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p(3,110,350)],timestamp:t2});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p(3,110,350),p(4,270,350)],timestamp:t2+.02});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[p(3,145,400),p(4,235,400)],timestamp:t2+.04});
        await frame.waitForFunction(({pitch,zoom})=>{const s=window.__game.settings;return s.camPitch===pitch && s.camZoom===zoom;},
          {timeout:10000},{pitch:cameraStart.pitch,zoom:cameraStart.zoom*.9});
        const pinchIn=await frame.evaluate(()=>({pitch:window.__game.settings.camPitch,zoom:window.__game.settings.camZoom}));
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[],timestamp:t2+.06});
        await cdp.detach();
        const after=await frame.evaluate(()=>({shots:window.__game.stats.shots,active:window.__game.swipe.active,down:window.__game.pointerDown}));
        assert.ok(during.pitch>cameraStart.pitch && during.zoom>cameraStart.zoom && pinchIn.pitch<during.pitch && pinchIn.zoom<during.zoom && !during.active && during.shots===0 && after.shots===0 && !after.active && !after.down,
          'native two-finger gesture changes camera without a stroke: '+JSON.stringify({cameraStart,during,pinchIn,after}));
        count++;console.log(`PASS ${width}x${height}: native two-finger pan and pinch cannot strike`);
      }
      await frame.evaluate(()=>window.__game.camReset());
      await frame.evaluate(()=>{window.__game.setCameraPreset('DYNAMIC');window.__game.updateCamera(0);});
      await page.keyboard.press('c');
      await frame.evaluate(()=>window.__game.updateCamera(0));
      assert.equal(await frame.evaluate(()=>window.__game.settings.camera===CAMERA_ORDER[0] &&
        window.__game.camRig.mode==='BROADCAST'),true);
      count++; console.log(`PASS ${width}x${height}: C restores the default framing`);

      /* A serve is one click. During the 0.3 s glide home the click used to
       * be queued and then thrown away because the button was already up by
       * the next frame — the player pressed and nothing happened. */
      if (width >= 600) {
        await frame.evaluate(() => {
          const g = window.__game; g.replayer.stop(); g.recenterT = 0.30;
          g.server = 1; g.prepServe();
        });
        await page.mouse.move(bounds.x+bounds.width*.5,bounds.y+bounds.height*.55);
        await page.mouse.click(bounds.x+bounds.width*.5,bounds.y+bounds.height*.55);
        /* The glide is 0.3 s of GAME time; a headless, non-focused tab runs
         * the clock several times slower than the wall, so poll the state
         * instead of guessing a sleep. */
        const tossed = await frame.waitForFunction(
          () => window.__game.state === GS.SERVE_TOSS && window.__game.ball.live,
          { timeout: 8000 }).then(() => true).catch(() => false);
        assert.equal(tossed, true, 'a single click during the glide home did not start the toss');
        count++; console.log(`PASS ${width}x${height}: one quick click serves, even during the glide home`);
        await frame.evaluate(() => { const g = window.__game; g.ball.live = false; g.server = 1; g.prepServe(); });
      }
      const audioRender = await frame.evaluate(async () => {
        const context = new OfflineAudioContext(2, 44100 * 4, 44100);
        const a = new AudioEngine(); a.ctx=context;a.ok=true;a.muted=false;
        a.bus=context.createGain();a.bus.connect(context.destination);
        a.ambientBus=context.createGain();a.ambientBus.connect(context.destination);
        a._noiseBuf=context.createBuffer(1,44100*2,44100);
        const noise=a._noiseBuf.getChannelData(0);for(let i=0;i<noise.length;i++)noise[i]=Math.random()*2-1;
        a.applause(1.6);a.onRallyHit(4);
        const scheduled=a._audienceSources.size;
        const buffer=await context.startRendering();let energy=0,peak=0,tail=0;
        for(let channel=0;channel<2;channel++) {
          const data=buffer.getChannelData(channel);
          for(let i=0;i<data.length;i++) {
            if(!Number.isFinite(data[i]))return {finite:false};
            energy+=data[i]*data[i];peak=Math.max(peak,Math.abs(data[i]));
            if(i>44100*3)tail+=data[i]*data[i];
          }
        }
        return {finite:true,scheduled,energy,peak,tail,remaining:a._audienceSources.size};
      });
      assert.equal(audioRender.finite,true);assert.equal(audioRender.scheduled,38);
      assert.ok(audioRender.energy>0 && audioRender.peak>0 && audioRender.peak<.25);
      assert.equal(audioRender.tail,0);assert.equal(audioRender.remaining,0);
      count++;console.log(`PASS ${width}x${height}: small audience renders finite unclipped stereo, ends in silence and cleans up`);
      // UI interactions run through the same production shell as the physics checks.
      frame = await appFrame(page, { match: { free: true, sessionKind: 'free' } });
      await frame.evaluate(() => { const g=window.__game;g.swipe.down(.5,.8,g.time);g.pointerDown=true; });
      await shellClick(page,'[data-act=pause]');
      await frame.waitForFunction(() => window.__game.paused);
      assert.equal(await frame.evaluate(() => {
        const g=window.__game;g.ui.syncNativeCursor();
        return !g.swipe.active && !g.pointerDown && getComputedStyle(g.canvas).cursor==='default';
      }),true,'host pause cancels the gesture and restores the cursor');
      await shellClick(page,'.sheet-wrap.open [data-a=settings]');
      assert.equal(await frame.evaluate(() => window.__game.paused),true,'opening settings must not resume through bubbling');
      const soundBefore=await page.evaluate(() => S.sfx);
      await shellClick(page,'.sheet-wrap.open [data-k=sfx]');
      await frame.waitForFunction(before => window.__game.settings.sound===!before,{},soundBefore);
      assert.equal(await page.$eval('.sheet-wrap.open [data-k=sfx]',el=>el.getAttribute('aria-pressed')),String(!soundBefore));
      assert.equal(await frame.evaluate(() => window.__game.paused),true,'changing a shell preference keeps the game paused');
      if(width>620) {
        await shellClick(page,'.sheet-wrap.open [data-a=fs]');
        await page.waitForFunction(()=>!!document.fullscreenElement);
        assert.equal(await page.evaluate(()=>document.fullscreenElement===document.documentElement),true);
        await page.setViewport({width:1920,height:1080});
        await frame.waitForFunction(() => innerWidth===1920 && innerHeight===1080);
        assert.equal(await frame.evaluate(()=>{
          const g=window.__game;g.camReset();for(let i=0;i<80;i++)g.updateCamera(.1);
          const b=tableScreenBounds(g.camVP);
          return b.top>0 && b.bottom<1 && b.left>0 && b.right<1 && opponentScreenTop(g.camVP)>=CAMERA_HEADROOM-.001;
        }),true);
        await shellClick(page,'.sheet-wrap.open [data-a=fs]');
        await page.waitForFunction(()=>!document.fullscreenElement);
        await page.setViewport({width,height});
        count++;console.log(`PASS ${width}x${height}: shell fullscreen control and 1920x1080 framing`);
      }
      assert.equal(await page.evaluate(async()=>{
        const app=document.documentElement, request=app.requestFullscreen;
        app.requestFullscreen=async()=>{throw new Error('Embedding policy denied fullscreen');};
        try {await TGX.toggleFullscreen();return !document.fullscreenElement;}
        finally {app.requestFullscreen=request;}
      }),true);
      assert.equal(await frame.evaluate(() => Number.isFinite(window.__game.R.aspect())),true);
      count++;console.log(`PASS ${width}x${height}: rejected fullscreen leaves a working viewport`);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !Sheet.cur);
      await frame.waitForFunction(() => !window.__game.paused);
      assert.equal(await frame.evaluate(() => {const g=window.__game;g.ui.syncNativeCursor();return getComputedStyle(g.canvas).cursor==='none';}),true);
      count++;console.log(`PASS ${width}x${height}: shell pause, settings, sound and resume preserve input/cursor state`);
      await page.evaluate(()=>GameHost.send('cal',{k:'camZoom',v:50}));
      await frame.waitForFunction('window.__game._cal.camZoom === .5 && window.__game.settings.camZoom === 1',{timeout:10000});
      count++;console.log(`PASS ${width}x${height}: standard shell calibration has neutral camera zoom`);
      await page.evaluate(()=>{GameHost.send('cal',{k:'camZoom',v:100});GameHost.send('cal',{k:'camHeight',v:100});});
      await frame.waitForFunction('window.__game.settings.camZoom === 1.8 && window.__game.settings.camPitch === 16',{timeout:10000});
      assert.equal(await frame.evaluate(()=>{
        const g=window.__game;g.updateCamera(4);g.updateCamera(0);
        const vp=rigViewProj(g.camRig,g.R.aspect()),table=tabletopBounds(vp),P=CAMERA_PRESETS[g.settings.camera];
        return table.top >= P.topMin-.004 && opponentScreenTop(vp)>=CAMERA_HEADROOM-.004;
      }),true,`shipped shell ${width}x${height}: retained calibration must not hide the opponent`);
      count++;console.log(`PASS ${width}x${height}: retained shell camera calibration keeps the table and opponent visible`);
      await page.evaluate(()=>{GameHost.send('cal',{k:'camZoom',v:50});GameHost.send('cal',{k:'camHeight',v:50});});
      await frame.waitForFunction('window.__game.settings.camZoom === 1 && window.__game.settings.camPitch === 0',{timeout:10000});
      // The inspector is intentionally locked in ranked matches. Exercise the
      // actual shell control in free play, where slow motion is permitted.
      await page.evaluate(()=>GameHost.send('match',{diff:2,target:11,free:true,sessionKind:'free'}));
      await page.waitForFunction("GameHost.inspector?.allowed && !document.querySelector('[data-act=slowmo]').disabled",{timeout:10000});
      await shellClick(page,'[data-act=slowmo]');
      await frame.waitForFunction('window.__game.inspectSlowmo === true',{timeout:10000});
      bounds=await (await page.$('#gamelayer iframe')).boundingBox();
      const point=await frame.evaluate(()=>{
        const g=window.__game;g.update=()=>{};g.cancelInput();g.setPaused(false);g.setState(GS.RALLY);
        g.server=-1;g.isServeBall=false;g.recenterT=0;g.rallyBounces=[1];
        V3.set(g.player.pos,0,1.05,1.5);V3.copy(g.player.prevPos,g.player.pos);V3.set(g.player.normal,0,0,-1);
        V3.copy(g.ball.p,g.player.pos);V3.set(g.ball.v,0,0,6);V3.zero(g.ball.w);g.ball.live=true;g.ball.lastHitBy=-1;
        g.player.lastHitT=g.time-1;g.shotJournal.reset();g.stats.shots=0;
        // Observe pointerdown in the same event dispatch. A round trip to the
        // test process between touchStart and touchEnd can turn a tap into a
        // long hold on a busy browser, even though simulation is frozen.
        g.canvas.addEventListener('pointerdown',()=>{window.__testDownShots=g.stats.shots;},{once:true});
        // Finish any cinematic camera interpolation before targeting the canvas.
        g.updateCamera(4);g.updateCamera(0);
        const p=g.project(g.ball.p),r=g.canvas.getBoundingClientRect();return {x:r.left+p.x*r.width,y:r.top+p.y*r.height};
      });
      if(width<600) {
        // Keep the hardware tap short even if Chromium takes a long time to
        // process the pointerdown handler before acknowledging the CDP call.
        const cdp=await page.createCDPSession(), timestamp=Date.now()/1000;
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:bounds.x+point.x,y:bounds.y+point.y,id:1}],timestamp});
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[],timestamp:timestamp+.08});
        await cdp.detach();
      } else {await page.mouse.move(bounds.x+point.x,bounds.y+point.y);await page.mouse.down();await page.mouse.up();}
      assert.equal(await frame.evaluate(()=>window.__testDownShots),0,'shipped shell down must not steal a swipe');
      assert.equal(await frame.evaluate(()=>{
        const g=window.__game,shot=g.shotJournal.latest;
        return !!shot.contact && shot.contact.incoming.gesture.tap && shot.pressZone.accepted &&
          g.ball.lastHitBy===1 && g.ball.v.z<0 && g.ball.trailGrade==='yellow' && g.stats.shots===1;
      }),true,`shipped shell ${width}x${height}: a confirmed click/tap returns the ball with slowmo enabled`);
      assert.equal(await frame.evaluate(()=>window.__game.stats.shots),1,'release must not repeat the shell contact');
      const contact=await frame.evaluate(() => window.__game.getMatchSnapshot().contacts[0]);
      await page.waitForFunction(expected => GameHost.matchSnapshot?.contacts[0]?.eventId===expected,{},contact.eventId);
      assert.equal(await page.$eval('.match-hud-contact[data-side="1"]',el=>el.style.getPropertyValue('--stroke')),
        await frame.evaluate(id=>STROKES[id].col,contact.stroke),'contact color is rendered by the production shell HUD');
      count++;console.log(`PASS ${width}x${height}: physical contact reaches the shell HUD without an iframe menu`);
      assert.deepEqual(errors,[],`shipped shell ${width}x${height}: uncaught exceptions`);
      count++;console.log(`PASS ${width}x${height}: shipped shell, slowmo control and actual click/tap through iframe`);
      await page.close();
    }
    assert.deepEqual(failures, [], 'physics regressions in the production application');
    console.log(`Browser: ${count} checks passed, desktop + mobile, no uncaught exceptions.`);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
