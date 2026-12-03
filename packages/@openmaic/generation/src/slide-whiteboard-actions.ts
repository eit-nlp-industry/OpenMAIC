import type { Action } from '@openmaic/dsl';
import { validateAction } from '@openmaic/dsl';
import { nanoid } from 'nanoid';
import type { MediaGenerationRequest } from './outline-types.js';

function isUsableDrawing(action: Action): boolean {
  if (!validateAction(action).valid) return false;

  switch (action.type) {
    case 'wb_draw_text':
      return !!action.content.trim() && !action.content.trimStart().startsWith('<');
    case 'wb_draw_image':
      return (
        [action.x, action.y, action.width, action.height].every(Number.isFinite) &&
        action.x >= 0 &&
        action.y >= 0 &&
        action.width > 0 &&
        action.height > 0 &&
        action.x + action.width <= 1000 &&
        action.y + action.height <= 563
      );
    case 'wb_draw_latex':
      return !!action.latex.trim();
    case 'wb_draw_code':
      return !!action.code.trim() && !!action.language.trim();
    case 'wb_draw_shape':
      return ['rectangle', 'circle', 'triangle'].includes(action.shape);
    case 'wb_draw_line':
      return action.startX !== action.endX || action.startY !== action.endY;
    case 'wb_draw_table': {
      const columns = Array.isArray(action.data[0]) ? action.data[0].length : 0;
      return (
        columns > 0 &&
        action.data.every(
          (row) =>
            Array.isArray(row) &&
            row.length === columns &&
            row.every((cell) => typeof cell === 'string'),
        )
      );
    }
    case 'wb_draw_chart': {
      const { labels, legends, series } = action.data;
      return (
        ['bar', 'column', 'line', 'pie', 'ring', 'area', 'radar', 'scatter'].includes(
          action.chartType,
        ) &&
        Array.isArray(labels) &&
        labels.length > 0 &&
        labels.every((label) => typeof label === 'string') &&
        Array.isArray(legends) &&
        legends.every((legend) => typeof legend === 'string') &&
        Array.isArray(series) &&
        series.length > 0 &&
        series.length === legends.length &&
        series.every(
          (row) => Array.isArray(row) && row.length === labels.length && row.every(Number.isFinite),
        )
      );
    }
    default:
      return false;
  }
}

/** Keep slide actions in model order and open a clean board only when there is something to draw. */
export function prepareSlideWhiteboardActions(
  actions: Action[],
  imageSources: ReadonlyMap<string, string>,
  plannedImage?: MediaGenerationRequest,
): Action[] {
  const result: Action[] = [];
  const elementIds = new Set<string>();
  let boardOpen = false;

  const closeBoard = () => {
    if (!boardOpen) return;
    result.push({ id: 'action_' + nanoid(8), type: 'wb_close' });
    boardOpen = false;
    elementIds.clear();
  };

  for (const candidate of actions) {
    let action = candidate;
    if (candidate.type === 'wb_draw_image') {
      const src = imageSources.get(candidate.src);
      if (!src) continue;
      action = { ...candidate, src };
    }
    if (typeof action.type !== 'string' || !action.type.startsWith('wb_')) {
      // Narration can explain the current board. Other actions need the slide visible.
      if (action.type !== 'speech') closeBoard();
      result.push(action);
      continue;
    }

    if (action.type === 'wb_close') {
      closeBoard();
      continue;
    }

    if (action.type === 'wb_delete') {
      if (elementIds.delete(action.elementId)) result.push(action);
      continue;
    }

    // Model-supplied opens and clears cannot pop up an empty board or erase a drawing.
    if (!isUsableDrawing(action)) continue;
    if (!boardOpen) {
      result.push(
        { id: 'action_' + nanoid(8), type: 'wb_open' },
        { id: 'action_' + nanoid(8), type: 'wb_clear' },
      );
      boardOpen = true;
    }
    if ('elementId' in action && typeof action.elementId === 'string' && action.elementId) {
      if (elementIds.has(action.elementId)) continue;
      elementIds.add(action.elementId);
    }
    result.push(action);
  }

  closeBoard();

  if (
    plannedImage &&
    !result.some(
      (action) => action.type === 'wb_draw_image' && action.src === plannedImage.elementId,
    )
  ) {
    const firstBoard = result.findIndex((action) => action.type === 'wb_open');
    const introEnd = firstBoard < 0 ? result.length : firstBoard;
    const narration = result.flatMap((action, index) =>
      index < introEnd && action.type === 'speech' ? [index] : [],
    );
    const anchor = narration[1] ?? narration[0];
    if (anchor !== undefined) {
      // The outline already selected this teaching visual. Keep it with a
      // narration beat even when the action model forgets to schedule it.
      const [w, h] = (plannedImage.aspectRatio ?? '16:9').split(':').map(Number);
      const width = Math.min(840, (405 * w) / h);
      const height = (width * h) / w;
      result.splice(
        anchor,
        1,
        { id: 'action_' + nanoid(8), type: 'wb_open' },
        { id: 'action_' + nanoid(8), type: 'wb_clear' },
        {
          id: 'action_' + nanoid(8),
          type: 'wb_draw_image',
          src: plannedImage.elementId,
          x: (1000 - width) / 2,
          y: 48,
          width,
          height,
        },
        result[anchor],
        { id: 'action_' + nanoid(8), type: 'wb_close' },
      );
    }
  }

  return result;
}
