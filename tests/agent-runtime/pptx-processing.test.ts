import { describe, expect, it } from 'vitest';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { buildImportPptxTool } from '@/lib/server/agent-runtime/import-pptx';
import {
  withPptxProcessing,
  pptxMaterialsForTurn,
} from '@/lib/server/agent-runtime/pptx-processing';
import type { CourseDocument, CourseStore } from '@/lib/server/agent-runtime/course-tools';

function fixture(mode: 'reference' | 'import' | undefined, fail = false) {
  let document: CourseDocument | null = null;
  let parses = 0;
  let generations = 0;
  const material = { materialId: 'mat-ppt', originalName: 'lesson.pptx', pptxMode: mode };
  const store = {
    async loadDocument() {
      return document;
    },
    async saveDocument(value: CourseDocument) {
      document = value;
    },
  } as unknown as CourseStore;
  const importer = buildImportPptxTool({
    store,
    sessionId: 'session-1',
    stageAccess: async () => ({ kind: 'owned' }),
    onCheckpoint: () => {},
    resolveMaterial: async () =>
      ({
        id: 'mat-ppt',
        kind: 'source',
        title: 'lesson.pptx',
        read: async () => ({
          bytes: Buffer.from('PPT'),
          mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        }),
      }) as never,
    parsePptx: async () => {
      parses++;
      if (fail) throw new Error('parser failed');
      return [
        {
          id: 'original-page',
          elements: [
            {
              id: 'original-text',
              type: 'text',
              content: '<p>Original content</p>',
              left: 10,
              top: 20,
              width: 200,
              height: 40,
            },
          ],
        },
      ] as never;
    },
  });
  const create = {
    name: 'create_stage',
    async execute() {
      document = {
        stage: { id: 'stage-1', name: 'Lesson', createdAt: 1, updatedAt: 1 },
        scenes: [],
      } as unknown as CourseDocument;
      return { content: [{ type: 'text', text: 'created' }], details: { stageId: 'stage-1' } };
    },
  };
  const generate = {
    name: 'generate_scene',
    async execute() {
      generations++;
      return { content: [], details: { generated: true } };
    },
  };
  const tools = withPptxProcessing(
    [create, importer, generate] as unknown as AgentTool<never, never>[],
    () => [material],
  );
  const call = (name: string, params: Record<string, unknown>) =>
    tools.find((t) => t.name === name)!.execute('call-1', params as never);
  return { call, document: () => document, parses: () => parses, generations: () => generations };
}

describe('server-selected PPTX processing', () => {
  it('imports original pages automatically after stage creation without a model import call', async () => {
    const f = fixture('import');
    await f.call('create_stage', { title: 'Lesson' });
    expect(f.parses()).toBe(1);
    expect(f.document()?.scenes).toHaveLength(1);
    expect(f.document()?.scenes[0].content).toMatchObject({
      canvas: {
        id: 'original-page',
        elements: [{ id: 'original-text', content: '<p>Original content</p>', left: 10, top: 20 }],
      },
    });
    const result = await f.call('generate_scene', {
      stageId: 'stage-1',
      title: 'Rewrite',
      brief: 'Replace original',
    });
    expect(result).toMatchObject({ isError: true });
    expect(f.generations()).toBe(0);
    expect(f.document()?.scenes).toHaveLength(1);
  });
  it('rejects original-slide import in reference mode but leaves normal generation available', async () => {
    const f = fixture('reference');
    await f.call('create_stage', { title: 'Lesson' });
    expect(f.document()?.scenes).toHaveLength(0);
    expect(
      await f.call('import_pptx', { stageId: 'stage-1', materialId: 'mat-ppt' }),
    ).toMatchObject({ isError: true });
    expect(f.parses()).toBe(0);
    await f.call('generate_scene', { stageId: 'stage-1' });
    expect(f.generations()).toBe(1);
  });
  it('returns an import failure and never falls back to page generation', async () => {
    const f = fixture('import', true);
    expect(await f.call('create_stage', { title: 'Lesson' })).toMatchObject({ isError: true });
    expect(await f.call('generate_scene', { stageId: 'stage-1' })).toMatchObject({ isError: true });
    expect(f.generations()).toBe(0);
    expect(f.document()?.scenes).toHaveLength(0);
  });
  it('keeps legacy requests unchanged when there is no explicit mode', async () => {
    const f = fixture(undefined);
    await f.call('create_stage', { title: 'Lesson' });
    expect(f.parses()).toBe(0);
    await f.call('generate_scene', { stageId: 'stage-1' });
    expect(f.generations()).toBe(1);
    await f.call('import_pptx', { stageId: 'stage-1', materialId: 'mat-ppt' });
    expect(f.parses()).toBe(1);
  });

  it('uses the consumed message boundary rather than a newer queued selection', () => {
    const messages = [
      { seq: 1, materials: [{ pptxMode: 'import' }] },
      { seq: 3, materials: [{ pptxMode: 'reference' }] },
      { seq: 5, materials: [] },
    ];
    expect(pptxMaterialsForTurn(messages, 1)).toEqual(messages[0].materials);
    expect(pptxMaterialsForTurn(messages, 3)).toEqual(messages[1].materials);
    expect(pptxMaterialsForTurn(messages, 5)).toEqual([]);
  });
});
