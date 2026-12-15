import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let app: ElectronApplication | undefined;
let dataDir: string;

async function windowByPage(page: 'main' | 'floating'): Promise<Page> {
  const find = () => app!.windows().find((w) => w.url().includes(`/${page}/index.html`));
  await expect.poll(() => Boolean(find()), { timeout: 15_000 }).toBe(true);
  const w = find()!;
  await w.waitForLoadState('domcontentloaded');
  return w;
}

async function addTodo(main: Page, title: string) {
  const input = main.getByPlaceholder('添加待办，回车保存');
  await input.fill(title);
  await input.press('Enter');
  await expect(main.locator('.todo', { hasText: title })).toBeVisible();
}

test.beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'xtodoy-e2e-'));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && k !== 'ELECTRON_RUN_AS_NODE') env[k] = v;
  }
  env['XTODOY_DATA_DIR'] = dataDir;
  app = await electron.launch({ args: ['.'], env });
});

test.afterEach(async () => {
  await app?.close();
  app = undefined;
  rmSync(dataDir, { recursive: true, force: true });
});

test('核心待办流程：新建、完成与撤销、详情编辑、回收站与悬浮窗同步', async () => {
  const main = await windowByPage('main');
  const floating = await windowByPage('floating');
  await expect(main.getByRole('heading', { name: '今天', exact: true })).toBeVisible();

  await addTodo(main, '评审界面原型');
  await expect(main.locator('.nav-item', { hasText: '今天' }).locator('.count')).toHaveText('1');
  await expect(floating.locator('#n')).toHaveText('1');

  await main.getByRole('checkbox', { name: '完成：评审界面原型' }).click();
  await expect(main.getByText('今天的事都做完了')).toBeVisible();
  await expect(floating.locator('#lbl')).toHaveText('全部完成');
  await expect(floating.locator('#tile')).toHaveClass(/is-done/);

  await main.getByRole('button', { name: '撤销' }).click();
  await expect(main.getByRole('checkbox', { name: '完成：评审界面原型' })).toHaveAttribute('aria-checked', 'false');
  await expect(floating.locator('#n')).toHaveText('1');

  await main.locator('.todo', { hasText: '评审界面原型' }).click();
  const title = main.getByLabel('标题');
  await title.fill('写本周周报');
  await title.press('Enter');
  await expect(main.locator('.todo .text', { hasText: '写本周周报' })).toBeVisible();

  await main.getByRole('button', { name: '高' }).click();
  await expect(main.locator('.todo .check')).toHaveClass(/prio-high/);

  await main.locator('.prop', { hasText: '日期' }).click();
  await main.getByRole('button', { name: '明天' }).click();
  await expect(main.getByText('今天没有到期的事项')).toBeVisible();

  await main.getByRole('button', { name: /计划/ }).first().click();
  await main.locator('.todo', { hasText: '写本周周报' }).hover();
  await main.getByRole('button', { name: '删除 写本周周报' }).click();
  await main.getByRole('button', { name: /回收站/ }).click();
  await expect(main.locator('.todo', { hasText: '写本周周报' })).toBeVisible();
  await main.getByRole('button', { name: '恢复' }).click();
  await expect(main.getByText('回收站是空的')).toBeVisible();
});

test('标签、循环、提醒与统计：多级标签、每日循环、提醒设置及完成统计', async () => {
  const main = await windowByPage('main');

  await main.getByRole('button', { name: '标签管理' }).click();
  await main.getByRole('main').getByRole('button', { name: '新建标签' }).click();
  await main.getByLabel('标签名称').fill('工作');
  await main.getByLabel('标签名称').press('Enter');
  await main.getByRole('button', { name: '在 工作 下新建子标签' }).click();
  await main.getByLabel('标签名称').fill('项目A');
  await main.getByLabel('标签名称').press('Enter');
  await expect(main.locator('.tag-row', { hasText: '项目A' })).toContainText('L2');

  await main.locator('.sidebar [role="treeitem"] .nav-item', { hasText: '项目A' }).click();
  await addTodo(main, '完成设计评审');
  await main.locator('.sidebar [role="treeitem"] .nav-item', { hasText: '工作' }).first().click();
  await expect(main.locator('.todo', { hasText: '完成设计评审' })).toBeVisible();

  await main.locator('.todo', { hasText: '完成设计评审' }).click();
  await main.locator('.prop', { hasText: '日期' }).click();
  await main.locator('.popover').getByRole('button', { name: '今天' }).click();

  await main.locator('.prop', { hasText: '循环' }).click();
  await main.getByRole('combobox', { name: '循环类型' }).click();
  await main.getByRole('option', { name: '每天' }).click();
  await main.keyboard.press('Escape');
  await expect(main.locator('.prop', { hasText: '循环' })).toContainText('每天');

  await main.locator('.prop', { hasText: '提醒' }).click();
  const preset = main.locator('.popover .check-row input[type="checkbox"]').first();
  // 提醒勾选是异步 IPC 受控组件：点击后等待状态同步，避免慢速机器上 .check() 误判
  await preset.click();
  await expect(preset).toBeChecked();
  await main.keyboard.press('Escape');
  await expect(main.locator('.prop', { hasText: '提醒' })).toContainText('当天');

  await main.getByRole('checkbox', { name: '完成：完成设计评审' }).first().click();
  await main.locator('.sidebar-footer .nav-item', { hasText: '统计' }).click();
  await expect(main.locator('.hero-main .hero-num .num')).toHaveText('1');
  await main.getByRole('group', { name: '统计维度' }).getByRole('button', { name: '月' }).click();
  await expect(main.getByRole('grid', { name: /热力图/ })).toBeVisible();
});

