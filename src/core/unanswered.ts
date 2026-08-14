/**
 * Deciding whether a question went unanswered.
 *
 * Two independent signals, both free:
 *
 *   retrieval — the vector search found nothing above the threshold, so the
 *               model had no source material to work from.
 *   deflection — the reply itself admits as much ("I don't have that
 *               information", "please contact us directly").
 *
 * Deflection needs care. Plenty of good answers end with a call to action, and
 * treating every "contact us" as a failure would fill the review list with
 * questions the bot answered perfectly well. So a CTA counts as a real
 * deflection only when it dominates a short reply, or when retrieval also came
 * up empty.
 *
 * Everything here is pure — no I/O, no API calls. Persistence lives in
 * `unanswered-store.ts`.
 */

/** Which signal (or signals) triggered the capture. */
export type CaptureReason = 'retrieval' | 'deflection' | 'retrieval+deflection';

export type DeflectionLevel = 'strong' | 'cta-only' | 'none';

/** Explicit admissions of missing information — proof on their own. */
const STRONG_DEFLECTION_PATTERNS = [
  /tidak memiliki informasi/i,
  /tidak ada informasi/i,
  /kami tidak memiliki/i,
  /informasi yang anda cari.{0,20}tidak tersedia/i,
  /i don'?t have (specific )?information/i,
  /no information (is )?available/i,
  /i'?m not able to find/i,
];

/** "Go ask someone else" — only a failure when it is the whole answer. */
const REDIRECT_PATTERNS = [
  /hubungi (rumah sakit|kami|kantor)/i,
  /menghubungi langsung/i,
  /konfirmasi langsung/i,
  /tanyakan langsung/i,
  /datang langsung/i,
  /informasi lebih lanjut.{0,20}hubungi/i,
  /contact (us|the .{0,20})? ?directly/i,
  /please contact/i,
  /reach out to/i,
  /please check directly/i,
];

/**
 * Below this word count, a reply containing only a redirect *is* the redirect —
 * the bot sent the visitor away instead of answering.
 */
const CTA_DOMINATES_BELOW_WORDS = 25;

/** Grade the deflection signal in a reply. */
export function classifyDeflection(reply: string): DeflectionLevel {
  if (STRONG_DEFLECTION_PATTERNS.some((pattern) => pattern.test(reply))) {
    return 'strong';
  }
  if (REDIRECT_PATTERNS.some((pattern) => pattern.test(reply))) {
    const words = reply.trim().split(/\s+/).filter(Boolean).length;
    return words <= CTA_DOMINATES_BELOW_WORDS ? 'strong' : 'cta-only';
  }
  return 'none';
}

/**
 * Combine both signals into a capture decision.
 *
 * @param matchCount entries retrieved above the similarity threshold.
 * @param reply what the bot actually said.
 */
export function assessAnswer(
  matchCount: number,
  reply: string
): { captured: boolean; reason: CaptureReason } {
  const retrievalFailed = matchCount === 0;
  const deflection = classifyDeflection(reply);
  // A trailing CTA only counts when retrieval also found nothing.
  const replyDeflected = deflection === 'strong' || (deflection === 'cta-only' && retrievalFailed);

  const reason: CaptureReason =
    retrievalFailed && replyDeflected
      ? 'retrieval+deflection'
      : retrievalFailed
        ? 'retrieval'
        : 'deflection';

  return { captured: retrievalFailed || replyDeflected, reason };
}

/**
 * Are two normalized questions close enough to be the same topic?
 *
 * Overlap is shared tokens over the smaller token set, so a short question
 * fully contained in a longer one still counts as related. Used by the
 * dashboard to close out sibling questions when one of them is answered.
 */
export function isRelated(a: string, b: string, threshold = 0.6): boolean {
  const tokensA = new Set(a.split(/\s+/).filter(Boolean));
  const tokensB = new Set(b.split(/\s+/).filter(Boolean));

  const smaller = Math.min(tokensA.size, tokensB.size);
  if (smaller === 0) return false;

  let shared = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) shared++;
  }

  return shared / smaller >= threshold;
}
