import * as vscode from 'vscode';
import { AbortError } from './bifrostClient';
import { cfg, completionModel, createClient, toAbortSignal } from './config';
import { Logger } from './logger';
import { CURSOR, SYSTEM_PROMPT, cleanCompletion } from './completionText';


export class BifrostInlineCompletionProvider implements vscode.InlineCompletionItemProvider {
  constructor(
    private readonly secrets: vscode.SecretStorage,
    private readonly log: Logger
  ) {}

  async provideInlineCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken
  ): Promise<vscode.InlineCompletionItem[] | undefined> {
    const c = cfg();
    if (!c.get<boolean>('inlineCompletions.enabled')) {
      return undefined;
    }
    const model = completionModel();
    if (!model) {
      return undefined;
    }
    // Debounce: wait, then bail out if the user kept typing.
    const debounce = c.get<number>('inlineCompletions.debounceMs') ?? 350;
    if (context.triggerKind === vscode.InlineCompletionTriggerKind.Automatic && debounce > 0) {
      await new Promise((r) => setTimeout(r, debounce));
      if (token.isCancellationRequested) {
        return undefined;
      }
    }

    const budget = c.get<number>('inlineCompletions.contextChars') ?? 4000;
    const offset = document.offsetAt(position);
    const full = document.getText();
    const prefix = full.slice(Math.max(0, offset - budget), offset);
    const suffix = full.slice(offset, offset + Math.floor(budget / 2));
    const linePrefix = document.lineAt(position.line).text.slice(0, position.character);

    const abort = toAbortSignal(token);
    try {
      const client = await createClient(this.secrets);
      const raw = await client.chat(
        {
          model,
          temperature: 0.1,
          maxTokens: c.get<number>('inlineCompletions.maxTokens') ?? 128,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            {
              role: 'user',
              content: `File: ${vscode.workspace.asRelativePath(document.uri)} (${document.languageId})\n\n${prefix}${CURSOR}${suffix}`,
            },
          ],
        },
        abort.signal
      );
      if (token.isCancellationRequested) {
        return undefined;
      }
      const text = cleanCompletion(raw, linePrefix);
      if (!text.trim()) {
        return undefined;
      }
      return [new vscode.InlineCompletionItem(text, new vscode.Range(position, position))];
    } catch (e) {
      if (!(e instanceof AbortError)) {
        this.log.error(`Inline completion failed: ${e instanceof Error ? e.message : String(e)}`);
      }
      return undefined;
    } finally {
      abort.dispose();
    }
  }
}
