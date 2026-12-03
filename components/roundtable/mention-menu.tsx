'use client';

import { useAgentRegistry } from '@/lib/orchestration/registry/store';
import { insertMention, openMentionQuery } from '@/lib/chat/addressed-agent';
import { useI18n } from '@/lib/hooks/use-i18n';
import { useSettingsStore } from '@/lib/store/settings';

function agentLabel(
  id: string,
  name: string,
  t: (key: string) => string,
): { name: string; role: string } | null {
  const agent = useAgentRegistry.getState().agents[id];
  if (!agent || (agent.role !== 'teacher' && agent.role !== 'assistant')) return null;
  const translated = t(`settings.agentNames.${id}`);
  const role = t(`settings.agentRoles.${agent.role}`);
  return {
    name: translated.startsWith('settings.') ? name || agent.name : translated,
    role: role.startsWith('settings.') ? agent.role : role,
  };
}

/** Shown while the draft ends with `@`, so the learner can address the teacher or assistant. */
export function MentionMenu({
  value,
  onChange,
  className,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly className?: string;
}) {
  const { t } = useI18n();
  const selectedAgentIds = useSettingsStore((state) => state.selectedAgentIds);
  const agents = useAgentRegistry((state) => state.agents);
  const query = openMentionQuery(value);
  if (query === null) return null;

  const needle = query.trim().toLowerCase();
  const options = selectedAgentIds.flatMap((id) => {
    const agent = agents[id];
    if (!agent) return [];
    const label = agentLabel(id, agent.name, t);
    if (!label) return [];
    const aliases = agent.role === 'teacher' ? ['老师', '教师', 'teacher'] : ['助教', 'assistant'];
    const haystack = [label.name, label.role, agent.name, ...aliases].join(' ').toLowerCase();
    if (needle && !haystack.includes(needle)) return [];
    return [{ id, ...label }];
  });
  if (options.length === 0) return null;

  return (
    <div
      className={
        className ??
        'mention-menu absolute bottom-full left-0 z-30 mb-2 flex min-w-40 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-lg dark:border-white/10 dark:bg-gray-900'
      }
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          className="flex items-center justify-between gap-3 px-3 py-2 text-left text-sm text-gray-800 hover:bg-gray-100 dark:text-gray-100 dark:hover:bg-white/10"
          onMouseDown={(event) => {
            event.preventDefault();
            onChange(insertMention(value, option.name));
          }}
        >
          <span>{option.name}</span>
          <span className="text-xs text-gray-400">{option.role}</span>
        </button>
      ))}
    </div>
  );
}
