import { describe, expect, it } from 'vitest';
import {
  accentTokens,
  BACKGROUND_PRESETS,
  backgroundAccent,
  backgroundPalette,
  contrastRatio,
  DEFAULT_BACKGROUND,
  dominantAccent,
  parseBackground,
  presetImageUrl,
} from '../../src/shared/background';

describe('窗口背景图设置（#41）', () => {
  it('默认无背景；接受内置背景与上传图片的引用，参数四舍五入到百分位', () => {
    expect(parseBackground(DEFAULT_BACKGROUND)).toEqual(DEFAULT_BACKGROUND);
    expect(parseBackground({ ...DEFAULT_BACKGROUND, image: 'preset:hills', dim: 0.333 })).toMatchObject({
      image: 'preset:hills',
      dim: 0.33,
    });
    expect(parseBackground({ ...DEFAULT_BACKGROUND, image: 'custom:custom-1762675200000.jpg' }).image).toBe(
      'custom:custom-1762675200000.jpg',
    );
  });

  it('拒绝未知背景、可能越出数据目录的文件名与超范围参数', () => {
    for (const image of ['preset:unknown', 'custom:../../secret.jpg', 'custom:a.png', 'file:///c:/x.jpg', 'hills'])
      expect(() => parseBackground({ ...DEFAULT_BACKGROUND, image })).toThrow();
    expect(() => parseBackground({ ...DEFAULT_BACKGROUND, blur: 41 })).toThrow();
    expect(() => parseBackground({ ...DEFAULT_BACKGROUND, dim: 0.8 })).toThrow();
    expect(() => parseBackground({ ...DEFAULT_BACKGROUND, panel: 0.3 })).toThrow();
    expect(() => parseBackground({ ...DEFAULT_BACKGROUND, position: 'left' })).toThrow();
    expect(() => parseBackground(null)).toThrow();
  });

  it('6 个内置背景都生成合法的 SVG data URL', () => {
    expect(BACKGROUND_PRESETS).toHaveLength(6);
    for (const p of BACKGROUND_PRESETS) {
      const url = presetImageUrl(p.id)!;
      expect(url.startsWith('url("data:image/svg+xml,')).toBe(true);
      expect(decodeURIComponent(url.slice(24, -2))).toMatch(/^<svg xmlns='http:\/\/www.w3.org\/2000\/svg'.*<\/svg>$/s);
    }
    expect(presetImageUrl('nope')).toBeNull();
  });
});

