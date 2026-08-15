import { describe, expect, it } from 'vitest';
import { detectSmallTalk } from '@/core/smalltalk';
import { detectLanguage } from '@/core/language';

describe('assistant self-knowledge intents', () => {
  it.each([
    'What can you help with?',
    'How can you help?',
    'Kamu bisa apa?',
    'Apa yang bisa kamu bantu?',
  ])('recognizes a capabilities question: %s', (message) => {
    expect(detectSmallTalk(message)?.intent).toBe('capabilities');
  });

  it.each(['Who are you?', 'What are you?', 'Are you a chatbot?', 'Siapa kamu?', 'Apakah kamu chatbot?'])('recognizes an identity question: %s', (message) => {
    expect(detectSmallTalk(message)?.intent).toBe('identity');
  });
});

describe('short greeting language', () => {
  it.each(['Halo', 'Hai'])('recognizes Indonesian greeting: %s', (message) => {
    expect(detectLanguage(message)).toBe('id');
  });
});
