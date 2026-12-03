import type { AgentTool } from '@earendil-works/pi-agent-core';
import { isPptxMode, type PptxMode } from '@/lib/workbench/pptx-mode';
import { isPptxMaterial } from './pptx-mime';
type SelectedPptx = {
  materialId: string;
  pptxMode: PptxMode;
  originalName?: string;
  mime?: string;
};
function selectedPptx(materials: readonly unknown[]): SelectedPptx[] {
  return materials.filter((value): value is SelectedPptx => {
    if (!value || typeof value !== 'object') return false;
    const material = value as Partial<SelectedPptx>;
    return (
      typeof material.materialId === 'string' &&
      isPptxMode(material.pptxMode) &&
      isPptxMaterial(material)
    );
  });
}
/** A queued selection cannot change the currently executing turn's policy. */
export function pptxMaterialsForTurn(
  messages: Iterable<{ seq: number; materials: unknown[] }>,
  throughSeq: number,
): readonly unknown[] {
  let latest: { seq: number; materials: unknown[] } | undefined;
  for (const message of messages) {
    if (message.seq <= throughSeq && (!latest || message.seq > latest.seq)) latest = message;
  }
  return latest?.materials ?? [];
}
function refused(text: string) {
  return {
    content: [{ type: 'text' as const, text }],
    details: { error: 'pptx_mode_conflict' },
    isError: true,
  };
}
/** Route PPTX in the existing sequential, owner-scoped tool scheduler. */
export function withPptxProcessing(
  tools: AgentTool[],
  materialsForTurn: () => readonly unknown[],
  options: { hasTts: boolean } = { hasTts: false },
): AgentTool[] {
  const importer = tools.find((tool) => tool.name === 'import_pptx');
  const actionGenerator = tools.find((tool) => tool.name === 'generate_actions');
  async function importWithActions(
    callId: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ) {
    const imported = await importer!.execute(callId, params as never, signal);
    if ('isError' in imported && imported.isError) return imported;
    const receipt = imported.details as {
      reused?: boolean;
      pageOrders: number[];
      truncated?: boolean;
    };
    if (receipt.reused) {
      return {
        ...imported,
        content: [
          {
            type: 'text' as const,
            text: 'This PPTX is already imported. Existing pages and actions were kept; no narration was regenerated. Use patch_stage only for requested corrections.',
          },
        ],
      };
    }
    const content = [] as typeof imported.content;
    for (const order of [...receipt.pageOrders].sort((a, b) => a - b)) {
      const generated = await actionGenerator!.execute(
        `${callId}:actions:${order}`,
        {
          stageId: params.stageId,
          order,
          useSourceNotes: true,
          synthesizeAudio: options.hasTts,
        } as never,
        signal,
      );
      if ('isError' in generated && generated.isError) return generated;
      content.push(...generated.content);
    }
    return {
      ...imported,
      content: [
        {
          type: 'text' as const,
          text: `Imported ${receipt.pageOrders.length} original PPTX pages and generated their playback actions in page order.${receipt.truncated ? ' The PPTX exceeded the import page limit and was truncated.' : ''} Do not regenerate these pages or actions unless requested. Use patch_stage for targeted corrections.`,
        },
        ...content,
      ],
    };
  }
  return tools.map(
    (tool) =>
      ({
        ...tool,
        async execute(...args: Parameters<typeof tool.execute>) {
          const [callId, rawParams, signal] = args;
          const selected = selectedPptx(materialsForTurn());
          if (!selected.length) return tool.execute(...args);
          const params = rawParams as Record<string, unknown>;
          if (
            tool.name === 'import_pptx' &&
            selected.some((m) => m.materialId === params.materialId && m.pptxMode === 'reference')
          ) {
            return refused(
              'This PPTX was selected as reference material. Original-page import is disabled for this attachment.',
            );
          }
          const imports = selected.filter((m) => m.pptxMode === 'import');
          if (!imports.length) return tool.execute(...args);
          const directImport =
            tool.name === 'import_pptx' &&
            imports.some((material) => material.materialId === params.materialId);
          if (!directImport && tool.name !== 'create_stage' && tool.name !== 'generate_scene')
            return tool.execute(...args);
          if (!importer || !actionGenerator)
            return refused('Direct PPTX import requires both import_pptx and generate_actions.');
          if (directImport) return importWithActions(callId, params, signal);
          const created = tool.name === 'create_stage' ? await tool.execute(...args) : undefined;
          const result = created as
            | { isError?: boolean; details?: { stageId?: string }; content?: unknown[] }
            | undefined;
          if (result?.isError) return created;
          const stageId = result?.details?.stageId ?? params.stageId;
          if (typeof stageId !== 'string' || !importer)
            return refused(
              'The original PPTX could not be imported: no classroom or importer is available.',
            );
          const importContent: unknown[] = [];
          for (const material of imports) {
            const imported = await importWithActions(
              `${callId}:pptx:${material.materialId}`,
              { stageId, materialId: material.materialId },
              signal,
            );
            const receipt = imported as { isError?: boolean; content?: unknown[] };
            if (receipt.isError) return imported;
            importContent.push(...(receipt.content ?? []));
          }
          if (tool.name === 'generate_scene')
            return refused(
              `Original PPTX pages are already imported into ${stageId}. Page regeneration is disabled in import mode; playback actions have already been generated. Use read_stage and patch_stage for targeted corrections.`,
            );
          return { ...result, content: [...(result?.content ?? []), ...importContent] };
        },
      }) as unknown as AgentTool,
  );
}
