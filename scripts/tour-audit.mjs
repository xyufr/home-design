// Production bundle with test-only probes. No hooks are shipped in the application.
import { build, preview } from 'vite';
import { chromium, webkit } from 'playwright';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

const shots = {
  living: [6.36, 1.53, 4.16, 7.77, 1.18, 1.96, 63],
  sofa: [6.82, 1.24, 2.2, 8.64, 0.66, 3.04, 55],
  window: [7.89, 1.5, 2.1, 7.13, 1.49, 0.12, 58],
  corner: [7.49, 0.74, 1.7, 8.34, 0.33, 0.15, 52],
  master: [11.47, 1.52, 1.63, 10.3, 1, 3.03, 66],
  guest: [2.26, 1.5, 3.53, 0.81, 1, 1.45, 64],
  bath: [2.93, 1.52, 1.97, 4.02, 1.14, 1.26, 71],
};
const dir = process.argv[2] || 'docs/tour/local';
mkdirSync(dir, { recursive: true });
const outDir = mkdtempSync(tmpdir() + '/tour-audit-');
await build({
  logLevel: 'error',
  build: { outDir },
  plugins: [
    {
      name: 'tour-audit',
      enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('/src/main.tsx'))
          return (
            code +
            `
      import { useTour } from './store/tourStore';
      import * as perf from './lib/perfMonitor';
      import { addAfterEffect } from '@react-three/fiber';
      import { usePrefs } from './store/prefsStore';
      window.audit={useScene,useTour,...perf,saveProject,usePrefs};
      addAfterEffect(() => {
        const a=window.audit, gl=a.getPerfTarget()?.gl;
        if(!gl || !a.cam || !gl.info.render.calls) return;
        a.first ??= performance.now();
        if(a.capture && --a.capture===0) a.photo=gl.domElement.toDataURL('image/jpeg',.952);
        if(a.sample) a.sample(performance.now(),gl);
      });
    `
          );
        if (id.endsWith('/src/components/TourGuide.tsx'))
          return code.replace(
            'if (!cam || !root || !plan) return;',
            `
      if (!cam || !root || !plan) return;
      const a=window.audit;
      a.cam=cam;
      if(a.shot){
        root.visible=false;
        if(spotlightRef.current) spotlightRef.current.visible=false;
        cam.position.fromArray(a.shot);
        cam.lookAt(...a.shot.slice(3,6));
        cam.fov=a.shot[6]; cam.updateProjectionMatrix(); invalidate(); return;
      }`,
          );
      },
    },
  ],
});
const server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 0 } });
const browser = process.env.WEBKIT
  ? await webkit.launch()
  : await chromium.launch({ channel: process.env.CHANNEL || 'chrome', headless: !process.env.HEADED });
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, locale: 'zh-CN' });
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text().slice(0, 2000));
      console.error(errors.at(-1));
    }
  });
  await page.addInitScript(() => {
    localStorage.setItem('tour-voice-muted', '1');
    localStorage.setItem('tour-speed', '1.5');
    window.lost = 0;
    document.addEventListener('webglcontextlost', () => window.lost++, true);
  });
  if (process.env.VOICE)
    await page.addInitScript(() => {
      localStorage.setItem('irp-prefs', JSON.stringify({ state: { lang: 'zh' }, version: 0 }));
      window.voiceEvents = [];
      const original = speechSynthesis.speak;
      speechSynthesis.speak = function (u) {
        for (const type of ['start', 'end', 'error'])
          u.addEventListener(type, (e) => {
            voiceEvents.push({ type, language: u.lang, rate: u.rate, line: u.text, error: e.error });
          });
        return original.call(this, u);
      };
    });
  await page.goto(server.resolvedUrls.local[0] + '?demo');
  await page.waitForFunction(() => window.audit?.first, null, { timeout: 45000 });
  await page.waitForTimeout(3000);
  const mode = page.locator('.tour-chip[aria-pressed]');
  if ((await mode.count()) && (await mode.getAttribute('aria-pressed')) === 'false') {
    console.log('Auto started in Standard, selecting Realistic');
    await mode.click();
    await page.waitForTimeout(3000);
  }
  if (!process.env.QUICK) {
    const report = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const a = window.audit;
          const frames = [];
          let last;
          a.sample = (now, gl) => {
            if (last) frames.push([now - last, gl.info.render.calls, gl.info.render.triangles]);
            last = now;
            if (frames.length < 300) return;
            a.sample = null;
            const mean = (xs) => xs.reduce((x, y) => x + y, 0) / xs.length;
            const times = frames.map((f) => f[0]).sort((a, b) => b - a);
            const ctx = gl.getContext(),
              ext = ctx.getExtension('WEBGL_debug_renderer_info');
            const { width, height } = gl.domElement;
            resolve({
              gpu: ext && ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL),
              browser: navigator.userAgent,
              width,
              height,
              firstMs: a.first,
              frames: frames.length,
              fps: 1000 / mean(times),
              low: 1000 / mean(times.slice(0, Math.ceil(times.length * 0.01))),
              ms: mean(times),
              calls: mean(frames.map((f) => f[1])),
              triangles: mean(frames.map((f) => f[2])),
              ...gl.info.memory,
              heapMiB: performance.memory?.usedJSHeapSize / 1048576 || null,
              estimatedMiB: a.estimateWebGLMemoryMB(a.getPerfTarget().scene, a.shadowTelemetry.size, width, height),
              environmentSize: a.getPerfTarget().scene.environment?.image?.[0]?.width,
              additionalTargetsMiB: (a.extraTargetBytes?.get(a.getPerfTarget().scene) ?? 0) / 1048576,
              shadow: a.shadowTelemetry.size,
              lost: window.lost,
            });
          };
        }),
    );
    console.log(report);
    writeFileSync(dir + '/performance.json', JSON.stringify(report, null, 2) + '\n');
  }
  if (process.env.VOICE) {
    await page.locator('.tour-dot').first().click();
    await page.keyboard.press('m');
    await page.waitForFunction(() => voiceEvents.some((e) => e.type === 'end' || e.type === 'error'), null, {
      timeout: 25000,
    });
    const speech = await page.evaluate(() => voiceEvents);
    console.log(speech);
    writeFileSync(dir + '/voice.json', JSON.stringify(speech, null, 2) + '\n');
    if (!speech.some((e) => e.type === 'end')) throw Error('Narration failed');
    await page.keyboard.press('m');
  }
  if (process.env.FULL) {
    await page.keyboard.press('r');
    await page.waitForFunction(() => audit.useTour.getState().stop === 0 && !audit.useTour.getState().pieceLabel);
    // Let the real clock run, without skipping stops or synthesising tour events.
    await page.evaluate(() => {
      const t = audit.useTour;
      const stats = (window.route = { rooms: [], pieces: [], frames: [], modes: [], lost: 0 });
      const record = (s) => {
        if (s.room && s.stop < s.total && !stats.rooms.includes(s.room)) stats.rooms.push(s.room);
        if (s.pieceLabel && !stats.pieces.includes(s.pieceLabel)) stats.pieces.push(s.pieceLabel);
      };
      t.subscribe(record);
      record(t.getState());
      let last;
      audit.sample = (now, gl) => {
        if (last) stats.frames.push(now - last);
        last = now;
        const mode = [gl.domElement.width, gl.domElement.height, audit.shadowTelemetry.size].join('/');
        if (stats.modes.at(-1) !== mode) stats.modes.push(mode);
      };
    });
    for (let i = 0; i < 4; i++) {
      await page.waitForFunction(
        (i) => audit.useTour.getState().stop === i && !!audit.useTour.getState().pieceLabel,
        i,
        { timeout: 100000 },
      );
      await page.waitForTimeout(1500);
      console.log('Room', i + 1, await page.evaluate(() => audit.useTour.getState().pieceLabel));
      await page.screenshot({ path: dir + '/tour-' + i + '.jpg', quality: 87 });
    }
    await page.waitForFunction(
      () => audit.useTour.getState().progress === 1 && audit.useTour.getState().stop === 4,
      null,
      { timeout: 100000 },
    );
    const result = await page.evaluate(() => {
      audit.sample = null;
      const { frames, ...stats } = window.route;
      frames.sort((a, b) => b - a);
      const fps = (xs) => (1000 * xs.length) / xs.reduce((x, y) => x + y, 0);
      return {
        ...stats,
        frames: frames.length,
        fps: fps(frames),
        low: fps(frames.slice(0, Math.ceil(frames.length * 0.01))),
        lost: window.lost,
      };
    });
    console.log(result);
    writeFileSync(dir + '/route.json', JSON.stringify(result, null, 2) + '\n');
    if (result.rooms.length !== 4 || result.lost) throw Error('Route incomplete');
  }
  if (process.env.CHECK) {
    const wait = (condition) => page.waitForFunction(condition, null, { timeout: 20000 });
    const state = () =>
      page.evaluate(() => {
        const t = audit.useTour.getState();
        return { stop: t.stop, playing: t.playing, speed: t.speed, mode: t.cameraMode };
      });
    if (process.env.FULL) await page.keyboard.press('r');
    await wait(() => audit.useTour.getState().playing && audit.useTour.getState().stop === 0);
    await page.locator('.tour-play-btn').click();
    await wait(() => !audit.useTour.getState().playing);
    const start = await page.evaluate(() => audit.cam.quaternion.toArray());
    await page.mouse.move(900, 510);
    await page.mouse.down();
    await page.mouse.move(1050, 530, { steps: 10 });
    await page.mouse.up();
    await page.waitForFunction((q) => Math.abs(audit.cam.quaternion.y - q[1]) > 0.08, start);
    await page.keyboard.press('Space');
    await wait(() => audit.useTour.getState().playing);
    await page.locator('.tour-chip').first().click();
    await wait(() => audit.useTour.getState().speed === 2);
    await page.locator('.tour-chip').nth(1).click();
    await wait(() => audit.useTour.getState().cameraMode === 'follow');
    console.log('controls', await state());
    await page.locator('.tour-dot').nth(1).click();
    await wait(() => audit.useTour.getState().stop === 1);
    await page.keyboard.press('ArrowLeft');
    await wait(() => audit.useTour.getState().stop === 0);
    await page.keyboard.press('ArrowRight');
    await wait(() => audit.useTour.getState().stop === 1);
    await page.keyboard.press('Space');
    await wait(() => !audit.useTour.getState().playing);
    await page.evaluate(() => {
      const { gl, scene } = audit.getPerfTarget();
      audit.monitor = new audit.PerfCollector(gl, scene);
    });
    await page.waitForTimeout(1000);
    const monitor = await page.evaluate(() => {
      const snap = audit.monitor.sample();
      audit.monitor.dispose();
      return {
        fps: snap.fps,
        calls: snap.drawCalls,
        actual: audit.getPerfTarget().gl.info.render.calls,
        gpuMiB: snap.gpuMemMB,
      };
    });
    console.log('monitor', monitor);
    if (!monitor.fps || monitor.calls !== monitor.actual || !monitor.calls)
      throw Error('Composite frame monitor mismatch');
    const cycles = [];
    const toggle = page.locator('.tour-chip[aria-pressed]');
    for (let i = 0; i < 6; i++) {
      await toggle.click();
      await page.waitForTimeout(900);
      cycles.push(
        await page.evaluate(() => {
          const t = audit.getPerfTarget();
          let compressed = false;
          t.scene.traverse((o) => {
            if (o.material?.name === 'wall-paint' && o.material.normalMap?.isCompressedTexture) compressed = true;
          });
          return {
            realistic: document.querySelector('.tour-chip[aria-pressed]').getAttribute('aria-pressed'),
            compressed,
            ...t.gl.info.memory,
            programs: t.gl.info.programs.length,
            lost: window.lost,
          };
        }),
      );
    }
    console.log(cycles);
    // Keep the manual Realistic override and verify its three budgets, including real shadow targets.
    const tiers = [];
    for (const [tier, size] of [
      ['low', 1024],
      ['medium', 1536],
      ['auto', 2048],
    ]) {
      await page.evaluate((t) => audit.usePrefs.getState().setRenderQuality(t), tier);
      await page.waitForFunction((n) => {
        let width;
        audit.getPerfTarget().scene.traverse((o) => {
          if (o.isDirectionalLight) width = o.shadow.map?.width;
        });
        return width === n;
      }, size);
      await page.waitForTimeout(1100);
      tiers.push(
        await page.evaluate((tier) => {
          const { scene } = audit.getPerfTarget();
          return {
            tier,
            shadow: audit.shadowTelemetry.size,
            extraMiB: audit.extraTargetBytes.get(scene) / 1048576,
            sky: scene.background?.image?.width,
            lost: window.lost,
          };
        }, tier),
      );
    }
    console.log('tiers', tiers);
    if (!tiers.every((t) => t.extraMiB > 0 && !t.lost)) throw Error('Quality tier regression');
    await page.keyboard.press('Escape');
    await page.evaluate(() => audit.useScene.getState().setViewMode('perspective'));
    await wait(() => !audit.useTour.getState().plan && audit.getPerfTarget()?.scene.background?.isColor);
    for (const mode of ['split', '2d', '3d', 'split', '3d']) {
      await page.evaluate((m) => audit.useScene.getState().setLayout(m), mode);
      await page.waitForFunction(
        (m) =>
          audit.useScene.getState().layout === m &&
          (m === '2d' ? !audit.getPerfTarget() : !!audit.getPerfTarget()?.gl.info.render.calls),
        mode,
      );
      await page.waitForTimeout(400);
    }
    const saved = await page.evaluate(async () => {
      const store = audit.useScene;
      const old = store.getState().scene;
      // The public showcase is locked. Use an isolated copy in this empty browser profile.
      store
        .getState()
        .loadScene({ ...old, id: 'tour-edit-test', rooms: old.rooms.map((r) => ({ ...r, locked: false })) });
      const chair = old.furniture[33];
      store.getState().select({ kind: 'furniture', id: chair.id });
      store.getState().dragFurniture(chair.id, { x: chair.position.x + 0.35, y: chair.position.y + 0.18 });
      store.getState().rotateFurniture(chair.id, Math.PI / 12);
      const scene = store.getState().scene;
      const changed = scene.furniture.find((f) => f.id === chair.id);
      if (changed.rotation === chair.rotation || changed.position.x === chair.position.x)
        throw Error('Furniture edit failed');
      await audit.saveProject(scene);
      return { id: changed.id, x: changed.position.x, rotation: changed.rotation, lost: window.lost };
    });
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForFunction(
      (s) =>
        audit.useScene
          .getState()
          .scene.furniture.some((f) => f.id === s.id && f.position.x === s.x && f.rotation === s.rotation),
      saved,
    );
    console.log('saved and reloaded', saved);
    writeFileSync(dir + '/regression.json', JSON.stringify({ monitor, cycles, tiers, saved, errors }, null, 2) + '\n');
    if (cycles.some((c, i) => c.lost || c.realistic === cycles[i - 1]?.realistic) || saved.lost)
      throw Error('Mode regression');
  }
  if (!process.env.CHECK)
    for (const [name, shot] of Object.entries(shots)) {
      if (process.env.SHOTS && !process.env.SHOTS.split(',').includes(name)) continue;
      await page.evaluate((s) => {
        audit.shot = s;
        audit.photo = null;
        audit.capture = 8;
      }, shot);
      await page.waitForFunction(() => audit.photo);
      writeFileSync(
        dir + '/' + name + '.jpg',
        Buffer.from((await page.evaluate(() => audit.photo)).split(',')[1], 'base64'),
      );
    }
  if (errors.length) throw Error(errors[0]);
} finally {
  await browser.close();
  await server.close();
  rmSync(outDir, { recursive: true, force: true });
}
