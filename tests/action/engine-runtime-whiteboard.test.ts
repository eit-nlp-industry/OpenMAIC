import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { StageStore } from '@/lib/api/stage-api';
import type { Action } from '@/lib/types/action';
import { ActionEngine } from '@/lib/action/engine';

const mocks = vi.hoisted(() => ({
  addElement: vi.fn(),
  append: vi.fn(),
  setWhiteboardOpen: vi.fn(),
  setState: vi.fn(),
  projection: null as {
    stageId: string;
    lastSeq: number | null;
    whiteboard: {
      id: string;
      elements: Array<{ id: string; type: string; content?: string }>;
      viewportSize: number;
      viewportRatio: number;
    };
  } | null,
}));

vi.mock('@/lib/api/stage-api', () => ({
  createStageAPI: () => ({
    whiteboard: {
      get: () => ({ success: true, data: { id: 'stage-board', elements: [] } }),
      addElement: mocks.addElement,
    },
  }),
}));

vi.mock('@/lib/store/canvas', () => ({
  useCanvasStore: {
    getState: () => ({
      whiteboardOpen: true,
      runtimeWhiteboardProjection: mocks.projection,
      setWhiteboardOpen: mocks.setWhiteboardOpen,
      setWhiteboardClearing: vi.fn(),
      setRuntimeWhiteboardProjection: (projection: typeof mocks.projection) => {
        mocks.projection = projection;
      },
    }),
    setState: mocks.setState,
  },
}));

vi.mock('@/lib/whiteboard/runtime/store', () => ({
  getWhiteboardRuntimeService: () => ({
    append: mocks.append,
    read: vi.fn(),
  }),
}));

const stageStore = {
  getState: () => ({ stage: { id: 'stage-1' } }),
} as unknown as StageStore;

describe('live whiteboard actions follow the visible runtime board', () => {
  beforeEach(() => {
    mocks.addElement.mockReset();
    mocks.append.mockReset();
    mocks.setState.mockReset();
    mocks.projection = {
      stageId: 'stage-1',
      lastSeq: 4,
      whiteboard: {
        id: 'runtime-board',
        elements: [],
        viewportSize: 1000,
        viewportRatio: 0.5625,
      },
    };
    mocks.append.mockImplementation(async (input: { payload: { operation: { element: { id: string; type: string; content?: string } } } }) => {
      const element = input.payload.operation.element;
      const whiteboard = {
        ...mocks.projection!.whiteboard,
        elements: [...mocks.projection!.whiteboard.elements, element],
      };
      return {
        committedSeq: mocks.projection!.lastSeq! + 1,
        replayed: false,
        state: { sessionId: 'runtime', lastSeq: mocks.projection!.lastSeq! + 1, whiteboard },
      };
    });
  });

  it('appends a live drawing to the runtime board instead of the hidden stage board', async () => {
    const engine = new ActionEngine(stageStore);
    const action = {
      id: 'draw-sin',
      type: 'wb_draw_text',
      elementId: 'sin-label',
      content: 'sinα=纵坐标',
      x: 40,
      y: 50,
      width: 240,
      height: 60,
    } as Action;

    await engine.execute(action, { silent: true });

    expect(mocks.addElement).not.toHaveBeenCalled();
    expect(mocks.append).toHaveBeenCalledOnce();
    const operation = mocks.append.mock.calls[0]![0].payload.operation;
    expect(operation.kind).toBe('element_added');
    expect(operation.element.id).toBe('sin-label');
    expect(operation.element.content).toContain('sinα=纵坐标');
    expect(mocks.projection?.lastSeq).toBe(5);
    expect(mocks.projection?.whiteboard.elements).toHaveLength(1);
    engine.dispose();
  });

  it('appends shapes and lines onto the same visible board', async () => {
    const engine = new ActionEngine(stageStore);
    await engine.execute(
      {
        id: 'circle',
        type: 'wb_draw_shape',
        shape: 'circle',
        elementId: 'unit-circle',
        x: 100,
        y: 80,
        width: 200,
        height: 200,
      } as Action,
      { silent: true },
    );
    await engine.execute(
      {
        id: 'axis',
        type: 'wb_draw_line',
        elementId: 'x-axis',
        startX: 80,
        startY: 180,
        endX: 320,
        endY: 180,
        points: ['', 'arrow'],
      } as Action,
      { silent: true },
    );

    expect(mocks.addElement).not.toHaveBeenCalled();
    expect(mocks.append).toHaveBeenCalledTimes(2);
    expect(mocks.append.mock.calls[0]![0].payload.operation.element.type).toBe('shape');
    expect(mocks.append.mock.calls[1]![0].payload.operation.element.type).toBe('line');
    expect(mocks.projection?.whiteboard.elements.map((element) => element.type)).toEqual([
      'shape',
      'line',
    ]);
    engine.dispose();
  });

  it('keeps writing the stage board when no runtime whiteboard exists', async () => {
    mocks.projection = null;
    const engine = new ActionEngine(stageStore);
    await engine.execute(
      {
        id: 'draw-stage',
        type: 'wb_draw_text',
        content: '只在旧白板',
        x: 10,
        y: 10,
      } as Action,
      { silent: true },
    );

    expect(mocks.append).not.toHaveBeenCalled();
    expect(mocks.addElement).toHaveBeenCalledOnce();
    engine.dispose();
  });

  it('does not touch the runtime board while playing a lecture overlay', async () => {
    const engine = new ActionEngine(stageStore, null, null, {
      stageId: 'stage-1',
      sceneId: 'scene-1',
    });
    await engine.execute(
      {
        id: 'lecture-draw',
        type: 'wb_draw_text',
        content: '讲课板书',
        x: 10,
        y: 10,
      } as Action,
      { silent: true },
    );

    expect(mocks.append).not.toHaveBeenCalled();
    engine.dispose();
  });
});
