import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let app: ElectronApplication;
let dataDir: string;

async function windowByPage(page: 'main' | 'floating'): Promise<Page> {
  const find = () => app.windows().find((w) => w.url().includes(`/${page}/index.html`));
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
  app = await electron.launch({ args: ['.'], env: { ...process.env, XTODOY_DATA_DIR: dataDir } });
});

test.afterEach(async () => {
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('在"今天"新建待办：列表、侧边栏计数、悬浮窗同步', async () => {
  const main = await windowByPage('main');
  const floating = await windowByPage('floating');
  await expect(main.getByRole('heading', { name: '今天', exact: true })).toBeVisible();
  await expect(main.getByText('今天没有到期的事项')).toBeVisible();

  await addTodo(main, '评审界面原型');
  await expect(main.locator('.nav-item', { hasText: '今天' }).locator('.count')).toHaveText('1');
  await expect(floating.locator('#n')).toHaveText('1');
});

test('勾选完成后可撤销；全部完成时显示完成状态', async () => {
  const main = await windowByPage('main');
  const floating = await windowByPage('floating');
  await addTodo(main, '回复客户邮件');

  await main.getByRole('checkbox', { name: '完成：回复客户邮件' }).click();
  await expect(main.getByText('今天的事都做完了')).toBeVisible();
  await expect(floating.locator('#lbl')).toHaveText('全部完成');
  await expect(floating.locator('#tile')).toHaveClass(/is-done/);

  await main.getByRole('button', { name: '撤销' }).click();
  await expect(main.getByRole('checkbox', { name: '完成：回复客户邮件' })).toHaveAttribute('aria-checked', 'false');
  await expect(floating.locator('#n')).toHaveText('1');
});

test('详情面板：改标题、设日期、设优先级，删除后进回收站并可恢复', async () => {
  const main = await windowByPage('main');
  await addTodo(main, '写周报');
  await main.locator('.todo', { hasText: '写周报' }).click();

  const title = main.getByLabel('标题');
  await title.fill('写本周周报');
  await title.press('Enter');
  await expect(main.locator('.todo .text', { hasText: '写本周周报' })).toBeVisible();

  await main.getByRole('button', { name: '高' }).click();
  await expect(main.locator('.todo .check')).toHaveClass(/prio-high/);

  await main.locator('.prop', { hasText: '日期' }).click();
  await main.getByRole('button', { name: '明天' }).click();
  await expect(main.getByText('今天没有到期的事项')).toBeVisible(); // 改到明天后离开"今天"
  await main.getByRole('button', { name: /计划/ }).first().click();
  await expect(main.locator('.group-title', { hasText: '明天' })).toBeVisible();

  await main.locator('.todo', { hasText: '写本周周报' }).hover();
  await main.getByRole('button', { name: '删除 写本周周报' }).click();
  await main.getByRole('button', { name: /回收站/ }).click();
  await expect(main.locator('.todo', { hasText: '写本周周报' })).toBeVisible();
  await main.getByRole('button', { name: '恢复' }).click();
  await expect(main.getByText('回收站是空的')).toBeVisible();
});

test('多级标签：新建、挂到待办、按父标签浏览包含子标签', async () => {
  const main = await windowByPage('main');
  await main.getByRole('button', { name: '标签管理' }).click();
  await main.getByRole('main').getByRole('button', { name: '新建标签' }).click();
  const rename = main.getByLabel('标签名称');
  await rename.fill('工作');
  await rename.press('Enter');
  await main.getByRole('button', { name: '在 工作 下新建子标签' }).click();
  await main.getByLabel('标签名称').fill('项目A');
  await main.getByLabel('标签名称').press('Enter');
  await expect(main.locator('.tag-row', { hasText: '项目A' })).toContainText('L2');

  // 在子标签视图里新建的待办自动挂上该标签
  await main.locator('.sidebar [role="treeitem"] .nav-item', { hasText: '项目A' }).click();
  await addTodo(main, '设计评审');
  await main.locator('.sidebar [role="treeitem"] .nav-item', { hasText: '工作' }).first().click();
  await expect(main.locator('.todo', { hasText: '设计评审' })).toBeVisible();
  await main.getByRole('button', { name: '仅本标签' }).click();
  await expect(main.getByText('这个标签下没有未完成事项')).toBeVisible();
});

test('删除父标签时子标签上移一级，待办保留', async () => {
  const main = await windowByPage('main');
  await main.getByRole('button', { name: '标签管理' }).click();
  await main.getByRole('main').getByRole('button', { name: '新建标签' }).click();
  await main.getByLabel('标签名称').fill('个人');
  await main.getByLabel('标签名称').press('Enter');
  await main.getByRole('button', { name: '在 个人 下新建子标签' }).click();
  await main.getByLabel('标签名称').fill('健身');
  await main.getByLabel('标签名称').press('Enter');

  await main.getByRole('button', { name: '删除 个人' }).click();
  await expect(main.getByRole('dialog')).toContainText('子标签上移一级');
  await main.getByRole('dialog').getByRole('button', { name: '删除' }).click();
  await expect(main.locator('.tag-row', { hasText: '健身' })).not.toContainText('L2');
  await expect(main.locator('.tag-row', { hasText: '个人' })).toHaveCount(0);
});

test('主题设置同时作用于主窗口和悬浮窗，并在重启后保留', async () => {
  const main = await windowByPage('main');
  const floating = await windowByPage('floating');
  await main.getByRole('button', { name: '设置' }).click();
  await main.getByRole('button', { name: '深色' }).click();
  await expect(main.locator('html')).toHaveClass(/dark/);
  await expect(floating.locator('html')).toHaveClass(/dark/);

  await app.close();
  app = await electron.launch({ args: ['.'], env: { ...process.env, XTODOY_DATA_DIR: dataDir } });
  const again = await windowByPage('main');
  await expect(again.locator('html')).toHaveClass(/dark/);
});

test('关闭主窗口后程序继续运行，单击悬浮窗重新打开主窗口', async () => {
  const main = await windowByPage('main');
  await main.close();
  const remaining = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  expect(remaining).toBe(1);

  const floating = await windowByPage('floating');
  const reopened = app.waitForEvent('window');
  await floating.locator('#tile').click();
  const again = await reopened;
  await again.waitForLoadState('domcontentloaded');
  expect(again.url()).toContain('/main/index.html');
});

test('渲染进程拿不到 Node，主进程拒绝不合法的输入', async () => {
  const main = await windowByPage('main');
  const probe = await main.evaluate(async () => ({
    require: typeof (globalThis as { require?: unknown }).require,
    process: typeof (globalThis as { process?: unknown }).process,
    bad: await window.xtodoy.todos.create({ title: '', evil: 1 } as never),
    long: await window.xtodoy.todos.create({ title: 'x'.repeat(201) }),
  }));
  expect(probe.require).toBe('undefined');
  expect(probe.process).toBe('undefined');
  expect(probe.bad).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
  expect(probe.long).toMatchObject({ ok: false, error: { message: '标题不能超过 200 个字符' } });
});

test('所有滚动区域都占满所在列，滚动条贴在列的右侧', async () => {
  const main = await windowByPage('main');
  await main.setViewportSize({ width: 1000, height: 600 });
  await addTodo(main, '用于打开详情面板');
  await main.locator('.todo').first().click();

  const pages: [string, () => Promise<void>][] = [
    ['今天 + 详情面板', async () => {}],
    ['标签管理', () => main.getByRole('button', { name: '标签管理' }).click()],
    ['设置', () => main.getByRole('button', { name: '设置' }).click()],
  ];
  for (const [name, open] of pages) {
    await open();
    const gaps = await main.evaluate(() =>
      [
        ['.main-scroll', '.main'],
        ['.detail-body', '.detail'],
        ['.sidebar nav', '.sidebar'],
      ].flatMap(([scroller, column]) => {
        const s = document.querySelector(scroller!);
        const c = document.querySelector(column!);
        if (!s || !c) return [];
        return [{ scroller, gap: Math.round(c.getBoundingClientRect().right - s.getBoundingClientRect().right) }];
      }),
    );
    for (const g of gaps) expect(g.gap, `${name}：${g.scroller} 右侧留白`).toBeLessThanOrEqual(1);
  }
  // 设置页在 600px 高度下需要滚动，且内容宽度仍受 720px 限制
  const settings = await main.evaluate(() => {
    const s = document.querySelector('.main-scroll')!;
    return {
      scrolls: s.scrollHeight > s.clientHeight,
      section: document.querySelector('.settings > section')!.getBoundingClientRect().width,
    };
  });
  expect(settings.scrolls).toBe(true);
  expect(settings.section).toBeLessThanOrEqual(720);
});

test('侧边栏底部按钮与 Ctrl+B 折叠为图标栏，状态在重启后保留', async () => {
  const main = await windowByPage('main');
  await addTodo(main, '用于显示角标');
  const toggle = main.locator('#sidebar .sidebar-footer').getByRole('button', { name: /收起侧边栏/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  // 标题栏与页面标题前不再有折叠按钮
  await expect(main.locator('.titlebar, .main-header').getByRole('button', { name: /侧边栏/ })).toHaveCount(0);

  await toggle.click();
  const sidebar = main.locator('#sidebar');
  await expect(sidebar).toHaveClass(/is-rail/);
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(56);
  const expand = sidebar.getByRole('button', { name: /展开侧边栏/ });
  await expect(expand).toHaveAttribute('aria-expanded', 'false');
  // 折叠按钮仍在侧边栏最底部
  const [sb, eb] = await Promise.all([sidebar.boundingBox(), expand.boundingBox()]);
  expect(sb!.y + sb!.height - (eb!.y + eb!.height)).toBeLessThan(16);
  // 图标栏仍可导航，名称通过读屏标签提供，"今天"显示数量角标
  await expect(main.locator('.rail-count')).toHaveText('1');
  await main.getByRole('button', { name: '计划，1 项' }).click();
  await expect(main.getByRole('heading', { name: '计划', exact: true })).toBeVisible();

  await app.close();
  app = await electron.launch({ args: ['.'], env: { ...process.env, XTODOY_DATA_DIR: dataDir } });
  const again = await windowByPage('main');
  await expect(again.locator('#sidebar')).toHaveClass(/is-rail/);
  await again.keyboard.press('Control+b');
  await expect(again.locator('#sidebar')).not.toHaveClass(/is-rail/);
});

test('下拉选择：主题化列表，支持鼠标与键盘选择', async () => {
  const main = await windowByPage('main');
  await main.getByRole('button', { name: '设置' }).click();
  await expect(main.locator('select')).toHaveCount(0); // 不再使用原生下拉框

  const week = main.getByRole('combobox', { name: '每周起始日' });
  await expect(week).toHaveText('周一');
  await week.click();
  const list = main.getByRole('listbox');
  await expect(list).toBeVisible();
  await expect(list.getByRole('option', { name: '周一' })).toHaveAttribute('aria-selected', 'true');
  await list.getByRole('option', { name: '周日' }).click();
  await expect(list).toBeHidden();
  await expect(week).toHaveText('周日');

  // 键盘：聚焦后 Enter 打开，方向键移动，Enter 选择
  const close = main.getByRole('combobox', { name: '关闭主窗口时' });
  await close.focus();
  await main.keyboard.press('Enter');
  await expect(main.getByRole('listbox')).toBeVisible();
  // 打开后焦点落在当前选中项上
  await expect(main.getByRole('option', { name: '最小化到托盘' })).toBeFocused();
  await main.keyboard.press('ArrowDown');
  await expect(main.getByRole('option', { name: '退出程序' })).toBeFocused();
  await main.keyboard.press('Enter');
  await expect(close).toContainText('退出程序');
  const saved = await main.evaluate(async () => {
    const r = await window.xtodoy.settings.get();
    return r.ok ? [r.data.weekStart, r.data.closeAction] : null;
  });
  expect(saved).toEqual([0, 'quit']);
});

test('循环事项：设置每天循环，完成后进入下一次并可撤销（FR-REC-05）', async () => {
  const main = await windowByPage('main');
  await addTodo(main, '晨跑');
  await main.locator('.todo', { hasText: '晨跑' }).click();
  await main.locator('.prop', { hasText: '循环' }).click();
  await main.getByRole('combobox', { name: '循环类型' }).click();
  await main.getByRole('option', { name: '每天' }).click();
  await expect(main.locator('.popover .summary')).toHaveText('每天');
  await expect(main.locator('.popover .preview-dates li')).toHaveCount(5);
  await main.keyboard.press('Escape');
  await expect(main.locator('.prop', { hasText: '循环' })).toContainText('每天');

  await main.getByRole('checkbox', { name: '完成：晨跑' }).first().click();
  await expect(main.locator('.toast')).toContainText('已完成本次，下一次：明天');
  await expect(main.getByText('今天没有到期的事项')).toBeVisible();
  await main.getByRole('button', { name: '撤销' }).click();
  await expect(main.locator('.todo-list .todo', { hasText: '晨跑' })).toBeVisible();
});

test('提醒：带时间的事项自动加"准时"提醒；可添加自定义提前量', async () => {
  const main = await windowByPage('main');
  await addTodo(main, '周会');
  await main.locator('.todo', { hasText: '周会' }).click();
  await main.locator('.prop', { hasText: '日期' }).click();
  await main.getByLabel('全天').uncheck();
  await main.keyboard.press('Escape');
  await expect(main.locator('.prop', { hasText: '提醒' })).toContainText('准时');
  await expect(main.locator('.todo', { hasText: '周会' }).locator('.ico[title^="提醒"]')).toBeVisible();

  await main.locator('.prop', { hasText: '提醒' }).click();
  await main.getByLabel('提前量').fill('20');
  await main.locator('.popover').getByRole('button', { name: '添加' }).first().click();
  await expect(main.locator('.popover .reminder-list')).toContainText('提前 20 分钟');
  await main.keyboard.press('Escape');
  await expect(main.locator('.prop', { hasText: '提醒' })).toContainText('提前 20 分钟');
});

test('提醒到时发出系统通知（调度器 → 通知）', async () => {
  const main = await windowByPage('main');
  // 在主进程中拦截通知，避免测试时弹出真实通知
  await app.evaluate(({ Notification }) => {
    const g = globalThis as unknown as { __shown: string[] };
    g.__shown = [];
    Notification.prototype.show = function (this: Electron.Notification) {
      g.__shown.push(this.title || 'toast');
    };
  });
  const at = Date.now() + 2500;
  const id = await main.evaluate(async (fireAt) => {
    const r = await window.xtodoy.todos.create({ title: '马上提醒' });
    if (!r.ok) throw new Error(r.error.message);
    await window.xtodoy.todos.setReminders(r.data.id, [{ kind: 'absolute', at: fireAt }]);
    return r.data.id;
  }, at);
  expect(id).toBeTruthy();
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as { __shown: string[] }).__shown.length), {
      timeout: 10_000,
    })
    .toBe(1);
});

test('暂停提醒与恢复（FR-BG-06）', async () => {
  const main = await windowByPage('main');
  await main.getByRole('button', { name: '设置' }).click();
  await main.getByRole('button', { name: '暂停 1 小时' }).click();
  await expect(main.locator('.pause-status')).toContainText('已暂停至');
  await main.getByRole('button', { name: '恢复' }).click();
  await expect(main.getByRole('button', { name: '暂停 1 小时' })).toBeVisible();
});

test('悬浮窗透明度设置生效（FR-FLT-05）', async () => {
  const main = await windowByPage('main');
  await windowByPage('floating');
  await main.getByRole('button', { name: '设置' }).click();
  await main.getByRole('combobox', { name: '悬浮窗透明度' }).click();
  await main.getByRole('option', { name: '60%' }).click();
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().includes('/floating/'))
          ?.getOpacity(),
      ),
    )
    .toBeCloseTo(0.6, 1);
});

