/**
 * "What time is it?" answered from the server clock instead of the model.
 *
 * A language model has no clock. Asked for today's date it will invent one, and
 * if that answer reaches the cache it stays wrong for the whole TTL. Answering
 * these directly is accurate, instant, and free.
 *
 * The zone comes from BOT_TIMEZONE; formatting is `Intl`, so any IANA zone and
 * either language works without a lookup table.
 */

import { CONFIG } from '@/core/config';
import { detectLanguage } from '@/core/language';

/** Questions that are *primarily* about the current date or time. */
const DATETIME_PATTERNS = [
  // Indonesian
  /\b(hari\s+ini|sekarang|saat\s+ini)\b.{0,15}\b(hari|tanggal|jam|waktu)\s*(apa|berapa)/i,
  /\b(tanggal|hari|jam|waktu)\s*(berapa|apa)\b.{0,15}\b(hari\s+ini|sekarang|saat\s+ini)/i,
  /\b(sekarang|saat\s+ini)\s+(tanggal|hari|jam|waktu)\s+(berapa|apa)/i,
  /\bini\s+hari\s+apa\b/i,
  /\btanggal\s+hari\s+ini\b/i,
  /\bjam\s+berapa\s+(sekarang|saat\s+ini|skrg)\b/i,
  /\b(besok|lusa|kemarin|kemaren)\s+(hari|tanggal)\s*(apa|berapa)/i,
  // English
  /\b(what|what's)\s+(day|date|time)\s+(is\s+)?(it|today|now)/i,
  /\bwhat\s+is\s+today('s)?\s+(date|day)/i,
  /\b(today('s)?|current)\s+(date|time|day)\b/i,
  /\b(tomorrow|yesterday)('s)?\b.{0,20}\b(date|day)\b/i,
];

/**
 * Answer a date/time question from the server clock.
 *
 * @returns the answer, or `null` when the message is not a date/time question
 *   and should continue through the normal pipeline.
 */
export function answerDateTimeQuestion(message: string): string | null {
  if (!DATETIME_PATTERNS.some((pattern) => pattern.test(message))) {
    return null;
  }

  const { timezone } = CONFIG.bot;
  const language = detectLanguage(message) === 'id' ? 'id' : 'en';
  const locale = language === 'id' ? 'id-ID' : 'en-US';
  const now = new Date();

  const date = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: timezone,
  }).format(now);

  const time = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: language === 'en',
    timeZone: timezone,
  }).format(now);

  return language === 'id'
    ? `Sekarang ${date}, pukul ${time} (${timezone}).`
    : `It is currently ${date}, ${time} (${timezone}).`;
}
