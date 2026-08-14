import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Standalone RAG Chatbot',
  description: 'Self-hosted configurable multimodal knowledge chatbot with hybrid retrieval.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
