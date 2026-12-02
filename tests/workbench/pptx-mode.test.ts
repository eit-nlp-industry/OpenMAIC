import { describe, expect, it } from 'vitest';
import { isPptxMode, tagPptxMode, pptxModeForMaterials } from '@/lib/workbench/pptx-mode';
describe('PPTX mode metadata', () => {
  it('accepts only the two explicit modes', () => {
    expect(isPptxMode('reference')).toBe(true);
    expect(isPptxMode('import')).toBe(true);
    expect(isPptxMode('other')).toBe(false);
  });
  it('marks browser PPTX uploads without changing other attachments', () => {
    const pdf = { name: 'notes.pdf' };
    const tagged = tagPptxMode([{ name: 'lesson.PPTX' }, pdf], 'import');
    expect(tagged[0]).toMatchObject({ pptxMode: 'import' });
    expect(tagged[1]).toBe(pdf);
    expect(pptxModeForMaterials(tagged)).toBe('import');
  });
  it('marks server-resolved PPTX materials by MIME as well as filename', () => {
    expect(
      tagPptxMode(
        [
          {
            originalName: 'deck',
            mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          },
        ],
        'reference',
      )[0],
    ).toMatchObject({ pptxMode: 'reference' });
  });
  it('leaves existing callers without a mode unchanged', () => {
    const material = { name: 'deck.pptx' };
    expect(tagPptxMode([material])[0]).toBe(material);
    expect(pptxModeForMaterials([material])).toBeUndefined();
  });
});
