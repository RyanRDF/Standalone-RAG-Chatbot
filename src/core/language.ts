/**
 * Which language did the visitor write in — Indonesian or English?
 *
 * Pure and deterministic: no API call, no I/O. It counts tokens that belong to
 * one language and are not ordinary words in the other, so words shared by both
 * ("data", "no", "film") are deliberately absent from the marker sets.
 *
 * The answer drives three things: the reply-language directive at the end of
 * the system prompt, the language check on the model's reply, and the language
 * prefix on cache keys (so an English question is never served an Indonesian
 * cached answer).
 *
 * Replacing this with a different language pair is a matter of swapping the two
 * marker sets below — nothing else in the codebase hardcodes a language.
 */

import type { Language } from '@/core/config';

/** Detected language, or `unknown` when the markers tie or none appear. */
export type DetectedLanguage = Language | 'unknown';

const INDONESIAN_MARKERS = new Set([
  // function words and pronouns
  'yang', 'dan', 'dengan', 'untuk', 'dari', 'pada', 'adalah', 'akan', 'atau',
  'juga', 'sudah', 'belum', 'tidak', 'bukan', 'saya', 'kami', 'kita', 'mereka',
  'kamu', 'anda', 'dia', 'ini', 'itu', 'tersebut', 'ada', 'oleh', 'tanpa',
  'karena', 'sebab', 'kalau', 'jika', 'tetapi', 'tapi', 'namun', 'lalu',
  'kemudian', 'setelah', 'sebelum', 'tentang', 'seperti', 'antara', 'secara',
  'sangat', 'lebih', 'paling', 'cukup', 'semua', 'setiap', 'banyak', 'sedikit',
  'hanya', 'masih', 'sedang', 'telah', 'pernah', 'selalu', 'sering', 'jarang',
  'bisa', 'boleh', 'harus', 'perlu', 'mau', 'ingin', 'tolong', 'mohon',
  // question words
  'apa', 'apakah', 'siapa', 'dimana', 'kapan', 'bagaimana', 'mengapa',
  'kenapa', 'berapa', 'mana', 'gimana',
  // everyday words
  'jam', 'hari', 'minggu', 'bulan', 'tahun', 'pagi', 'siang', 'sore', 'malam',
  'buka', 'tutup', 'biaya', 'harga', 'alamat', 'lokasi', 'nomor', 'telepon',
  'hubungi', 'daftar', 'pendaftaran', 'layanan', 'terima', 'kasih', 'selamat',
  'halo', 'hai',
]);

const ENGLISH_MARKERS = new Set([
  // function words and pronouns
  'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'and', 'or',
  'but', 'with', 'for', 'from', 'this', 'that', 'these', 'those', 'there',
  'here', 'you', 'your', 'yours', 'they', 'them', 'their', 'his', 'her',
  'its', 'our', 'we', 'he', 'she', 'it', 'him', 'because', 'about', 'after',
  'before', 'between', 'without', 'through', 'also', 'very', 'more', 'most',
  'only', 'still', 'always', 'often', 'never', 'should', 'would', 'could',
  'must', 'want', 'need', 'please',
  // question words
  'what', 'who', 'where', 'when', 'how', 'why', 'which', 'whose',
  // everyday words
  'time', 'today', 'tomorrow', 'yesterday', 'morning', 'afternoon', 'evening',
  'night', 'open', 'close', 'closed', 'hours', 'cost', 'price', 'fee',
  'address', 'location', 'phone', 'number', 'contact', 'register',
  'registration', 'service', 'services', 'thanks', 'thank', 'hello',
]);

/** Lowercase word tokens with punctuation stripped. */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** Detect the language of a message. Returns `unknown` on a tie or no signal. */
export function detectLanguage(message: string): DetectedLanguage {
  let indonesian = 0;
  let english = 0;

  for (const token of tokenize(message)) {
    if (INDONESIAN_MARKERS.has(token)) indonesian++;
    if (ENGLISH_MARKERS.has(token)) english++;
  }

  if (indonesian > english) return 'id';
  if (english > indonesian) return 'en';
  return 'unknown';
}

/** Pick one of two strings by language, falling back to the English text. */
export function byLanguage(
  language: DetectedLanguage,
  texts: { id: string; en: string }
): string {
  return language === 'id' ? texts.id : texts.en;
}
