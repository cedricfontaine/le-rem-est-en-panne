/**
 * Helper functions for parsing RSS feeds and converting HTML to plain text
 */

/**
 * Convert HTML content to plain text by stripping tags and decoding entities
 * Simple implementation - removes HTML tags and common entities
 */
export function htmlToPlainText(html: string): string {
  if (!html) return "";

  // Remove HTML tags
  let text = html.replace(/<[^>]*>/g, "");

  // Decode common HTML entities
  const entities: Record<string, string> = {
    "&nbsp;": " ",
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&#39;": "'",
    "&apos;": "'",
    "&hellip;": "...",
    "&mdash;": "—",
    "&ndash;": "–",
  };

  for (const [entity, replacement] of Object.entries(entities)) {
    text = text.replace(new RegExp(entity, "g"), replacement);
  }

  // Decode numeric entities (&#123; and &#x1F;)
  text = text.replace(/&#(\d+);/g, (_, num) => String.fromCharCode(parseInt(num, 10)));
  text = text.replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
    String.fromCharCode(parseInt(hex, 16))
  );

  // Normalize whitespace
  text = text.replace(/\s+/g, " ").trim();

  return text;
}

/**
 * Extract main text from RSS item (title + description)
 */
export function extractRssItemText(item: { title?: string; content?: string; contentSnippet?: string }): string {
  const parts: string[] = [];

  if (item.title) {
    parts.push(item.title.trim());
  }

  // Prefer contentSnippet (already plain text) over content (may be HTML)
  const description = item.contentSnippet || item.content || "";
  if (description) {
    const text = item.contentSnippet ? description : htmlToPlainText(description);
    if (text) {
      parts.push(text);
    }
  }

  return parts.join(" ").trim();
}

/**
 * Check if RSS item mentions REM (case-insensitive)
 */
export function mentionsREM(item: { title?: string; content?: string; contentSnippet?: string }): boolean {
  const text = extractRssItemText(item).toLowerCase();
  return text.includes("rem");
}
