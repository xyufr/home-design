import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export async function smoke(p, shot, click) {
  p.setDefaultTimeout(7500);
  p.on('dialog', (d) => d.accept());
  const el = (s) => p.locator(s);
  const press = (k) => p.keyboard.press(k);
  const scene = () => p.evaluate(() => audit.useScene.getState().scene);
  const project = () => el('.toolbar .menu-wrap > button').first().click();
  const menu = (i) => el('.toolbar .menu > button').nth(i).click();
  const field = async (name, value) => {
    const box = p.getByRole('textbox', { name, exact: true });
    await box.fill(value);
    await box.press('Enter');
  };
  const tab = (name) => click(name, 'tab');
  const view = async (i) => {
    await el('.toolbar .views button').nth(i).click();
    await p.waitForTimeout(300);
  };
  await el('.props [role=tab]').nth(1).click();
  await shot('placed');
  await el('.props [role=tab]').first().click();
  await click('3D');
  for (const [i, name] of ['top', 'iso', 'perspective', 'walk', 'tour'].entries()) {
    await view(i);
    await shot(name);
  }
  await view(1);
  await el('.toolbar .menu-wrap > button').last().click();
  const seg = (i, j) => el('.menu.right .seg').nth(i).locator('button').nth(j).click();
  for (let i = 0; i < 3; i++) await seg(0, i);
  await el('.menu.right button[lang^=en]').click();
  for (let i of [1, 2, 3, 0]) await seg(1, i);
  for (let i of [3, 2, 1, 0]) await seg(2, i);
  for (let i of [1, 2, 0]) await seg(3, i);
  await el('.toolbar .menu-wrap > button').last().click();
  await press('Shift+d');
  await p.waitForTimeout(600);
  await shot('monitor');
  await press('Shift+d');
  await click('2D');
  await project();
  await shot('project');
  await menu(0);
  await el('.new-project-mode button').nth(1).click();
  await shot('new');
  await el('.new-project-mode button').first().click();
  const inputs = el('.new-project input');
  for (const [i, v] of ['Audit', '6', '5'].entries()) await inputs.nth(i).fill(v);
  await el('.new-project [type=submit]').click();
  const room = await scene();
  assert.equal(room.walls.length, 4);
  assert.equal(room.name, 'Audit');
  await tab('Walls & floor');
  await el('.library .floor-grid button').nth(4).click();
  await el('.library .paint-grid button').nth(3).click();
  assert.ok((await scene()).settings.wallColor && (await scene()).settings.floorMaterial);
  await el('.add-wall-btn').click();
  const canvas = el('.konvajs-content').first(),
    box = await canvas.boundingBox();
  for (let x of [-80, 80]) await canvas.click({ position: { x: box.width / 2 + x, y: box.height / 2 + 74 } });
  await press('Escape');
  assert.equal((await scene()).walls.length, 5);
  const wall = (i) => p.evaluate((i) => state().select({ kind: 'wall', id: state().scene.walls[i].id }), i);
  await wall(0);
  await field('Thickness cm', '18');
  assert.equal((await scene()).walls[0].thickness, 0.18);
  await tab('Doors & windows');
  for (let i = 0; i < 2; i++) {
    await wall(i);
    await el('.opening-group').nth(i).locator('button').first().click();
  }
  assert.equal((await scene()).openings.length, room.openings.length + 2);
  await shot('opening');
  await tab('Furniture');
  const search = el('.library input.search');
  await search.fill('zzzzzz');
  assert.equal(await el('.product').count(), 0);
  await search.fill('sofa');
  await el('.product').first().dblclick();
  await field('Width cm', '220');
  await el('.props button[title="#7f938f"]').click();
  const first = (await scene()).furniture[0];
  assert.equal(first.dims.width, 2.2);
  assert.equal(first.color, '#7f938f');
  await press('r');
  await press('ArrowRight');
  const moved = (await scene()).furniture[0];
  assert.notEqual(moved.rotation, first.rotation);
  assert.notDeepEqual(moved.position, first.position);
  await press('Control+d');
  assert.equal((await scene()).furniture.length, 2);
  await press('Delete');
  assert.equal((await scene()).furniture.length, 1);
  await press('Control+z');
  assert.equal((await scene()).furniture.length, 2);
  await press('Control+y');
  assert.equal((await scene()).furniture.length, 1);
  await search.fill('');
  await tab('Beds');
  await el('.product').first().dblclick();
  await el('.custom-import button').click();
  await p.waitForFunction(() => state().scene.furniture.length === 3);
  await p.evaluate(() => {
    const points = [
      { x: 5.2, y: 1.75 },
      { x: 1.2, y: 1.4 },
      { x: 3.3, y: 1.2 },
    ];
    state().scene.furniture.forEach((f, i) => state().dragFurniture(f.id, points[i]));
    state().select(null);
  });
  assert.equal(new Set((await scene()).furniture.map((f) => f.position.x)).size, 3);
  await click('3D');
  await p.waitForFunction(() => audit.getPerfTarget()?.gl.info.render.calls > 0);
  await p.waitForTimeout(1500);
  await shot('edited');
  const download = async (i) => {
    await project();
    const [file] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), menu(i)]);
    return readFileSync(await file.path());
  };
  const json = await download(3),
    glb = await download(4);
  assert.equal(glb.toString('ascii', 0, 4), 'glTF');
  assert.equal(glb.readUInt32LE(8), glb.length);
  const saved = JSON.parse(json);
  assert.equal(saved.furniture.length, 3);
  await el('input[accept*=".json"]').setInputFiles({
    name: 'audit.json',
    mimeType: 'application/json',
    buffer: json,
  });
  await p.waitForFunction((id) => state().scene.id !== id, saved.id);
  const restored = await scene();
  assert.deepEqual(saved.furniture, restored.furniture);
  assert.deepEqual(saved.openings, restored.openings);
  await press('Control+s');
  await p.waitForTimeout(450);
  await p.reload();
  await p.waitForFunction((id) => window.audit?.useScene.getState().scene.id === id, restored.id);
  assert.deepEqual((await scene()).furniture, saved.furniture);
  console.log('Round trip OK, GLB bytes', glb.length);
  await click('3D');
  await p.waitForFunction(() => window.audit.getPerfTarget()?.gl.info.render.calls > 0);
  await p.waitForTimeout(700);
  await el('.render-btn').first().click();
  await el('.studio-bar .seg button').first().waitFor({ state: 'visible', timeout: 30000 });
  await p.waitForTimeout(2500);
  await shot('studio');
  p.setDefaultTimeout(60000);
  const modes = el('.studio-bar .seg button');
  for (let i = 0; i < (await modes.count()); i++) {
    const m = modes.nth(i);
    console.log(await m.innerText(), await m.isEnabled());
    if (await m.isEnabled()) {
      await m.click();
      await p.waitForTimeout(1800);
      await shot('render-' + i);
    }
  }
  await el('.studio-bar button[title="Esc"]').click();
  await el('.render-btn').last().click();
  await el('.refstudio-bar').waitFor({ timeout: 30000 });
  await p.waitForTimeout(600);
  await shot('reference');
  await el('.refstudio-bar button').last().click();
  if (!process.env.ORIGINAL) {
    await p.reload();
    await p.waitForFunction((id) => window.audit?.useScene.getState().scene.id === id, restored.id);
    await p.setViewportSize({ width: 390, height: 844 });
    await el('.panel-rail.left').click();
    await tab('Sofas');
    await shot('phone');
    await el('.library .panel-toggle').click();
    await el('.panel-rail.right').click();
    await el('.props .panel-toggle').click();
  }
}