test('主题、背景图与控件样式：复选框、单选框、滑块和下拉菜单随主题与背景变化（#47、#59）', async () => {
  const main = await windowByPage('main');
  const floating = await windowByPage('floating');
  const root = main.locator('html');

  await main.evaluate(() => window.xtodoy.settings.set('theme', 'dark'));
  await expect(root).toHaveClass(/\bdark\b/);
  await expect(floating.locator('html')).toHaveClass(/\bdark\b/);

  await addTodo(main, '检查控件主题');
  await main.locator('.todo', { hasText: '检查控件主题' }).click();
  await main.locator('.prop', { hasText: '提醒' }).click();
  const cb = main.locator('.popover .check-row input[type="checkbox"]').first();
  // 默认深色下复选框使用主题背景色，而非浏览器原生灰色 rgb(59, 59, 59)
  const darkDefaultCb = await cb.evaluate((el) => ({
    appearance: getComputedStyle(el).appearance,
    bg: getComputedStyle(el).backgroundColor,
  }));
  expect(darkDefaultCb.appearance).toBe('none');
  expect(darkDefaultCb.bg).toBe('rgb(15, 23, 42)');
  await main.keyboard.press('Escape');

  await main.locator('.sidebar-footer .nav-item', { hasText: '设置' }).click();
  const presets = main.getByRole('group', { name: '背景图' });
  await presets.getByRole('button', { name: '远山' }).click();
  await expect(root).toHaveClass(/\bhas-bg\b/);
  await expect(main.locator('.app-bg')).toBeVisible();

  const slider = main.getByRole('slider', { name: '模糊' });
  expect(await slider.evaluate((el) => getComputedStyle(el).appearance)).toBe('none');

  // 切换到暖沙后检查深色背景下的提醒弹层背景、复选框及下拉菜单均随背景变化（#59）
  await presets.getByRole('button', { name: '暖沙' }).click();
  const darkSandPrimary = await root.evaluate((el) => getComputedStyle(el).getPropertyValue('--primary').trim());
  expect(darkSandPrimary).not.toBe('#60a5fa');

  await main.locator('.nav-item', { hasText: '今天' }).first().click();
  await main.locator('.todo', { hasText: '检查控件主题' }).click();
  await main.locator('.prop', { hasText: '提醒' }).click();
  const sandStyles = await main.locator('.popover').evaluate((pop) => {
    const cb = pop.querySelector('.check-row input[type="checkbox"]')!;
    return {
      popBg: getComputedStyle(pop).backgroundColor,
      popBlur: getComputedStyle(pop).backdropFilter,
      cbBg: getComputedStyle(cb).backgroundColor,
    };
  });
  expect(sandStyles.popBlur).toContain('blur(');
  expect(sandStyles.popBg).not.toBe('rgb(22, 32, 54)');
  expect(sandStyles.cbBg).not.toBe(darkDefaultCb.bg);
  expect(sandStyles.cbBg).not.toBe('rgb(59, 59, 59)');

  await main.getByRole('combobox', { name: '单位' }).click();
  const selectMenuStyle = await main
    .locator('.select-content')
    .evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, blur: getComputedStyle(el).backdropFilter }));
  expect(selectMenuStyle.blur).toContain('blur(');
  expect(selectMenuStyle.bg).not.toBe('rgb(22, 32, 54)');
  await main.keyboard.press('Escape');
  await main.keyboard.press('Escape');

  // 切回浅色与无背景后，自定义配色与面板变量完全还原
  await main.locator('.sidebar-footer .nav-item', { hasText: '设置' }).click();
  await main.evaluate(() => window.xtodoy.settings.set('theme', 'light'));
  await expect(root).not.toHaveClass(/\bdark\b/);
  await presets.getByRole('button', { name: '无' }).click();
  await expect(root).not.toHaveClass(/\bhas-bg\b/);
  expect(await root.evaluate((el) => el.style.getPropertyValue('--bg-panel'))).toBe('');
  await expect(root).toHaveCSS('--primary', '#2563eb');
});

