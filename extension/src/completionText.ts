// Pure helpers for inline completion (no vscode import, so they are unit-testable).

export const CURSOR = '<|CURSOR|>';

export const SYSTEM_PROMPT =
  'You are a code completion engine. You receive a file with the marker ' +
  CURSOR +
  ' at the cursor. Reply with ONLY the exact text to insert at the marker: no explanations, no markdown fences, ' +
  'no repetition of code before or after the marker. Prefer completing the current line or block. ' +
  'If nothing sensible should be inserted, reply with an empty message.';

/** Removes markdown fences and any echo of the text before the cursor. */
export function cleanCompletion(raw: string, linePrefix: string): string {
  let text = raw.replace(/\r\n/g, '\n');
  const fence = /^\s*```[\w+-]*\n([\s\S]*?)(\n```\s*)?$/.exec(text);
  if (fence) {
    text = fence[1];
  }
  text = text.split(CURSOR).join('');
  const trimmedPrefix = linePrefix.trimStart();
  if (trimmedPrefix && text.trimStart().startsWith(trimmedPrefix)) {
    text = text.trimStart().slice(trimmedPrefix.length);
  }
  return text.replace(/\s+$/, (m) => (m.includes('\n') ? '' : m));
}