describe('背景主色（#47）', () => {
  it('每个内置背景都有主色；按主题调整后与白字 / 深色底对比度 ≥ 4.5', () => {
    for (const p of BACKGROUND_PRESETS) {
      expect(p.accent).toMatch(/^#[0-9a-f]{6}$/);
      expect(contrastRatio(accentTokens(p.accent, false).primary, '#ffffff')).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(accentTokens(p.accent, true).primary, '#0a1020')).toBeGreaterThanOrEqual(4.5);
    }
    // 已满足对比度的颜色不改动
    expect(accentTokens('#2563eb', false).primary).toBe('#2563eb');
  });

  it.each([
    '#000000',
    '#ffffff',
    '#ffff00',
    '#ff8000',
    '#bb7733',
    '#00ff00',
    '#00ffff',
    '#0000ff',
    '#ff00ff',
    ...BACKGROUND_PRESETS.map((preset) => preset.accent),
  ])('为 %s 派生浅色和深色同调色板，保证主色、选中文字和热力图对比度', (seed) => {
    // 按 app.css 的比例合成不透明的面板与选中底色。
    const mix = (tint: string, base: string, amount: number, round = Math.round) =>
      '#' +
      [1, 3, 5]
        .map((offset) => {
          const a = parseInt(tint.slice(offset, offset + 2), 16);
          const b = parseInt(base.slice(offset, offset + 2), 16);
          return round(a * amount + b * (1 - amount))
            .toString(16)
            .padStart(2, '0');
        })
        .join('');

    for (const dark of [false, true]) {
      const palette = backgroundPalette(seed, dark);
      const references = dark
        ? [
            '#0a1020',
            '#201827',
            mix(palette.tintSurface, '#15141a', 0.14, Math.ceil),
            mix(palette.tintSunken, '#15141a', 0.2, Math.ceil),
          ]
        : ['#ffffff'];
      expect(palette.tintSurface).toMatch(/^#[0-9a-f]{6}$/);
      expect(palette.tintSunken).toMatch(/^#[0-9a-f]{6}$/);
      expect(palette.tintSurface).not.toBe(palette.tintSunken);
      for (const background of references) {
        expect(contrastRatio(palette.primary, background)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(palette.hover, background)).toBeGreaterThanOrEqual(4.5);
      }
      expect(
        contrastRatio(palette.softFg, mix(palette.primary, dark ? '#211a28' : '#fcfafe', dark ? 0.28 : 0.2)),
      ).toBeGreaterThanOrEqual(4.5);
      expect(palette.chart1).toBe(palette.primary);
      expect(palette.chartAreaFrom).toMatch(/^rgba\(\d+, \d+, \d+, 0\.40\)$/);
      expect(palette.chartAreaTo).toBe(palette.chartAreaFrom.replace('0.40', '0.04'));
      expect(palette.heat).toHaveLength(5);
      expect(new Set(palette.heat.map(({ bg }) => bg)).size).toBe(5);
      expect(palette.heat[4]?.bg).toBe(palette.chart1);
      for (const { bg, fg } of palette.heat) expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('暖色保留色相；黑白图片使用品牌蓝控件和中性面板', () => {
    for (const dark of [false, true]) {
      const warm = backgroundPalette('#ff8000', dark);
      const [red, green, blue] = [1, 3, 5].map((offset) => parseInt(warm.primary.slice(offset, offset + 2), 16));
      expect(red).toBeGreaterThan(green!);
      expect(green).toBeGreaterThan(blue!);

      const neutral = backgroundPalette(null, dark);
      expect(neutral.primary).toBe(backgroundPalette('#2563eb', dark).primary);
      expect(neutral.tintSurface).toMatch(/^#([0-9a-f]{2})\1\1$/);
      expect(neutral.tintSunken).toMatch(/^#([0-9a-f]{2})\1\1$/);
    }
  });

  it('从像素中取饱和度高、数量多的颜色；黑白图片没有主色', () => {
    const px = (colors: [number, number, number, number][]) =>
      new Uint8Array(colors.flatMap(([r, g, b, n]) => Array.from({ length: n }, () => [r, g, b, 255]).flat()));
    // 大片灰白中有一块橙色：取橙色
    expect(
      dominantAccent(
        px([
          [240, 240, 240, 80],
          [234, 88, 12, 20],
        ]),
      ),
    ).toBe('#ea580c');
    // BGRA 顺序（Electron nativeImage.toBitmap）
    expect(dominantAccent(px([[12, 88, 234, 20]]), 'bgra')).toBe('#ea580c');
    expect(
      dominantAccent(
        px([
          [128, 128, 128, 100],
          [30, 30, 30, 50],
        ]),
      ),
    ).toBeNull();
  });

  it('当前背景的主色：内置用预设，上传用提取的颜色，无背景为 null', () => {
    expect(backgroundAccent({ ...DEFAULT_BACKGROUND, image: 'preset:sand' })).toBe('#b45309');
    expect(
      backgroundAccent({ ...DEFAULT_BACKGROUND, image: 'custom:custom-1762675200000.jpg', accent: '#123456' }),
    ).toBe('#123456');
    expect(backgroundAccent(DEFAULT_BACKGROUND)).toBeNull();
    expect(() => parseBackground({ ...DEFAULT_BACKGROUND, accent: 'red' })).toThrow();
    // 旧版本保存的设置没有 accent 字段
    const old: Partial<typeof DEFAULT_BACKGROUND> = { ...DEFAULT_BACKGROUND };
    delete old.accent;
    expect(parseBackground(old).accent).toBeNull();
  });
});
