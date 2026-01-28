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