test('硬件加速为可选项：默认关闭，开启后提示重启，重启后生效', async () => {
  const main = await windowByPage('main');
  // 关闭时 Electron 必然报告硬件加速不可用、GPU 合成被禁用（与机器无关）。
  // 开启时能否真正用上 GPU 取决于机器：CI 虚拟机没有可用显卡，app.isHardwareAccelerationEnabled() 仍为 false，
  // 所以开启后断言的是应用自身的决定（AppInfo.hardwareAcceleration，即启动时没有调用 disableHardwareAcceleration）
  const decided = (p: Page) =>
    p.evaluate(async () => {
      const r = await window.xtodoy.appInfo();
      return r.ok ? r.data.hardwareAcceleration : null;
    });
  expect(await decided(main)).toBe(false);
  expect(await app.evaluate(({ app }) => app.isHardwareAccelerationEnabled())).toBe(false);
  expect(await app.evaluate(({ app }) => app.getGPUFeatureStatus().gpu_compositing)).not.toMatch(/^enabled/);

  await main.getByRole('button', { name: '设置' }).click();
  const sw = main.getByRole('switch', { name: '硬件加速' });
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await expect(main.locator('.restart-hint')).toContainText('重启后生效');
  await expect(main.getByRole('button', { name: '立即重启' })).toBeVisible();
  // 提示的标题与说明应为上下两行（与其他设置项一致），不能挤在同一行
  const title = (await main.locator('.restart-hint .txt b').boundingBox())!;
  const desc = (await main.locator('.restart-hint .txt span').boundingBox())!;
  expect(desc.y).toBeGreaterThanOrEqual(title.y + title.height - 1);

  // "立即重启"会结束当前进程，测试中改为手动关闭再启动
  await app.close();
  app = await electron.launch({ args: ['.'], env: { ...process.env, XTODOY_DATA_DIR: dataDir } });
  const again = await windowByPage('main');
  await again.getByRole('button', { name: '设置' }).click();
  await expect(again.getByRole('switch', { name: '硬件加速' })).toHaveAttribute('aria-checked', 'true');
  await expect(again.locator('.restart-hint')).toHaveCount(0);
  expect(await decided(again)).toBe(true);
});

