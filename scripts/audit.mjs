// Production build with test-only probes. Nothing is exposed in normal builds.
import { build, preview } from 'vite';
import { chromium } from 'playwright';
import { rmSync, mkdirSync, writeFileSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
const fixed = !!process.env.FIXED_CAMERA;
const dir = process.argv[2] || 'docs/audit/local';
mkdirSync(dir, { recursive: true });
const save = (name, data) => writeFileSync(dir + '/' + name + '.json', JSON.stringify(data, null, 2) + '\n');
const outDir = mkdtempSync(tmpdir() + '/home-audit-');
await build({
  logLevel: 'error',
  build: { outDir },
  plugins: [
    {
      name: 'audit',
      enforce: 'pre',
      transform(code, id) {
        if (id.endsWith('/src/main.tsx'))
          return (
            code +
            `
      import { APPLIANCES, furnitureFromAppliance } from './lib/appliances';
      import { getPerfTarget, estimateWebGLMemoryMB, shadowTelemetry } from './lib/perfMonitor';
      import { getResourceCacheStats } from './lib/resourceCache';
      import { Box3 } from 'three';
      window.audit={useScene,APPLIANCES,furnitureFromAppliance,getPerfTarget,estimateWebGLMemoryMB,shadowTelemetry,getResourceCacheStats,Box3};
    `
          );
      },
    },
  ],
});
const js = readdirSync(outDir + '/assets')
  .filter((x) => x.endsWith('.js'))
  .map((x) => readFileSync(outDir + '/assets/' + x));
const server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ channel: 'chromium' });
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
  const issues = [];
  p.on('pageerror', (e) => {
    issues.push(e.message);
    console.error(e.message);
  });
  p.on('response', (r) => {
    if (r.status() >= 400) issues.push([r.status(), r.url()]);
  });
  p.on('console', (m) => {
    if (m.type() === 'error') issues.push(m.text().slice(0, 200));
  });
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Performance.enable');
  const cpu = async () =>
    Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  await p.addInitScript(() => {
    window.tasks = [];
    new PerformanceObserver((l) => tasks.push(...l.getEntries().map((e) => Math.round(e.duration)))).observe({
      type: 'longtask',
      buffered: true,
    });
    new PerformanceObserver((l) => (window.lcp = l.getEntries().at(-1).startTime)).observe({
      type: 'largest-contentful-paint',
      buffered: true,
    });
    window.cls = 0;
    new PerformanceObserver((l) =>
      l.getEntries().forEach((e) => {
        if (!e.hadRecentInput) window.cls += e.value;
      }),
    ).observe({ type: 'layout-shift', buffered: true });
    const first = () => {
      if (
        window.audit?.getPerfTarget()?.gl?.info.render.calls &&
        audit.useScene.getState().scene.furniture.length === 21
      )
        window.interactive = performance.now();
      else requestAnimationFrame(first);
    };
    requestAnimationFrame(first);
  });
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.start');
  if (process.env.BENCH_ONLY)
    await p.addInitScript(() => {
      localStorage.setItem('panel-width-left', '548');
      localStorage.setItem('panel-width-right', '280');
    });
  await p.goto(server.resolvedUrls.local[0]);
  await p.waitForFunction(() => window.interactive, null, { timeout: 60000 });
  await p.waitForTimeout(process.env.SMOKE ? 750 : 8000);
  const { profile } = await cdp.send('Profiler.stop');
  const hot = profile.nodes
    .sort((a, b) => b.hitCount - a.hitCount)
    .slice(0, 30)
    .map(({ hitCount, callFrame: f }) => [hitCount, f.functionName, f.url.split('/').pop(), f.columnNumber]);
  console.log(hot.slice(0, 10));

  const data = await p.evaluate(() => {
    const gl = audit.getPerfTarget().gl.getContext(),
      resources = performance.getEntriesByType('resource');
    window.state = audit.useScene.getState;
    window.sample = state().scene;
    window.loadItems = (items) => {
      const cols = Math.ceil(Math.sqrt(items.length)),
        furniture = items.map((a, i) => ({
          ...audit.furnitureFromAppliance(a, { x: (i % cols) * 3.4, y: Math.floor(i / cols) * 3.4 }),
          id: 'test' + i,
        }));
      state().loadScene({ ...sample, id: crypto.randomUUID(), walls: [], openings: [], rooms: [], furniture });
    };
    return {
      gpu: gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      interactive,
      load: performance.getEntriesByType('navigation')[0].loadEventEnd,
      lcp: window.lcp,
      cls,
      initialTasks: tasks.slice(),
      resources: resources.map((r) => [new URL(r.name).pathname, r.transferSize, r.decodedBodySize]),
    };
  });
  Object.assign(data, {
    hot,
    browser: browser.version(),
    js: js.reduce((n, x) => n + x.length, 0),
    gzip: js.reduce((n, x) => n + gzipSync(x).length, 0),
    scenes: [],
    issues,
  });
  console.log(data.gpu, data.interactive);
  const shot = async (name, selector) => {
    await p.evaluate(() =>
      Promise.all(
        Array.from(document.images)
          .filter((i) => i.complete)
          .map((i) => i.decode().catch(() => {})),
      ),
    );
    const opts = { path: dir + '/' + name + '.jpg', quality: 90 };
    if (selector) await p.locator(selector).screenshot(opts);
    else await p.screenshot(opts);
  };
  const click = (name, role = 'button') => p.getByRole(role, { name, exact: true }).click({ timeout: 5000 });
  if (process.env.SMOKE) {
    await (await import('./editor-smoke.mjs')).smoke(p, shot, click);
    save('smoke', { issues });
    if (issues.length) throw Error(JSON.stringify(issues));
  } else if (!process.env.BENCH_ONLY) {
    await shot('split');
    await click('3D');
    await p.waitForTimeout(700);
    await shot('room');
    await click('2D');
    await shot('plan');
    for (const name of [
      'Sofas',
      'Beds',
      'Desks & chairs',
      'Storage',
      'Kitchen',
      'Dining',
      'Bath',
      'Decor',
      'Plants',
      'Wall decor',
      'Entertainment',
      'Pets',
      'Appliances',
      'Doors & windows',
      'Walls & floor',
    ]) {
      await click(name, 'tab');
      await p.waitForTimeout(200);
      await shot(name.split(' ')[0], '.library');
    }
    await click('Furniture', 'tab');
    await click('Sofas', 'tab');
    await click('Settings');
    await shot('settings');
    await click('Settings');
    await p.locator('.product').first().dblclick();
    await shot('properties');
    await click('Undo Ctrl+Z');
    await p.setViewportSize({ width: 703, height: 960 });
    await click('Split');
    await p.waitForTimeout(800);
    await shot('compact');
    await p.setViewportSize({ width: 1440, height: 900 });
  }
  if (!process.env.SMOKE) {
    await click('3D');
    await p.waitForFunction(() => window.audit.getPerfTarget()?.gl);
    if (fixed) await p.addStyleTag({ content: '.app .toolbar { height: 48px; flex: 0 0 48px; }' });
    if (process.env.BENCH_ONLY)
      for (const n of [10, 50, 100, 200]) {
        await p.evaluate((n) => {
          const types = [
            'sofa',
            'bed',
            'diningChair',
            'desk',
            'wardrobe',
            'tv',
            'floorLamp',
            'coffeeTable',
            'armchair',
            'fridge',
          ];
          loadItems(
            Array.from({ length: n }, (_, i) => audit.APPLIANCES.find((a) => a.kind === types[i % types.length])),
          );
        }, n);
        await p.waitForTimeout(1600);
        const frame = () => p.evaluate(() => audit.getPerfTarget().gl.info.render.frame);
        const start = await frame(),
          idle = await cpu();
        await p.waitForTimeout(1000);
        const idleFrames = (await frame()) - start,
          endIdle = await cpu();
        await cdp.send('HeapProfiler.collectGarbage');
        const before = await cpu();
        const result = await p.evaluate(async (fixed) => {
          const { scene, gl, invalidate } = audit.getPerfTarget(),
            render = gl.render;
          const times = [],
            cost = [];
          let rig;
          tasks.length = 0;
          await new Promise((resolve) => {
            gl.render = function (s, c) {
              if (s !== scene) return render.call(this, s, c);
              if (fixed) {
                if (!rig) {
                  rig = c.clone(false);
                  Object.assign(rig, { zoom: 1, near: 0.12, far: 240, fov: 45, aspect: gl.domElement.width / gl.domElement.height });
                  rig.updateProjectionMatrix();
                }
                c = rig;
              }
              const old = c.position.clone(),
                t = performance.now(),
                angle = times.length * 0.006;
              const center = old.clone();
              // Orbit about the furniture grid centre at a constant radius.
              center.setScalar((Math.ceil(Math.sqrt(state().scene.furniture.length)) - 1) * 1.7);
              center.y = 0.6;
              // The original controls sometimes clamped distance about the
              // world origin. Use identical coordinates for both revisions.
              if (fixed) {
                const span = Math.ceil(Math.sqrt(state().scene.furniture.length)) * 3.4;
                c.position.set(0.55, 0.8, 1).normalize().multiplyScalar(2.6 * span).add(center);
              }
              const q = c.quaternion.clone();
              c.position
                .sub(center)
                .applyAxisAngle(center.clone().set(0, 1, 0), angle)
                .add(center);
              c.lookAt(center);
              render.call(this, s, c);
              c.position.copy(old);
              c.quaternion.copy(q);
              times.push(t);
              cost.push(performance.now() - t);
              if (times.length < 61) invalidate();
              else {
                gl.render = render;
                resolve();
              }
            };
            invalidate();
          });
          const { calls, triangles } = gl.info.render;
          return {
            times,
            cost,
            calls,
            triangles,
            buffer: [gl.domElement.width, gl.domElement.height],
            projection: rig?.projectionMatrix.toArray(),
            ...gl.info.memory,
            estimatedMB: audit.estimateWebGLMemoryMB(
              scene,
              audit.shadowTelemetry.size,
              gl.domElement.width,
              gl.domElement.height,
            ),
            tasks: tasks.slice(),
          };
        }, fixed);
        const after = await cpu();
        const edits = await p.evaluate(async () => {
          const timings = [];
          for (let i = 0; i < 24; i++) {
            const start = performance.now();
            state().dragFurniture('test0', { x: i * 0.03, y: 0.1 });
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            timings.push(performance.now() - start);
          }
          return timings;
        });
        const usage = (a, b) => (100 * (b.TaskDuration - a.TaskDuration)) / (b.Timestamp - a.Timestamp);
        const dt = result.times
          .slice(1)
          .map((t, i) => t - result.times[i])
          .sort((a, b) => a - b);
        const row = {
          n,
          idleFrames,
          idleCPU: usage(idle, endIdle),
          busyCPU: usage(before, after),
          heapMB: before.JSHeapUsedSize / 1048576,
          fps: 60000 / (result.times.at(-1) - result.times[0]),
          median: dt[29],
          p95: dt[56],
          editMs: edits.sort((a, b) => a - b)[11],
          ...result,
        };
        console.log(n, row.fps, row.calls, row.triangles, row.idleFrames);
        data.scenes.push(row);
        save(fixed ? 'fixed' : 'bench', data);
      }
    if (!process.env.BENCH_ONLY) {
      const inventory = [];
      const count = await p.evaluate(() => audit.APPLIANCES.length);
      for (let i = 0; i < count; i += 12) {
        await p.evaluate((i) => loadItems(audit.APPLIANCES.slice(i, i + 12)), i);
        await p.waitForFunction(() => audit.getPerfTarget().scene.children.length > 0);
        await p.waitForTimeout(450);
        inventory.push(
          ...(await p.evaluate((i) => {
            const scene = audit.getPerfTarget().scene,
              rows = [];
            scene.traverse((o) => {
              if (!o.userData.furnitureId) return;
              const def = audit.APPLIANCES[i + Number(o.userData.furnitureId.slice(4))];
              let calls = 0,
                tris = 0,
                mapped = 0,
                materials = new Set(),
                box = new audit.Box3();
              o.traverseVisible((m) => {
                if (!m.isMesh || m.userData.noExport) return;
                const g = m.geometry;
                if (!g.boundingBox) g.computeBoundingBox();
                box.union(g.boundingBox.clone().applyMatrix4(m.matrixWorld));
                tris += (g.index?.count ?? g.attributes.position.count) / 3;
                calls += Array.isArray(m.material) ? g.groups.length : 1;
                for (const mat of [m.material].flat()) {
                  materials.add(mat.name || mat.type);
                  if (mat.map || mat.normalMap || mat.roughnessMap) mapped++;
                }
              });
              rows.push({
                id: def.id,
                group: def.group,
                name: def.nameEn,
                kind: def.kind,
                dims: def.dims,
                color: def.color,
                calls,
                tris,
                mapped,
                materials: [...materials],
                bounds: [...box.min.sub(o.position).toArray(), ...box.max.sub(o.position).toArray()].map(
                  (v) => +v.toFixed(5),
                ),
              });
            });
            return rows;
          }, i)),
        );
      }
      save('models', inventory);
      console.log('models', inventory.length, new Set(inventory.map((r) => r.id)).size);
    }
    if (process.env.BENCH_ONLY) {
      data.cycles = [];
      await p.evaluate(() => loadItems([]));
      for (let round = 0; round < 5; round++) {
        await p.evaluate(async (round) => {
          const next = () => new Promise((r) => requestAnimationFrame(r));
          for (let j = 0; j < 20; j++) {
            const a = audit.APPLIANCES.find((x) => x.kind === 'diningChair');
            state().addFurniture({
              ...audit.furnitureFromAppliance(a, { x: 1, y: 1 }),
              color: '#' + (0x926041 + round * 4000 + j * 101).toString(16),
              dims: { ...a.dims, width: a.dims.width + (round * 20 + j) * 0.001 },
            });
            await next();
            state().deleteSelection();
            await next();
          }
        }, round);
        await cdp.send('HeapProfiler.collectGarbage');
        data.cycles.push(
          await p.evaluate(() => ({
            n: state().scene.furniture.length,
            ...audit.getResourceCacheStats(),
            gpu: audit.getPerfTarget().gl.info.memory,
            heap: performance.memory.usedJSHeapSize,
          })),
        );
      }
      save(fixed ? 'fixed' : 'bench', data);
    }
  }
  console.log('issues', issues.slice(0, 4));
} finally {
  await browser.close();
  await server.close();
  rmSync(outDir, { recursive: true, force: true });
}
