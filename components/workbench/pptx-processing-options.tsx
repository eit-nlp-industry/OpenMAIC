'use client';

import { useI18n } from '@/lib/hooks/use-i18n';
import { useSettingsStore } from '@/lib/store/settings';
import type { PptxMode } from '@/lib/workbench/pptx-mode';

/** The same upload choice and live playback preference in both composers. */
export function PptxProcessingOptions({
  mode,
  onModeChange,
  disabled = false,
  testId,
}: {
  mode: PptxMode;
  onModeChange: (mode: PptxMode) => void;
  disabled?: boolean;
  testId: string;
}) {
  const { t } = useI18n();
  const autoPlay = useSettingsStore((state) => state.autoPlayLecture);
  const setAutoPlay = useSettingsStore((state) => state.setAutoPlayLecture);
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-1 py-2 text-sm text-muted-foreground">
      <label className="flex items-center gap-2">
        {t('workbench.launch.pptxMode')}
        <select
          data-testid={`${testId}-pptx-mode`}
          className="min-w-0 rounded-md border bg-background px-2 py-1 text-foreground"
          value={mode}
          disabled={disabled}
          onChange={(event) => onModeChange(event.target.value as PptxMode)}
        >
          <option value="reference">{t('workbench.launch.pptxReference')}</option>
          <option value="import">{t('workbench.launch.pptxImport')}</option>
        </select>
      </label>
      <label className="flex cursor-pointer items-center gap-2">
        <input
          type="checkbox"
          data-testid={`${testId}-continuous-playback`}
          checked={autoPlay}
          onChange={(event) => setAutoPlay(event.target.checked)}
        />
        {t('workbench.launch.continuousPlayback')}
      </label>
    </div>
  );
}
