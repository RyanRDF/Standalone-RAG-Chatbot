import { describe, expect, it } from 'vitest';
import { mergeChatConversation } from '@/ui/chat-conversation';

describe('widget conversation state', () => {
  it('preserves the original token when a later response omits it', () => {
    const first = { id: 'conversation-id', token: 'opaque-secret-token', expiresAt: '2026-08-16T00:00:00.000Z' };
    const later = { id: 'conversation-id', expiresAt: '2026-08-16T00:00:00.000Z' };

    expect(mergeChatConversation(first, later)).toEqual(first);
  });

  it('accepts a replacement token when the API provides one', () => {
    const current = { id: 'old-id', token: 'old-token', expiresAt: '2026-08-16T00:00:00.000Z' };
    const next = { id: 'new-id', token: 'new-token', expiresAt: '2026-08-17T00:00:00.000Z' };

    expect(mergeChatConversation(current, next)).toEqual(next);
  });
});
