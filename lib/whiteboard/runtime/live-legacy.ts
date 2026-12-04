import type { PPTElement } from '@openmaic/dsl';
import { RuntimeAppendConflictError } from '@openmaic/storage';

import { generateId } from '@/lib/api/stage-api-defaults';
import { useCanvasStore } from '@/lib/store/canvas';

import { getWhiteboardRuntimeService } from './store';
import {
  WHITEBOARD_RUNTIME_PAYLOAD_VERSION,
  WhiteboardRuntimeNoChangeError,
  type WhiteboardRuntimeOperationV1,
} from './types';
import { normalizeAndValidateWhiteboardElement } from './validate';

const ALREADY_EXISTS = 'WHITEBOARD_RUNTIME_ELEMENT_ALREADY_EXISTS';

export interface AuthoritativeWhiteboardRuntime {
  stageId: string;
  lastSeq: number;
}

/**
 * Append one legacy live-classroom whiteboard mutation to the runtime board
 * the learner is actually looking at, then publish that board. A course that
 * already has a runtime whiteboard ignores later writes to `stage.whiteboard`.
 */
export async function commitLiveLegacyWhiteboardOperation(
  target: AuthoritativeWhiteboardRuntime,
  operation: WhiteboardRuntimeOperationV1,
): Promise<void> {
  const service = getWhiteboardRuntimeService();
  let next = canonicalize(operation);
  let expectedLastSeq = target.lastSeq;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await service.append({
        stageId: target.stageId,
        expectedLastSeq,
        payload: {
          payloadVersion: WHITEBOARD_RUNTIME_PAYLOAD_VERSION,
          operationId: generateId('live-legacy'),
          operation: next,
        },
      });
      useCanvasStore.getState().setRuntimeWhiteboardProjection({
        stageId: target.stageId,
        lastSeq: result.committedSeq,
        whiteboard: result.state.whiteboard,
      });
      return;
    } catch (error) {
      if (error instanceof WhiteboardRuntimeNoChangeError) return;
      if (attempt === 1) throw error;
      if (error instanceof RuntimeAppendConflictError) {
        const fresh = await service.read(target.stageId);
        if (fresh.lastSeq === null) throw error;
        expectedLastSeq = fresh.lastSeq;
        continue;
      }
      if (
        next.kind === 'element_added' &&
        error instanceof Error &&
        error.message === ALREADY_EXISTS
      ) {
        next = {
          kind: 'element_added',
          element: normalizeAndValidateWhiteboardElement({
            ...next.element,
            id: generateId(next.element.type),
          }),
        };
        continue;
      }
      throw error;
    }
  }
}

function canonicalize(operation: WhiteboardRuntimeOperationV1): WhiteboardRuntimeOperationV1 {
  if (operation.kind !== 'element_added') return operation;
  const projection = useCanvasStore.getState().runtimeWhiteboardProjection;
  const used = new Set(projection?.whiteboard?.elements.map((element) => element.id) ?? []);
  const requested = operation.element.id;
  const id = requested && !used.has(requested) ? requested : generateId(operation.element.type);
  return {
    kind: 'element_added',
    element: normalizeAndValidateWhiteboardElement(
      omitUndefined({ ...operation.element, id }) as PPTElement,
    ),
  };
}

function omitUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(omitUndefined);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => [key, omitUndefined(item)]),
  );
}