test('统计：完成后计入日 / 周 / 月统计，明细可跳回事项（FR-STA-02/05）', async () => {
  const main = await windowByPage('main');
  await addTodo(main, '写周报');
  await addTodo(main, '回复邮件');
  await main.getByRole('checkbox', { name: '完成：写周报' }).click();

  await main.locator('.sidebar-footer .nav-item', { hasText: '统计' }).click();
  const dims = main.getByRole('group', { name: '统计维度' });
  // 默认周视图：摘要卡片、到期完成率（今天到期 2 项完成 1 项）
  await expect(main.getByLabel('完成数').locator('.hero-num .num')).toHaveText('1');
  await expect(main.locator('.ring-txt')).toHaveText('50%');
  await expect(main.getByLabel('连续完成天数').locator('.hero-num .num')).toHaveText('1');
  await expect(main.getByRole('img', { name: /本周每天完成数折线图/ })).toBeVisible();

  await dims.getByRole('button', { name: '日' }).click();
  await expect(main.locator('.timeline li')).toHaveCount(1);
  await expect(main.getByRole('button', { name: '下一天' })).toBeDisabled();
  await main.getByRole('button', { name: '上一天' }).click();
  await expect(main.locator('.period')).toHaveText('昨天');
  await expect(main.getByText('这一天还没有完成记录')).toBeVisible();
  await main.getByRole('button', { name: '回到本期' }).click();

  await dims.getByRole('button', { name: '月' }).click();
  await expect(main.locator('.hm-cell.is-today .nn')).toHaveText('1');

  // 取消完成后统计同步减少
  await main.locator('.log-list').getByRole('button', { name: '写周报' }).click();
  await expect(main.locator('.detail')).toBeVisible();
  await main.getByRole('checkbox', { name: '完成：写周报' }).click();
  await main.locator('.sidebar-footer .nav-item', { hasText: '统计' }).click();
  await expect(main.getByLabel('完成数').locator('.hero-num .num')).toHaveText('0');
});

