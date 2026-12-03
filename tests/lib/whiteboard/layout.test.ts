import { describe, expect, it } from 'vitest';
import {
  estimateWhiteboardTextWidth,
  fitWhiteboardTextBox,
  layoutWhiteboardActions,
} from '@/lib/whiteboard/layout';
import type { ParsedAction } from '@/lib/types/chat';

function action(actionName: string, params: Record<string, unknown>, actionId = actionName): ParsedAction {
  return { actionId, actionName, params };
}

describe('layoutWhiteboardActions', () => {
  it('gives a sloppy stack one shared width and keeps a caption on one line', () => {
    const caption = 'push 从顶压入，pop 从顶弹出';
    const laid = layoutWhiteboardActions([
      action('wb_draw_text', {
        content: caption,
        x: 380,
        y: 140,
        width: 180,
        height: 60,
        fontSize: 20,
      }),
      action(
        'wb_draw_shape',
        { shape: 'rectangle', x: 360, y: 210, width: 280, height: 48, fillColor: '#5b9bd5' },
        'c',
      ),
      action(
        'wb_draw_shape',
        { shape: 'rectangle', x: 400, y: 274, width: 200, height: 48, fillColor: '#5b9bd5' },
        'b',
      ),
      action(
        'wb_draw_shape',
        { shape: 'rectangle', x: 410, y: 338, width: 180, height: 48, fillColor: '#9dc3e6' },
        'a',
      ),
      action('wb_draw_text', { content: 'C (栈顶)', x: 430, y: 222, width: 80, height: 28, fontSize: 18 }, 'label'),
    ]);

    const shapes = laid.filter((item) => item.actionName === 'wb_draw_shape');
    expect(shapes.map((item) => item.params.width)).toEqual([280, 280, 280]);
    expect(shapes.map((item) => item.params.x)).toEqual([360, 360, 360]);
    expect(shapes.map((item) => item.params.fillColor)).toEqual(['#5b9bd5', '#5b9bd5', '#9dc3e6']);

    const title = laid[0];
    const needed = estimateWhiteboardTextWidth(caption, 20);
    expect(title.params.width).toBeGreaterThanOrEqual(needed);
    expect(title.params.align).toBe('center');
    expect((title.params.x as number) + (title.params.width as number) / 2).toBeCloseTo(500, 0);

    const label = laid.find((item) => item.actionId === 'label');
    expect(label?.params).toMatchObject({ x: 360, width: 280, align: 'center' });
  });

  it('leaves a wide and a narrow bar alone when they are not one column', () => {
    const original = [
      action('wb_draw_shape', { shape: 'rectangle', x: 80, y: 80, width: 120, height: 36 }),
      action('wb_draw_shape', { shape: 'rectangle', x: 80, y: 140, width: 420, height: 36 }),
    ];
    expect(layoutWhiteboardActions(original).map((item) => item.params.width)).toEqual([120, 420]);
  });

  it('does not merge columns across a clear', () => {
    const laid = layoutWhiteboardActions([
      action('wb_draw_shape', { shape: 'rectangle', x: 100, y: 80, width: 200, height: 40 }, 'top'),
      action('wb_draw_shape', { shape: 'rectangle', x: 120, y: 136, width: 160, height: 40 }, 'bottom'),
      action('wb_clear', {}),
      action('wb_draw_shape', { shape: 'rectangle', x: 500, y: 80, width: 100, height: 40 }, 'other'),
    ]);
    expect(laid.map((item) => item.actionName)).toEqual([
      'wb_draw_shape',
      'wb_draw_shape',
      'wb_clear',
      'wb_draw_shape',
    ]);
    expect(laid[0].params.width).toBe(200);
    expect(laid[1].params.width).toBe(200);
    expect(laid[3].params.width).toBe(100);
  });

  it('widens a single caption without moving a short label that already fits', () => {
    const fitted = fitWhiteboardTextBox(
      { x: 400, y: 40, width: 120, height: 30 },
      '从顶压入，从顶弹出',
      22,
    );
    expect(fitted.width).toBeGreaterThanOrEqual(estimateWhiteboardTextWidth('从顶压入，从顶弹出', 22));
    expect(fitted.x + fitted.width / 2).toBeCloseTo(460, 0);

    const shortLabel = fitWhiteboardTextBox({ x: 100, y: 100, width: 80, height: 28 }, 'A', 18);
    expect(shortLabel).toMatchObject({ x: 100, width: 80 });
  });
});
