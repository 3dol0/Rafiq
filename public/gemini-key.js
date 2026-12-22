export function normalizeGeminiKey(value) {
  if (typeof value !== 'string' || value.length > 8192) return '';
  const paste = value
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
    .trim()
    .replace(/^(?:(?:export\s+)?(?:GEMINI_API_KEY|GOOGLE_API_KEY)\s*=|x-goog-api-key\s*:)\s*/i, '')
    .trim()
    .replace(/^“([\s\S]*)”$/, '"$1"')
    .replace(/^‘([\s\S]*)’$/, "'$1'");
  const wrapped = paste.match(/^(?:"([\s\S]*)"|'([\s\S]*)'|\x60([\s\S]*)\x60)$/);
  const key = (wrapped ? (wrapped[1] ?? wrapped[2] ?? wrapped[3]) : paste).replace(/\s+/g, '');
  // Keep clipboard cleanup separate from authentication. Google validates the key.
  return /^[!-~]{1,4096}$/.test(key) && !/^https?:\/\//i.test(key) ? key : '';
}