test('数据：导出备份后导入，覆盖前确认并自动备份（FR-SET-06）', async () => {
  const main = await windowByPage('main');
  await addTodo(main, '导出前的待办');
  const file = join(dataDir, 'export.json');
  // 系统文件对话框无法在测试中操作：在主进程中替换为固定路径
  await app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: f })) as typeof dialog.showSaveDialog;
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [f] })) as typeof dialog.showOpenDialog;
  }, file);

  await main.locator('.sidebar-footer .nav-item', { hasText: '设置' }).click();
  await main.getByRole('button', { name: '导出' }).click();
  await expect(main.locator('.toast')).toContainText('已导出到');

  // 导出后新增的待办会被导入覆盖掉
  await main.locator('.nav-item', { hasText: '今天' }).first().click();
  await addTodo(main, '导出后的待办');
  await main.locator('.sidebar-footer .nav-item', { hasText: '设置' }).click();
  await main.getByRole('button', { name: '导入…' }).click();
  const dlg = main.getByRole('dialog', { name: '导入备份' });
  await expect(dlg).toContainText('导入备份将覆盖当前数据');
  await dlg.getByRole('button', { name: '选择文件并导入' }).click();
  await expect(main.locator('.toast')).toContainText('已导入 1 项待办');

  await main.locator('.nav-item', { hasText: '今天' }).first().click();
  await expect(main.locator('.todo', { hasText: '导出前的待办' })).toBeVisible();
  await expect(main.locator('.todo', { hasText: '导出后的待办' })).toHaveCount(0);
  expect(readdirSync(join(dataDir, 'backups')).some((f) => f.startsWith('pre-import-'))).toBe(true);
});

test('全局快捷键：默认 Ctrl+Alt+T，可录制新组合或关闭（FR-SET-08）', async () => {
  const main = await windowByPage('main');
  const registered = (acc: string) => app.evaluate(({ globalShortcut }, a) => globalShortcut.isRegistered(a), acc);
  // 本机正在运行安装版 XTodoY（或其他程序）时 Ctrl+Alt+T 已被占用，注册必然失败：跳过而不是误报
  test.skip(!(await registered('Ctrl+Alt+T')), 'Ctrl+Alt+T 已被另一个程序（例如正在运行的 XTodoY）占用');

  await main.locator('.sidebar-footer .nav-item', { hasText: '设置' }).click();
  const rec = main.getByRole('button', { name: '快速新建快捷键' });
  await expect(rec).toContainText('Ctrl+Alt+T');
  await rec.click();
  await expect(rec).toContainText('请按下组合键');
  await main.keyboard.press('Shift+K'); // 只有 Shift 不合法
  await expect(main.getByRole('alert')).toContainText('需要包含 Ctrl、Alt 或 Win');
  await main.keyboard.press('Control+Alt+K');
  await expect(rec).toContainText('Ctrl+Alt+K');
  expect(await registered('Ctrl+Alt+K')).toBe(true);
  expect(await registered('Ctrl+Alt+T')).toBe(false);

  await main.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(rec).toContainText('未设置');
  expect(await registered('Ctrl+Alt+K')).toBe(false);
});

