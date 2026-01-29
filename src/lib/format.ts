/**
 * Remove "ARRET pour vous desabonner." and similar from end of message.
 */
export function stripUnsubscribeSuffix(text: string): string {
  if (!text || typeof text !== "string") return text;
  return text
    .replace(/\s*arr[eêè]t\s+pour\s+vous\s+d[eé]sabonner\.?\s*/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normalize message for duplicate detection (remove accents, lowercase, strip unsubscribe)
 */
export function normalizeMessageForDedup(text: string): string {
  if (!text || typeof text !== "string") return text;
  return stripUnsubscribeSuffix(text)
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}
