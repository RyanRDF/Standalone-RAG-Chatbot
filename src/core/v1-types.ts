export interface CitationV1 {
  id: string;
  title: string;
  page?: number;
  previewUrl?: string;
}

export interface MediaV1 {
  id: string;
  type: 'image' | 'document' | 'link';
  url: string;
  title: string;
  alt?: string;
  sourceId: string;
  page?: number;
  downloadable: boolean;
}

export interface ChatResponseV1 {
  version: '1';
  messageId: string;
  conversation?: {
    id: string;
    token?: string;
    expiresAt: string;
  };
  answer: { markdown: string };
  citations: CitationV1[];
  media: MediaV1[];
  finishReason: 'stop' | 'no_evidence' | 'blocked' | 'error' | 'cache';
}