test('悬浮窗与后台常驻：透明窗口留足阴影边距、连续拖动不膨胀（#58、#63），关闭主窗口后可点击恢复', async () => {
  const main = await windowByPage('main');
  const floating = await windowByPage('floating');

  const readFloatingMetrics = async () => {
    const dom = await floating.evaluate(() => {
      const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
      const bodyBg = getComputedStyle(document.body).backgroundColor;
      const tile = document.getElementById('tile')!;
      const rect = tile.getBoundingClientRect();
      const shadow = getComputedStyle(tile).boxShadow;
      return {
        vw: window.innerWidth,
        vh: window.innerHeight,
        insetLeft: Math.round(rect.left),
        insetTop: Math.round(rect.top),
        insetRight: Math.round(window.innerWidth - rect.right),
        insetBottom: Math.round(window.innerHeight - rect.bottom),
        htmlBg,
        bodyBg,
        shadow,
      };
    });
    const native = await app!.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/floating/index.html'))!;
      return { bounds: win.getBounds(), content: win.getContentBounds() };
    });
    return { dom, native };
  };

  const before = await readFloatingMetrics();

  expect(before.dom.htmlBg).toBe('rgba(0, 0, 0, 0)');
  expect(before.dom.bodyBg).toBe('rgba(0, 0, 0, 0)');
  expect(before.dom.vw).toBeGreaterThanOrEqual(88);
  expect(before.dom.vw).toBeLessThanOrEqual(90);
  expect(before.dom.vh).toBeGreaterThanOrEqual(102);
  expect(before.dom.vh).toBeLessThanOrEqual(104);
  expect(before.dom.insetLeft).toBeGreaterThanOrEqual(12);
  expect(before.dom.insetTop).toBeGreaterThanOrEqual(12);
  expect(before.dom.insetRight).toBeGreaterThanOrEqual(12);
  expect(before.dom.insetBottom).toBeGreaterThanOrEqual(12);
  expect(before.native.content.width).toBe(88);
  expect(before.native.content.height).toBe(102);
  // 投影最大模糊半径 ≤ 5px，留白 12px 足以让投影在窗口边界前完全衰减
  const blurValues = [...before.dom.shadow.matchAll(/(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
  expect(Math.max(0, ...blurValues)).toBeLessThanOrEqual(5);

  // 回归 #63：连续拖动 60 步（含奇数像素位移）后，窗口尺寸在非 100% DPI 下也不得膨胀
  await floating.evaluate(() => {
    const tile = document.getElementById('tile')!;
    let sx = 600;
    let sy = 500;
    tile.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, screenX: sx, screenY: sy }),
    );
    for (let i = 0; i < 60; i++) {
      sx -= i % 2 === 0 ? 1 : 2;
      sy -= 1;
      tile.dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, button: 0, pointerId: 1, screenX: sx, screenY: sy }),
      );
    }
    tile.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, screenX: sx, screenY: sy }),
    );
  });

  // 通过一次同通道 invoke 确保此前排队的 60 次 moveBy 与 dragEnd 均已被主进程处理完毕
  await floating.evaluate(() => window.xtodoy.getToday());

  const after = await readFloatingMetrics();
  expect(after.native.bounds.x).toBeLessThan(before.native.bounds.x - 50);
  expect(after.native.bounds.y).toBeLessThan(before.native.bounds.y - 30);
  expect(after.native.bounds.width).toBeLessThanOrEqual(90);
  expect(after.native.bounds.height).toBeLessThanOrEqual(104);
  expect(after.native.content.width).toBe(88);
  expect(after.native.content.height).toBe(102);
  expect(after.dom.vw).toBeLessThanOrEqual(90);
  expect(after.dom.vh).toBeLessThanOrEqual(104);
  expect(after.dom.insetLeft).toBeLessThanOrEqual(14);
  expect(after.dom.insetTop).toBeLessThanOrEqual(14);
  expect(after.dom.insetRight).toBeLessThanOrEqual(14);
  expect(after.dom.insetBottom).toBeLessThanOrEqual(14);

  await main.close();
  await expect.poll(() => app!.windows().some((w) => w.url().includes('/main/index.html'))).toBe(false);
  expect(app!.windows().some((w) => w.url().includes('/floating/index.html'))).toBe(true);

  await floating.locator('#tile').click();
  const reopened = await windowByPage('main');
  await expect(reopened.getByRole('heading', { name: '今天', exact: true })).toBeVisible();
});

test('安全边界：渲染进程拿不到 Node，主进程拒绝非法输入', async () => {
  const main = await windowByPage('main');
  const checks = await main.evaluate(async () => {
    const hasProcess = typeof (globalThis as { process?: unknown }).process !== 'undefined';
    const hasRequire = typeof (globalThis as { require?: unknown }).require !== 'undefined';
    const emptyTitle = await window.xtodoy.todos.create({ title: '   ' });
    const badId = await window.xtodoy.todos.get('');
    return { hasProcess, hasRequire, emptyTitle, badId };
  });
  expect(checks.hasProcess).toBe(false);
  expect(checks.hasRequire).toBe(false);
  expect(checks.emptyTitle).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
  expect(checks.badId).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
});
