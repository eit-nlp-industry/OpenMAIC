import { describe, expect, it } from 'vitest';

import {
  insertMention,
  openMentionQuery,
  resolveAddressedAgent,
  type AddressableAgent,
} from '@/lib/chat/addressed-agent';

const agents: AddressableAgent[] = [
  { id: 'default-1', role: 'teacher', names: ['AI教师', '老师', '教师'] },
  { id: 'default-2', role: 'assistant', names: ['AI助教', '助教'] },
];

describe('resolveAddressedAgent', () => {
  it('picks the assistant and not the teacher', () => {
    expect(resolveAddressedAgent('@助教 这页公式什么意思', agents)?.id).toBe('default-2');
  });

  it('picks the teacher', () => {
    expect(resolveAddressedAgent('我想问一下 @老师', agents)?.role).toBe('teacher');
  });

  it('does not treat a shared prefix as a mention', () => {
    expect(resolveAddressedAgent('@教', agents)).toBeNull();
  });

  it('returns null when nobody was addressed', () => {
    expect(resolveAddressedAgent('这是什么意思', agents)).toBeNull();
  });
});

describe('mention editing', () => {
  it('reads the mention still being typed', () => {
    expect(openMentionQuery('请问 @助')).toBe('助');
    expect(openMentionQuery('@助教 你好')).toBeNull();
  });

  it('replaces the open mention with the chosen name', () => {
    expect(insertMention('请问 @助', 'AI助教')).toBe('请问 @AI助教 ');
  });
});
