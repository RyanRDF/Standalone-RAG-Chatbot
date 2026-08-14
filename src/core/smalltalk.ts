/**
 * Greetings, thanks, goodbyes — messages that are conversation rather than
 * questions.
 *
 * They matter for two reasons. A bare "hi" trips no guardrail but also matches
 * nothing in the knowledge base, so without this check it would be filed as an
 * unanswered question and pollute the admin review list. And a high-confidence
 * greeting can skip the guardrails entirely, since an anchored `^...$` pattern
 * leaves no room for an injection payload.
 *
 * Pure: patterns only, no I/O.
 */

export type SmallTalkIntent =
  | 'greeting'
  | 'gratitude'
  | 'farewell'
  | 'identity'
  | 'affirmation'
  | 'chitchat';

export interface SmallTalkResult {
  intent: SmallTalkIntent;
  /**
   * `high` for anchored patterns that match the entire message — safe to skip
   * guardrails. `medium` for substring matches, which still run the guardrails
   * but stay exempt from unanswered capture.
   */
  confidence: 'high' | 'medium';
}

/** Checked in order; the first match wins. */
const PATTERNS: Array<{
  intent: SmallTalkIntent;
  confidence: 'high' | 'medium';
  patterns: RegExp[];
}> = [
  {
    intent: 'greeting',
    confidence: 'high',
    patterns: [
      /^(halo|hai|hi|hey|hello|selamat\s+(pagi|siang|sore|malam)|assalamualaikum|good\s+(morning|afternoon|evening))[\s!.,?]*$/i,
      /^(apa\s+kabar|how\s+are\s+you|gimana\s+kabarnya)[\s!?,]*$/i,
    ],
  },
  {
    intent: 'gratitude',
    confidence: 'high',
    patterns: [/^(terima\s*kasih|makasih|thanks?|thank\s+you|thx|trims)[\s!.,]*$/i],
  },
  {
    intent: 'farewell',
    confidence: 'high',
    patterns: [/^(bye|goodbye|selamat\s+tinggal|dadah?|sampai\s+jumpa|see\s+you)[\s!.,]*$/i],
  },
  {
    intent: 'affirmation',
    confidence: 'high',
    patterns: [/^(iya|ya|ok|oke|okey|baik|sip|yes|yep|sure|alright)[\s!.,]*$/i],
  },
  {
    intent: 'identity',
    confidence: 'medium',
    patterns: [
      /\b(siapa\s+(kamu|nama\s*mu)|kamu\s+siapa|nama\s+kamu|who\s+are\s+you|what('s|\s+is)\s+your\s+name)\b/i,
    ],
  },
  {
    intent: 'chitchat',
    confidence: 'medium',
    patterns: [
      /^(apa\s+kabar|gimana|how\s+are|cuaca|weather)[\s!?,]*$/i,
      /\b(lagi\s+(ngapain|apa)|what('re|\s+are)\s+you\s+doing)\b/i,
    ],
  },
];

/** Classify a message as small talk, or `null` if it is a real question. */
export function detectSmallTalk(message: string): SmallTalkResult | null {
  const trimmed = message.trim();
  if (trimmed.length === 0) return null;

  for (const group of PATTERNS) {
    if (group.patterns.some((pattern) => pattern.test(trimmed))) {
      return { intent: group.intent, confidence: group.confidence };
    }
  }

  return null;
}
