import { describe, expect, it } from 'vitest';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { buildGenerationTools } from '@/lib/server/agent-runtime/generation-tools';
import { buildImportPptxTool } from '@/lib/server/agent-runtime/import-pptx';
import {
  withPptxProcessing,
  pptxMaterialsForTurn,
} from '@/lib/server/agent-runtime/pptx-processing';
import type { CourseDocument, CourseStore } from '@/lib/server/agent-runtime/course-tools';

function fixture(
  mode: 'reference' | 'import' | undefined,
  fail = false,
  options: {
    twoPages?: boolean;
    hasTts?: boolean;
    failActions?: boolean;
    existingStage?: boolean;
    emptyActions?: boolean;
  } = {},
) {
  let document: CourseDocument | null = options.existingStage
    ? ({
        stage: { id: 'stage-1', name: 'Existing lesson', createdAt: 1, updatedAt: 1 },
        scenes: [],
      } as unknown as CourseDocument)
    : null;
  let parses = 0;
  let generations = 0;
  const prompts: string[] = [];
  let audioCalls = 0;
  let emptyActionCalls = 0;
  const material = { materialId: 'mat-ppt', originalName: 'lesson.pptx', pptxMode: mode };
  const store = {
    async loadDocument() {
      return document;
    },
    async putScene(_stageId: string, scene: CourseDocument['scenes'][number]) {
      document!.scenes = document!.scenes.map((item) => (item.id === scene.id ? scene : item));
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
          script: 'Original speaker notes: define a data element.',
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
        ...(options.twoPages ? [{ id: 'second-page', elements: [] }] : []),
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
  const actionTools = buildGenerationTools({
    store,
    ...(options.emptyActions
      ? {
          generateActions: async () => {
            emptyActionCalls++;
            return [];
          },
        }
      : {}),
    stageAccess: async () => ({ kind: 'owned' }),
    onCheckpoint: () => {},
    aiCall: async (_system, user) => {
      prompts.push(user);
      if (options.failActions) throw new Error('actions failed');
      return JSON.stringify([{ type: 'text', content: `Generated narration ${prompts.length}` }]);
    },
    synthesizeTts: async () => {
      audioCalls++;
      return { available: true, changed: false, generated: 0, skipped: 0, failed: [] };
    },
  });
  const tools = withPptxProcessing(
    [create, importer, generate, ...actionTools] as unknown as AgentTool<never, never>[],
    () => [material],
    { hasTts: options.hasTts ?? false },
  );
  const call = (name: string, params: Record<string, unknown>) =>
    tools.find((t) => t.name === name)!.execute('call-1', params as never);
  return {
    call,
    prompts,
    audioCalls: () => audioCalls,
    emptyActionCalls: () => emptyActionCalls,
    document: () => document,
    parses: () => parses,
    generations: () => generations,
  };
}

describe('server-selected PPTX processing', () => {
  it('generates each imported page sequentially with original notes and saved previous narration', async () => {
    const f = fixture('import', false, { twoPages: true });
    const result = await f.call('create_stage', {});
    expect(result).not.toMatchObject({ isError: true });
    expect(f.prompts).toHaveLength(2);
    expect(f.prompts[0]).toContain('Original speaker notes: define a data element.');
    expect(f.prompts[0]).toContain('Place each spotlight immediately before');
    expect(f.prompts[1]).toContain('Generated narration 1');
    expect(f.prompts[1]).toContain('No speaker notes');
    expect(f.document()?.scenes.map((s) => s.actions?.[0]?.type)).toEqual(['speech', 'speech']);
    expect(f.audioCalls()).toBe(0);
    expect(f.document()?.scenes[0].content).toMatchObject({
      canvas: { script: 'Original speaker notes: define a data element.' },
    });
    await f.call('import_pptx', { stageId: 'stage-1', materialId: 'mat-ppt' });
    await f.call('generate_scene', { stageId: 'stage-1' });
    expect(f.prompts).toHaveLength(2);
  });
  it('also generates actions for a direct explicit import call and uses TTS only when available', async () => {
    const f = fixture('import', false, { hasTts: true, existingStage: true });
    await f.call('import_pptx', { stageId: 'stage-1', materialId: 'mat-ppt' });
    expect(f.prompts).toHaveLength(1);
    expect(f.audioCalls()).toBe(1);
  });
  it('does not report success or generate later pages when action generation fails', async () => {
    const f = fixture('import', false, { twoPages: true, failActions: true });
    await expect(f.call('create_stage', {})).rejects.toThrow('actions failed');
    expect(f.prompts).toHaveLength(1);
    expect(f.document()?.scenes).toHaveLength(2);
  });

  it('propagates an action tool error result and stops before the next page', async () => {
    const f = fixture('import', false, { twoPages: true, emptyActions: true });
    expect(await f.call('create_stage', {})).toMatchObject({ isError: true });
    expect(f.emptyActionCalls()).toBe(1);
    expect(f.audioCalls()).toBe(0);
  });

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
    expect(f.prompts).toHaveLength(0);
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
    expect(f.prompts).toHaveLength(0);
    await f.call('import_pptx', { stageId: 'stage-1', materialId: 'mat-ppt' });
    expect(f.parses()).toBe(1);
  });

  it('keeps default generate_actions prompts unchanged even on an imported slide with notes', async () => {
    const f = fixture(undefined);
    await f.call('create_stage', {});
    await f.call('import_pptx', { stageId: 'stage-1', materialId: 'mat-ppt' });
    await f.call('generate_actions', { stageId: 'stage-1', order: 1, synthesizeAudio: false });
    expect(f.prompts).toHaveLength(1);
    expect(f.prompts[0]).not.toContain('Original speaker notes (JSON)');
    expect(f.prompts[0]).not.toContain('Place each spotlight immediately before');
    expect(f.prompts[0]).not.toContain('Original speaker notes: define a data element.');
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
