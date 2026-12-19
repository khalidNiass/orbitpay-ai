export const AI_CONVERSATION_TITLE_MAX_LENGTH = 80;

function normalizeTitleText(text: string): string {
  let output = '';
  let pendingSpace = false;
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    if (codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f) || /\s/u.test(character)) {
      pendingSpace = output.length > 0;
      continue;
    }
    if (pendingSpace) {
      output += ' ';
      pendingSpace = false;
    }
    output += character;
  }
  return output;
}

/**
 * Builds the conversation title from the first screened, non-secret user
 * message. Runs of whitespace and control characters become one space, the
 * text is trimmed, and the result is limited to 80 characters.
 */
export function buildConversationTitle(firstMessage: string): string {
  const normalized = normalizeTitleText(firstMessage);
  if (normalized.length === 0) return 'New conversation';
  return Array.from(normalized).slice(0, AI_CONVERSATION_TITLE_MAX_LENGTH).join('');
}