test('排序：按视图记忆排序方式；手动模式下拖拽与 Alt+↑↓ 调整顺序，重启后保持（FR-TODO-06）', async () => {
  let main = await windowByPage('main');
  await main.locator('.nav-item', { hasText: '全部' }).first().click();
  for (const t of ['乙', '甲', '丙']) await addTodo(main, t);
  const order = (p: Page) => p.locator('.todo .text').allTextContents();
  // 新建的在最上面（截止时间相同时按手动顺序）
  await expect.poll(() => order(main)).toEqual(['丙', '甲', '乙']);

  const sortSel = main.getByRole('combobox', { name: '排序方式' });
  await sortSel.click();
  await main.getByRole('option', { name: /标题/ }).click();
  await expect.poll(() => order(main)).toEqual(['丙', '甲', '乙'].sort(new Intl.Collator('zh-CN').compare));

  await sortSel.click();
  await main.getByRole('option', { name: /手动/ }).click();
  await expect.poll(() => order(main)).toEqual(['丙', '甲', '乙']);
  await main.locator('.todo', { hasText: '乙' }).dragTo(main.locator('.todo', { hasText: '丙' }), {
    targetPosition: { x: 40, y: 4 },
  });
  await expect.poll(() => order(main)).toEqual(['乙', '丙', '甲']);
  await main.locator('.todo', { hasText: '乙' }).focus();
  await main.keyboard.press('Alt+ArrowDown');
  await expect.poll(() => order(main)).toEqual(['丙', '乙', '甲']);

  // "今天"视图独立记忆，仍是默认的截止时间
  await main.locator('.nav-item', { hasText: '今天' }).first().click();
  await expect(main.getByRole('combobox', { name: '排序方式' })).toContainText('截止时间');

  await app.close();
  app = await electron.launch({ args: ['.'], env: { ...process.env, XTODOY_DATA_DIR: dataDir } });
  main = await windowByPage('main');
  await main.locator('.nav-item', { hasText: '全部' }).first().click();
  await expect(main.getByRole('combobox', { name: '排序方式' })).toContainText('手动');
  await expect.poll(() => order(main)).toEqual(['丙', '乙', '甲']);
});

async function relaunch(env: Record<string, string>) {
  await app.close();
  app = await electron.launch({ args: ['.'], env: { ...process.env, XTODOY_DATA_DIR: dataDir, ...env } });
  return windowByPage('main');
}

test('更新：手动检查 → 后台下载 → 就绪，侧边栏圆点与更新详情（FR-UPD-02/03/04/06）', async () => {
  let main = await windowByPage('main');
  await main.locator('.sidebar-footer .nav-item', { hasText: '设置' }).click();
  // 开发环境默认不检查更新
  await expect(main.locator('.update-status')).toContainText('开发环境不检查更新');

  main = await relaunch({ XTODOY_FAKE_UPDATE: '9.9.0' });
  await main.locator('.sidebar-footer .nav-item', { hasText: '设置' }).click();
  const status = main.locator('.update-status');
  await status.getByRole('button', { name: '检查更新' }).click();
  await expect(status).toContainText('正在下载 9.9.0');
  await expect(status.getByRole('progressbar', { name: '下载进度' })).toBeVisible();
  await expect(status).toContainText('更新已就绪', { timeout: 10_000 });
  await expect(main.locator('.nav-item .badge-dot')).toHaveAttribute('aria-label', '更新已就绪');

  await status.getByRole('button', { name: '查看更新内容' }).click();
  const dlg = main.getByRole('dialog', { name: 'XTodoY 9.9.0 更新内容' });
  await expect(dlg.locator('.rn-new')).toHaveText('新增');
  await expect(dlg.locator('.rn-fix')).toHaveText('修复');
  await expect(dlg.getByRole('button', { name: '立即重启并更新' })).toBeVisible();
  await dlg.getByRole('button', { name: '稍后' }).click();
  await expect(dlg).toHaveCount(0);
});

test('更新：关闭自动下载后手动下载、跳过版本；检查失败显示原因（FR-UPD-03/08/09）', async () => {
  let main = await relaunch({ XTODOY_FAKE_UPDATE: '9.9.0' });
  await main.locator('.sidebar-footer .nav-item', { hasText: '设置' }).click();
  // 关闭自动检查时"自动下载"置灰
  await main.getByRole('switch', { name: '自动检查更新' }).click();
  await expect(main.getByRole('switch', { name: '自动下载更新' })).toBeDisabled();
  await main.getByRole('switch', { name: '自动检查更新' }).click();
  await main.getByRole('switch', { name: '自动下载更新' }).click();

  const status = main.locator('.update-status');
  await status.getByRole('button', { name: '检查更新' }).click();
  await expect(status).toContainText('发现新版本 9.9.0');
  await expect(main.locator('.nav-item .badge-dot')).toHaveAttribute('aria-label', '新版本 9.9.0 可用');
  await status.getByRole('button', { name: '查看更新内容' }).click();
  await main.getByRole('button', { name: '跳过此版本' }).click();
  await expect(main.locator('.toast')).toContainText('已跳过 9.9.0');
  await expect(main.locator('.nav-item .badge-dot')).toHaveCount(0);
  await expect(status).toContainText('已跳过此版本');

  main = await relaunch({ XTODOY_FAKE_UPDATE: '9.9.0,fail-check' });
  await main.locator('.sidebar-footer .nav-item', { hasText: '设置' }).click();
  await main.locator('.update-status').getByRole('button', { name: '检查更新' }).click();
  await expect(main.locator('.update-status')).toContainText('无网络连接');
  await expect(main.locator('.update-status').getByRole('button', { name: '前往下载页' })).toBeVisible();
});

test('标签视图显示已完成；标签树方向键导航（FR-TAG-04、FR-TGM-06）', async () => {
  const main = await windowByPage('main');
  await main.evaluate(async () => {
    const x = window.xtodoy;
    const p = await x.tags.create({ name: '工作', parentId: null });
    if (!p.ok) return;
    await x.tags.create({ name: '项目A', parentId: p.data.id });
    await x.tags.create({ name: '生活', parentId: null });
    for (const title of ['写周报', '交报销']) await x.todos.create({ title, tagIds: [p.data.id] });
  });
  await main.locator('.sidebar [role="treeitem"] .nav-item', { hasText: '工作' }).first().click();
  await main.getByRole('checkbox', { name: '完成：写周报' }).click();
  await expect(main.locator('.todo', { hasText: '写周报' })).toHaveCount(0);
  const toggle = main.getByRole('button', { name: '显示已完成' });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(main.locator('.group-title', { hasText: '已完成' })).toContainText('1');
  await expect(main.locator('.todo.is-done', { hasText: '写周报' })).toBeVisible();

  await main.getByRole('button', { name: '标签管理' }).click();
  const row = (name: string) => main.locator('.tag-row', { hasText: name }).first();
  await row('工作').focus();
  await main.keyboard.press('ArrowDown');
  await expect(row('项目A')).toBeFocused();
  await main.keyboard.press('ArrowLeft');
  await expect(row('工作')).toBeFocused();
  await main.keyboard.press('End');
  await expect(row('生活')).toBeFocused();
  await main.keyboard.press('Home');
  await expect(row('工作')).toBeFocused();
  await main.keyboard.press('ArrowRight');
  await expect(row('项目A')).toBeFocused();
});

