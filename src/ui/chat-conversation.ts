export interface ChatConversation {
  id: string;
  token?: string;
  expiresAt: string;
}

/** Keep the opaque token when later API responses intentionally omit it. */
export function mergeChatConversation(
  current: ChatConversation | undefined,
  next: ChatConversation | undefined
): ChatConversation | undefined {
  if (!next) return current;
  return {
    ...next,
    token: next.token ?? current?.token,
  };
}
