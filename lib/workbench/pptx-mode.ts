export type PptxMode = 'reference' | 'import';
type PptxAttachment = {
  name?: string;
  originalName?: string;
  mimeType?: string;
  mime?: string;
  pptxMode?: PptxMode;
};
export function isPptxMode(value: unknown): value is PptxMode {
  return value === 'reference' || value === 'import';
}
export function tagPptxMode<T extends PptxAttachment>(
  materials: readonly T[],
  mode?: PptxMode,
): T[] {
  return materials.map((material) => {
    const isPptx =
      /\.pptx$/i.test(material.originalName ?? material.name ?? '') ||
      (material.mime ?? material.mimeType) ===
        'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    return mode && isPptx ? { ...material, pptxMode: mode } : material;
  });
}
export function pptxModeForMaterials(materials: readonly PptxAttachment[]): PptxMode | undefined {
  return materials.find((material) => isPptxMode(material.pptxMode))?.pptxMode;
}