test('系统通知被关闭时，主窗口与设置页提示并提供系统设置入口（FR-REM-09）', async () => {
  await app.close();
  app = await electron.launch({
    args: ['.'],
    env: { ...process.env, XTODOY_DATA_DIR: dataDir, XTODOY_NOTIFY_STATUS: 'denied' },
  });
  const main = await windowByPage('main');
  await expect(main.locator('.banner', { hasText: '系统已关闭 XTodoY 的通知' })).toBeVisible();
  await main.locator('.sidebar-footer .nav-item', { hasText: '设置' }).click();
  const row = main.locator('.setting', { has: main.locator('b', { hasText: /^系统通知$/ }) });
  await expect(row).toContainText('已关闭');
  await expect(row.getByRole('button', { name: '打开系统设置' })).toBeVisible();
});

test('rc.1 反馈：快速切换视图不会白屏；单选框没有多余描边；悬浮窗不会被拖出屏幕并贴边吸附', async () => {
  const main = await windowByPage('main');
  const errors: string[] = [];
  main.on('pageerror', (e) => errors.push(e.message));
  await addTodo(main, '回归测试');
  await main.getByRole('checkbox', { name: '完成：回归测试' }).click();
  // 回收站只有 1 个分组、今天有 2 个：切换时不能读到上一个视图的数据
  for (let i = 0; i < 20; i++) {
    await main.keyboard.press('Control+5');
    await main.keyboard.press('Control+1');
  }
  await expect(main.locator('#root > *')).not.toHaveCount(0);
  expect(errors).toEqual([]);

  // 单选框只有自身的边框（之前被 Tailwind 的 ring 工具类加了 1px box-shadow）
  await addTodo(main, '看单选框');
  const shadow = await main
    .locator('.todo', { hasText: '看单选框' })
    .locator('.ring')
    .evaluate((el) => getComputedStyle(el).boxShadow);
  expect(shadow).toBe('none');

  const floating = await windowByPage('floating');
  const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
  // 往左上方拖出很远：卡片停在屏幕内并贴边（窗口四周有 8 px 透明留白）
  await floating.evaluate(() => {
    window.xtodoy.moveBy(-10_000, -10_000);
    window.xtodoy.dragEnd();
  });
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getPosition())))
    .toContainEqual([area.x - 8, area.y - 8]);
});

test('循环"工作日第一天"：按法定节假日与调休生成实例（holiday-cn 内置数据）', async () => {
  const main = await windowByPage('main');
  await main.evaluate(() => window.xtodoy.todos.create({ title: '周报', dueDate: '2026-09-14' } as never));
  await main.locator('.nav-item', { hasText: '全部' }).first().click();
  await main.locator('.todo', { hasText: '周报' }).click();
  await main.locator('.prop', { hasText: '循环' }).click();
  await main.getByRole('combobox', { name: '循环类型' }).click();
  await main.getByRole('option', { name: /工作日第一天/ }).click();
  const popover = main.locator('.popover');
  await expect(popover.locator('.summary')).toHaveText('休息后的第一个工作日');
  await expect(popover.locator('.preview-dates li')).toHaveText([
    /^2026-09-14（周一）$/,
    /^2026-09-20（周日 · 国庆节调休上班）$/,
    /^2026-09-28（周一 · 中秋节后）$/,
    /^2026-10-08（周四 · 国庆节后）$/,
    /^2026-10-12（周一）$/,
  ]);
  await expect(popover).toContainText('按法定节假日与调休计算');
});

