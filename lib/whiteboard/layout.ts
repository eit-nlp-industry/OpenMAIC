import type { ParsedAction } from '@/lib/types/chat';

/**
 * The model places each whiteboard box on its own. A column of cells then
 * gets different widths, and a caption wraps because its box is narrower
 * than the sentence. This pass only corrects that geometry: shared column
 * width, and a text box wide enough for one line. It does not decide what
 * the drawing means.
 */

const MIN_X = 40;
const MAX_X = 960;
const MIN_Y = 40;
const MAX_Y = 523;
const MAX_WIDTH = MAX_X - MIN_X;
const MAX_HEIGHT = MAX_Y - MIN_Y;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

function numberValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readBox(params: Record<string, unknown>, fallback: Box): Box | null {
  const x = numberValue(params.x);
  const y = numberValue(params.y);
  if (x === null || y === null) return null;
  const width = numberValue(params.width) ?? fallback.width;
  const height = numberValue(params.height) ?? fallback.height;
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

function writeBox(params: Record<string, unknown>, box: Box): void {
  params.x = box.x;
  params.y = box.y;
  params.width = box.width;
  params.height = box.height;
}

function clampBox(box: Box): Box {
  const width = Math.min(Math.max(box.width, 1), MAX_WIDTH);
  const height = Math.min(Math.max(box.height, 1), MAX_HEIGHT);
  return {
    x: Math.min(Math.max(box.x, MIN_X), MAX_X - width),
    y: Math.min(Math.max(box.y, MIN_Y), MAX_Y - height),
    width,
    height,
  };
}

/** Width that keeps one line of text from wrapping, including the renderer's padding. */
export function estimateWhiteboardTextWidth(content: string, fontSize: number): number {
  let width = 0;
  for (const char of content) {
    if (char === '\n' || char === '\r') continue;
    const code = char.codePointAt(0) ?? 0;
    width += code > 255 ? fontSize : fontSize * 0.6;
  }
  return Math.ceil(width + 28);
}

export function fitWhiteboardTextBox(box: Box, content: string, fontSize: number): Box {
  const next = { ...box };
  if (!content.includes('\n')) {
    const needed = estimateWhiteboardTextWidth(content, fontSize);
    if (next.width < needed) {
      const center = next.x + next.width / 2;
      next.width = needed;
      next.x = center - needed / 2;
    }
    next.height = Math.max(next.height, fontSize + 28);
  }
  return clampBox(next);
}

function centerOf(box: Box): number {
  return box.x + box.width / 2;
}

function overlaps(a: Box, b: Box): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) return 0;
  return width * height;
}

interface RectItem {
  index: number;
  box: Box;
}

function columnGroups(rects: RectItem[]): RectItem[][] {
  const ordered = [...rects].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const groups: RectItem[][] = [];
  for (const rect of ordered) {
    const group = groups[groups.length - 1];
    const previous = group?.[group.length - 1];
    if (!previous) {
      groups.push([rect]);
      continue;
    }
    const gap = rect.box.y - (previous.box.y + previous.box.height);
    const centersClose = Math.abs(centerOf(rect.box) - centerOf(previous.box)) <= 60;
    const heightRatio =
      Math.min(rect.box.height, previous.box.height) /
      Math.max(rect.box.height, previous.box.height);
    const widthRatio =
      Math.min(rect.box.width, previous.box.width) / Math.max(rect.box.width, previous.box.width);
    if (gap >= -8 && gap <= 72 && centersClose && heightRatio >= 0.6 && widthRatio >= 0.55) {
      group.push(rect);
    } else {
      groups.push([rect]);
    }
  }
  return groups.filter((group) => group.length >= 2);
}

function layoutDrawRun(actions: ParsedAction[]): ParsedAction[] {
  const next = actions.map((action) => ({ ...action, params: { ...action.params } }));
  const rects: RectItem[] = [];
  next.forEach((action, index) => {
    if (action.actionName !== 'wb_draw_shape' || action.params.shape !== 'rectangle') return;
    const box = readBox(action.params, { x: 0, y: 0, width: 0, height: 0 });
    if (box) rects.push({ index, box });
  });

  const groups = columnGroups(rects);
  for (const group of groups) {
    const width = Math.max(...group.map((item) => item.box.width));
    const centers = group.map((item) => centerOf(item.box)).sort((a, b) => a - b);
    const center = centers[Math.floor(centers.length / 2)] ?? centerOf(group[0].box);
    for (const item of group) {
      item.box = clampBox({ ...item.box, width, x: center - width / 2 });
      writeBox(next[item.index].params, item.box);
    }
  }

  const placed = new Set<number>();
  next.forEach((action, index) => {
    if (action.actionName !== 'wb_draw_text') return;
    const content = typeof action.params.content === 'string' ? action.params.content : '';
    if (!content || content.includes('\n') || content.startsWith('<')) return;
    const fontSize = numberValue(action.params.fontSize) ?? 18;
    const box = readBox(action.params, { x: 0, y: 0, width: 400, height: 100 });
    if (!box) return;
    const fitted = fitWhiteboardTextBox(box, content, fontSize);
    const host = rects.find((rect) => {
      const area = fitted.width * fitted.height;
      return overlaps(fitted, rect.box) / area > 0.5;
    });
    if (host && estimateWhiteboardTextWidth(content, fontSize) <= host.box.width + 8) {
      writeBox(action.params, host.box);
      action.params.align = 'center';
      placed.add(index);
      return;
    }
    writeBox(action.params, fitted);
  });

  next.forEach((action, index) => {
    if (placed.has(index) || action.actionName !== 'wb_draw_text') return;
    const content = typeof action.params.content === 'string' ? action.params.content : '';
    if (!content || content.includes('\n') || content.startsWith('<')) return;
    const box = readBox(action.params, { x: 0, y: 0, width: 400, height: 100 });
    if (!box) return;
    const fontSize = numberValue(action.params.fontSize) ?? 18;
    const group = groups.find((items) => {
      const top = Math.min(...items.map((item) => item.box.y));
      const left = Math.min(...items.map((item) => item.box.x));
      const right = Math.max(...items.map((item) => item.box.x + item.box.width));
      const above = box.y <= top + 24 && top - box.y < 160;
      const horizontallyNear = box.x + box.width > left && box.x < right;
      return above && horizontallyNear;
    });
    if (!group) return;
    const left = Math.min(...group.map((item) => item.box.x));
    const width = Math.max(...group.map((item) => item.box.width));
    const needed = Math.max(box.width, width, estimateWhiteboardTextWidth(content, fontSize));
    const fitted = clampBox({
      ...box,
      width: needed,
      x: left + width / 2 - needed / 2,
    });
    writeBox(action.params, fitted);
    action.params.align = 'center';
  });

  return next;
}

export function layoutWhiteboardActions(actions: ParsedAction[]): ParsedAction[] {
  const laid: ParsedAction[] = [];
  let run: ParsedAction[] = [];
  const flush = () => {
    if (run.length === 0) return;
    laid.push(...layoutDrawRun(run));
    run = [];
  };
  for (const action of actions) {
    if (action.actionName.startsWith('wb_draw_')) run.push(action);
    else {
      flush();
      laid.push(action);
    }
  }
  flush();
  return laid;
}
