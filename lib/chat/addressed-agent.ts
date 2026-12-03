/**
 * Who a learner addressed with `@` in a classroom message.
 * The first matching mention wins. A partial prefix does not match, so
 * `@教` does not pick both 教师 and 助教.
 */
export interface AddressableAgent {
  id: string;
  role: string;
  /** Names and aliases the learner may type after `@`, compared case-insensitively. */
  names: readonly string[];
}

const MENTION = /(?:^|[\s\n])@([^\s@]{1,40})/g;

export function resolveAddressedAgent(
  text: string,
  agents: readonly AddressableAgent[],
): AddressableAgent | null {
  const mentions = [...text.matchAll(MENTION)].map((match) => match[1].trim().toLowerCase());
  for (const mention of mentions) {
    if (!mention) continue;
    const hit = agents.find((agent) =>
      agent.names.some((name) => name.trim().toLowerCase() === mention),
    );
    if (hit) return hit;
  }
  return null;
}

/** The `@` fragment still being typed, or null when the caret is not in a mention. */
export function openMentionQuery(text: string): string | null {
  const match = text.match(/(?:^|[\s\n])@([^\s@]*)$/);
  return match ? match[1] : null;
}

export function insertMention(text: string, name: string): string {
  const next = text.replace(/(?:^|[\s\n])@([^\s@]*)$/, (full) => {
    const lead = full.startsWith('@') ? '' : full[0];
    return `${lead}@${name} `;
  });
  return next === text ? `${text}@${name} ` : next;
}