test('#22 窄宽度标题栏：控件换到第二行且文字不换行；#24 勾选框先播放动画再提交', async () => {
  const main = await windowByPage('main');
  await main.evaluate(async () => {
    const p = await window.xtodoy.tags.create({ name: '日常', parentId: null });
    if (p.ok) await window.xtodoy.todos.create({ title: '日报', tagIds: [p.data.id] } as never);
  });
  await main.setViewportSize({ width: 1100, height: 640 });
  await main.locator('.sidebar [role="treeitem"] .nav-item', { hasText: '日常' }).click();
  await main.locator('.todo', { hasText: '日报' }).click(); // 打开详情面板，中间列变窄
  const title = (await main.locator('.main-header > div').first().boundingBox())!;
  const ctl = (await main.locator('.header-ctl').boundingBox())!;
  expect(ctl.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
  for (const name of ['包含子标签', '仅本标签']) {
    const b = (await main.getByRole('button', { name, exact: true }).boundingBox())!;
    expect(b.height).toBeLessThan(34); // 一行
  }

  // 勾选：立即显示为已完成（动画中），随后才保存并移入"已完成"
  await main.keyboard.press('Escape');
  const box = main.getByRole('checkbox', { name: '完成：日报' });
  await box.click();
  await expect(box).toHaveAttribute('aria-checked', 'true');
  await expect(main.locator('.todo.is-done', { hasText: '日报' })).toHaveCount(1);
  await expect(main.locator('.toast')).toContainText('已完成"日报"');
});

test('#35 月统计完成日历：点击日期展开当天完成的事项，Esc 收起，可跳到日视图', async () => {
  const main = await windowByPage('main');
  await addTodo(main, '整理书桌');
  await main.getByRole('checkbox', { name: '完成：整理书桌' }).click();
  await expect(main.locator('.todo.is-done', { hasText: '整理书桌' })).toHaveCount(1);

  await main.locator('.sidebar-footer .nav-item', { hasText: '统计' }).click();
  await main.getByRole('group', { name: '统计维度' }).getByRole('button', { name: '月' }).click();
  const today = main.locator('.hm-cell.is-today');
  await expect(today).toHaveAttribute('aria-expanded', 'false');

  await today.click();
  const drawer = main.getByRole('region', { name: /完成的事项$/ });
  await expect(today).toHaveAttribute('aria-expanded', 'true');
  await expect(drawer).toContainText('完成 1 项');
  await expect(drawer.locator('.log-list li')).toHaveText([/整理书桌/]);
  // 展开行在所选日期之后、整行宽度
  const cell = (await today.boundingBox())!;
  const row = (await drawer.boundingBox())!;
  expect(row.y).toBeGreaterThan(cell.y + cell.height - 1);

  await today.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(today).toBeFocused();

  await today.press('Enter');
  await drawer.getByRole('button', { name: '在日视图中查看' }).click();
  await expect(main.locator('.period')).toHaveText('今天');
  await expect(main.locator('.timeline li')).toHaveText([/整理书桌/]);
});

test('#37 界面音效：新建、完成、全部完成、删除时发声；关闭后不再发声；设置中可切换风格与音量', async () => {
  const main = await windowByPage('main');
  // 统计合成的音：每个音至少创建一个振荡器或噪声源
  await main.evaluate(() => {
    const w = window as unknown as { __notes: number };
    w.__notes = 0;
    const osc = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function (this: AudioContext) {
      w.__notes++;
      return osc.call(this);
    };
  });
  const notes = () => main.evaluate(() => (window as unknown as { __notes: number }).__notes);

  await addTodo(main, '浇花');
  await expect.poll(notes).toBeGreaterThan(0);
  let before = await notes();
  await main.getByRole('checkbox', { name: '完成：浇花' }).click();
  // 今天最后一项：全部完成为 4 个音（木质轻敲每个音含基音与泛音两个振荡器）
  await expect.poll(async () => (await notes()) - before).toBe(8);

  before = await notes();
  await addTodo(main, '取快递');
  await main.locator('.todo', { hasText: '取快递' }).click();
  await main.getByRole('button', { name: '删除 取快递' }).click();
  await expect.poll(async () => (await notes()) - before).toBeGreaterThan(2);

  // 设置：关闭后操作不再发声
  await main.locator('.sidebar-footer .nav-item', { hasText: '设置' }).click();
  await expect(main.getByRole('group', { name: '音效风格' }).getByRole('button', { name: '木质轻敲' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await main.getByRole('group', { name: '音效风格' }).getByRole('button', { name: '清亮风铃' }).click();
  await expect(main.getByRole('group', { name: '音效风格' }).getByRole('button', { name: '清亮风铃' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await main.getByRole('switch', { name: '界面音效' }).click();
  await expect(main.getByRole('group', { name: '音效风格' })).toHaveCount(0);
  await main.locator('.nav-item', { hasText: '今天' }).first().click();
  before = await notes();
  await addTodo(main, '静音时新建');
  await main.waitForTimeout(200);
  expect(await notes()).toBe(before);
});

test('#42 / #46 节假日设置显示已包含到哪一年与上次更新时间', async () => {
  const main = await windowByPage('main');
  await main.locator('.sidebar-footer .nav-item', { hasText: '设置' }).click();
  const row = main.locator('.setting', { has: main.getByRole('switch', { name: '自动更新节假日' }) });
  await expect(row).toContainText('尚未联网更新，使用安装包内置的数据');
  // #46：显示已包含到哪一年（内置数据至少包含本年）
  await expect(row).toContainText(/已包含到 20\d\d 年的放假安排/);
  await expect(row).not.toContainText('年的安排');
  await expect(row.getByRole('button', { name: '立即更新' })).toBeEnabled();
  // 记录过更新时间后显示具体时间
  await main.evaluate(() => window.xtodoy.settings.set('holidayCheckedAt', new Date().setHours(9, 5, 0, 0)));
  await expect(row).toContainText('更新于 今天 09:05');
});

test('#41 背景图：内置背景铺满窗口、面板半透明；上传图片缩放后保存；可调参数并取消', async () => {
  const main = await windowByPage('main');
  await main.evaluate(() => window.xtodoy.settings.set('theme', 'light')); // 主色按浅色主题断言
  await main.locator('.sidebar-footer .nav-item', { hasText: '设置' }).click();
  const presets = main.getByRole('group', { name: '背景图' });
  await expect(presets.getByRole('button', { name: '无' })).toHaveAttribute('aria-pressed', 'true');
  await expect(main.locator('.app-bg')).toHaveCount(0);

  await presets.getByRole('button', { name: '远山' }).click();
  await expect(main.locator('.window')).toHaveClass(/has-bg/);
  expect(await main.locator('.app-bg').evaluate((e) => getComputedStyle(e).backgroundImage)).toContain('svg');
  // 面板半透明（默认 72%）
  expect(await main.locator('.sidebar').evaluate((e) => getComputedStyle(e).backgroundColor)).toMatch(
    /0\.72|oklab|color\(/,
  );

  // 调整参数：方向键改变滑块后保存
  const blur = main.getByRole('slider', { name: '模糊' });
  await blur.focus();
  await blur.press('ArrowRight');
  await expect
    .poll(async () =>
      main.evaluate(async () => {
        const r = await window.xtodoy.settings.get();
        return r.ok ? r.data.background.blur : -1;
      }),
    )
    .toBe(7);
  await main.getByRole('group', { name: '背景显示位置' }).getByRole('button', { name: '顶部' }).click();
  await expect(main.locator('.window')).toHaveAttribute('style', /--bg-pos: top/);

  // 上传：替换文件对话框，生成一张 4000×1000 的图片，保存后最长边缩到 2560
  const file = join(dataDir, 'wide.png');
  await app.evaluate(({ dialog, nativeImage }, path) => {
    const w = 4000;
    const h = 1000;
    const buf = Buffer.alloc(w * h * 4, 0x80);
    const fs = process.getBuiltinModule('node:fs');
    fs.writeFileSync(path, nativeImage.createFromBitmap(buf, { width: w, height: h }).toPNG());
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog;
  }, file);
  await presets.getByRole('button', { name: '上传图片' }).click();
  await expect(presets.getByRole('button', { name: '更换自定义图片' })).toHaveAttribute('aria-pressed', 'true');
  const saved = readdirSync(join(dataDir, 'backgrounds'));
  expect(saved).toHaveLength(1);
  const size = await app.evaluate(
    ({ nativeImage }, p) => nativeImage.createFromPath(p).getSize(),
    join(dataDir, 'backgrounds', saved[0]!),
  );
  expect(size).toEqual({ width: 2560, height: 640 });
  expect(await main.locator('.app-bg').evaluate((e) => getComputedStyle(e).backgroundImage)).toContain(
    'data:image/jpeg',
  );
  const root = main.locator('html');
  await expect(root).toHaveClass(/\bhas-bg\b/);
  await expect(root).toHaveCSS('--primary', '#2563eb');
  await expect(root).toHaveCSS('--acc-tint-surface', '#858585');

  await presets.getByRole('button', { name: '无' }).click();
  await expect(main.locator('.app-bg')).toHaveCount(0);
  await expect(main.getByRole('slider', { name: '模糊' })).toHaveCount(0);
});

test('#47 柔和同调：浅色和深色下拉菜单、统计和 Windows 标题栏随背景切换', async () => {
  const main = await windowByPage('main');
  const root = main.locator('html');
  await main.evaluate(() => window.xtodoy.settings.set('theme', 'light'));
  await expect(root).not.toHaveClass(/\bdark\b/);
  await main.locator('.sidebar-footer .nav-item', { hasText: '设置' }).click();
  const presets = main.getByRole('group', { name: '背景图' });
  const weekStart = main.getByRole('combobox', { name: '每周起始日' });
  const menu = main.getByRole('listbox');
  const selected = menu.locator('.select-item[data-state="checked"]');
  const menuColors = () =>
    selected.evaluate((item) => ({
      field: getComputedStyle(item.closest('.select-content')!).backgroundColor,
      selection: getComputedStyle(item).backgroundColor,
      icon: getComputedStyle(item.querySelector('.select-check')!).color,
    }));

  const tracksTitleBar = await app.evaluate(({ BrowserWindow }) => {
    if (process.platform !== 'win32') return false;
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/main/index.html'))!;
    const setOverlay = win.setTitleBarOverlay.bind(win);
    win.setTitleBarOverlay = (options) => {
      setOverlay(options);
      Reflect.set(win, 'lastOverlayForTest', options);
    };
    return true;
  });
  const titleBar = () =>
    app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('/main/index.html'))!;
      return Reflect.get(win, 'lastOverlayForTest') as { color: string; symbolColor: string } | undefined;
    });

  await weekStart.click();
  const defaultColors = await menuColors();
  expect(defaultColors.icon).toBe('rgb(37, 99, 235)');
  await main.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  await presets.getByRole('button', { name: '暖沙' }).click();
  await expect(root).toHaveClass(/\bhas-bg\b/);
  await expect(root).toHaveCSS('--primary', '#b45309');
  if (tracksTitleBar) await expect.poll(titleBar).toEqual({ color: '#00000000', symbolColor: '#23212b' });
  await weekStart.click();
  await expect(main.locator('#root .select-content')).toHaveCount(0);
  const lightColors = await menuColors();
  expect(lightColors.selection).not.toBe(defaultColors.selection);
  expect(lightColors.field).not.toBe(defaultColors.field);
  expect(lightColors.icon).toBe('rgb(180, 83, 9)');
  await main.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  await main.evaluate(() => window.xtodoy.settings.set('theme', 'dark'));
  await expect(root).toHaveClass(/\bdark\b/);
  if (tracksTitleBar) await expect.poll(titleBar).toEqual({ color: '#00000000', symbolColor: '#f3eff8' });
  await weekStart.click();
  const darkColors = await menuColors();
  expect(darkColors.selection).not.toBe(lightColors.selection);
  expect(darkColors.icon).not.toBe(lightColors.icon);
  expect(darkColors.icon).not.toBe('rgb(96, 165, 250)');
  await main.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  const statsNav = main.locator('.sidebar-footer .nav-item', { hasText: '统计' });
  await statsNav.click();
  await main.getByRole('group', { name: '统计维度' }).getByRole('button', { name: '周' }).click();
  const chart = main.getByRole('img', { name: /折线图/ });
  const darkPrimary = await root.evaluate((html) => html.style.getPropertyValue('--acc-d').trim());
  await expect(chart).toHaveCSS('--chart-1', darkPrimary);
  await expect(chart.locator('.dot.today')).toHaveCSS('fill', darkColors.icon);
  await main.getByRole('group', { name: '统计维度' }).getByRole('button', { name: '月' }).click();
  await expect(main.locator('.hm-cell').first()).toHaveCSS('--heat-4', darkPrimary);

  await main.locator('.sidebar-footer .nav-item', { hasText: '设置' }).click();
  await presets.getByRole('button', { name: '无' }).click();
  await expect(root).not.toHaveClass(/\bhas-bg\b/);
  await expect(main.locator('.window')).not.toHaveClass(/\bhas-bg\b/);
  expect(await root.evaluate((html) => Array.from(html.style).filter((name) => name.startsWith('--acc-')))).toEqual([]);
  await expect(root).toHaveCSS('--primary', '#60a5fa');
  await expect(root).toHaveCSS('--chart-1', '#60a5fa');
  if (tracksTitleBar) await expect.poll(titleBar).toEqual({ color: '#0c1324', symbolColor: '#e2e8f0' });

  await main.evaluate(() => window.xtodoy.settings.set('theme', 'light'));
  await expect(root).toHaveCSS('--chart-1', '#2563eb');
  await weekStart.click();
  expect(await menuColors()).toEqual(defaultColors);
});
