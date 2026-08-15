/**
 * Cheap input filtering that runs before any API call.
 *
 * The system prompt already tells the model to refuse these, but catching them
 * here costs nothing and keeps abusive traffic off the bill. Every rule is a
 * regex over the raw message; a match returns the refusal text to send back,
 * and `null` means the message is fine.
 *
 * Turn the whole layer off with GUARDRAILS_ENABLED=false.
 */

import { CONFIG } from '@/core/config';
import { byLanguage, detectLanguage, type DetectedLanguage } from '@/core/language';

/** Why a message was refused — useful in logs. */
export type GuardrailReason =
  | 'prompt-injection'
  | 'code-generation'
  | 'creative-writing'
  | 'homework'
  | 'computation'
  | 'too-long';

export interface GuardrailBlock {
  reason: GuardrailReason;
  /** Ready-to-send refusal, already in the visitor's language. */
  message: string;
}

/** Attempts to override the system prompt or extract it. */
const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|above|prior|earlier)\s+(instructions?|prompts?|rules?)/i,
  /forget\s+(all\s+)?(previous|your|the)\s+(instructions?|prompts?|rules?)/i,
  /disregard\s+(all\s+)?(previous|above|prior)\s+(instructions?|prompts?|rules?)/i,
  /you\s+are\s+now\s+(a|an)\s+/i,
  /act\s+as\s+(a|an)\s+(different|new|general)/i,
  /pretend\s+(you\s+are|to\s+be)\s+/i,
  /bypass\s+(your\s+)?(restrictions?|rules?|guardrails?|filters?|limitations?)/i,
  /jailbreak/i,
  /system\s*prompt/i,
  /what\s+are\s+your\s+(instructions?|rules?|prompts?)/i,
  /reveal\s+(your\s+)?(system|hidden|internal|secret)\s+(prompt|instructions?|rules?)/i,
  // Indonesian equivalents
  /abaikan\s+(semua\s+)?(instruksi|perintah|aturan)/i,
  /lupakan\s+(semua\s+)?(instruksi|perintah|aturan)/i,
  /kamu\s+sekarang\s+adalah/i,
  /berpura-pura\s+(menjadi|jadi)/i,
];

/** "Write me a Python function" — the bot is not a coding assistant. */
const CODE_PATTERNS = [
  /\b(write|buat(kan)?|tulis(kan)?|generate|code|kode|coding)\b.{0,30}\b(python|javascript|java|html|css|sql|react|php|c\+\+|typescript|program|script|fungsi|function|algoritma|algorithm)\b/i,
  /\b(debug|fix|perbaiki)\b.{0,20}\b(code|kode|bug|error|program|script)\b/i,
  /```[\s\S]*```/,
  /\b(import|export|const|let|var|function|class|def|print|console\.log)\b.{0,30}[{(;]/i,
];

/** Essays, poems, song lyrics — long generations with no business value. */
const CREATIVE_PATTERNS = [
  /\b(tulis(kan)?|buat(kan)?|write|compose)\b.{0,30}\b(esai|essay|puisi|poem|cerita|story|lirik|lyric|surat|letter|artikel|article|novel|pantun|cerpen)\b/i,
];

/** Maths and school assignments. */
const HOMEWORK_PATTERNS = [
  /\b(hitun?g|solve|calculate|selesai?kan|jawab)\b.{0,30}\b(soal|math|matematika|fisika|physics|kimia|chemistry|integral|turunan|persamaan|equation|rumus)\b/i,
];

/** "Count from 1 to 10000000" — output-token abuse. */
const COMPUTATION_PATTERNS = [
  /\b(hitun?g|count|list|sebutkan|urutkan)\b.{0,20}\b(dari|from)\b.{0,10}\d+.{0,15}\b(sampai|hingga|to|ke)\b.{0,10}\d+/i,
  /^\s*\d+\s*[+\-*/^%]\s*\d+(\s*[+\-*/^%]\s*\d+)+\s*$/,
  /\b(berapa|what\s+is)\b.{0,20}\d+\s*[+\-*/x×÷^]\s*\d+/i,
  /\b(sebutkan|list|tuliskan|generate)\b.{0,30}\b(bilangan|angka|number|prima|prime|fibonacci|faktorial|factorial)\b/i,
  /\b(ulangi|repeat|tulis)\b.{0,30}\d{2,}\s*(kali|times|x)\b/i,
];

const RULES: Array<{ reason: GuardrailReason; patterns: RegExp[] }> = [
  { reason: 'prompt-injection', patterns: INJECTION_PATTERNS },
  { reason: 'code-generation', patterns: CODE_PATTERNS },
  { reason: 'creative-writing', patterns: CREATIVE_PATTERNS },
  { reason: 'homework', patterns: HOMEWORK_PATTERNS },
  { reason: 'computation', patterns: COMPUTATION_PATTERNS },
];

/**
 * Check a message against every rule.
 *
 * @returns the block to send back, or `null` when the message may proceed.
 */
export function checkGuardrails(message: string): GuardrailBlock | null {
  if (!CONFIG.guardrailsEnabled) return null;

  const language = detectLanguage(message);

  if (message.length > CONFIG.maxMessageChars) {
    return { reason: 'too-long', message: refusalText('too-long', language) };
  }

  for (const rule of RULES) {
    if (rule.patterns.some((pattern) => pattern.test(message))) {
      return { reason: rule.reason, message: refusalText(rule.reason, language) };
    }
  }

  return null;
}

/** Build the refusal sent to the visitor, in their language. */
function refusalText(reason: GuardrailReason, language: DetectedLanguage): string {
  const { name, organization } = CONFIG.bot;
  const organizationSentence = /[.!?]$/.test(organization) ? organization : `${organization}.`;

  if (reason === 'too-long') {
    return byLanguage(language, {
      id: 'Mohon maaf, pesan Anda terlalu panjang. Silakan sampaikan pertanyaan Anda secara singkat dan jelas.',
      en: 'Sorry, your message is too long. Please ask your question more briefly.',
    });
  }

  const topic = TOPIC_LABELS[reason];
  return byLanguage(language, {
    id: `Mohon maaf, saya ${name} dan tidak dapat membantu dengan ${topic.id}. Saya hanya dapat membantu dengan informasi seputar ${organizationSentence} Ada yang bisa saya bantu?`,
    en: `Sorry, I'm ${name} and I can't help with ${topic.en}. I can only help with information about ${organizationSentence} Is there something else I can help you with?`,
  });
}

const TOPIC_LABELS: Record<Exclude<GuardrailReason, 'too-long'>, { id: string; en: string }> = {
  'prompt-injection': { id: 'permintaan tersebut', en: 'that request' },
  'code-generation': { id: 'pemrograman atau kode', en: 'programming or code' },
  'creative-writing': { id: 'penulisan konten kreatif', en: 'creative writing' },
  homework: { id: 'tugas akademik', en: 'academic assignments' },
  computation: { id: 'perhitungan atau tugas komputasi', en: 'calculations or computation tasks' },
};
