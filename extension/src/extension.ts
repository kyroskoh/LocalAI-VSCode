import * as vscode from 'vscode';
import { ChatViewProvider, describeEditorContext } from './chatView';
import { SECRET_KEY, cfg, chatModel, createClient, resolveBaseUrl } from './config';
import { BifrostInlineCompletionProvider } from './inlineCompletion';
import { Logger } from './logger';
import { pickModel } from './modelPicker';
import { ModelStatusBar } from './statusBar';

const SELECTION_PROMPTS: Record<string, string> = {
  explainSelection: 'Explain what this code does, step by step, and point out anything surprising.',
  fixSelection: 'Find bugs and improvements in this code. Reply with the corrected code in one code block, then a short list of the changes.',
  documentSelection: 'Add clear documentation comments to this code in the idiomatic style for its language. Reply with the full documented code in one code block.',
  testSelection: 'Write unit tests for this code using the most likely test framework for this language and project. Reply with the tests in one code block.',
};

export function activate(context: vscode.ExtensionContext): void {
  const log = new Logger();
  const statusBar = new ModelStatusBar();
  const secrets = context.secrets;
  const chat = new ChatViewProvider(context.extensionUri, secrets, log, (ok, detail) =>
    statusBar.setConnection(ok ? 'ok' : 'error', detail)
  );

  context.subscriptions.push(
    log,
    statusBar,
    chat,
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewId, chat, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.languages.registerInlineCompletionItemProvider({ pattern: '**' }, new BifrostInlineCompletionProvider(secrets, log)),

    vscode.commands.registerCommand('localai.selectModel', async () => {
      const model = await pickModel('chat', secrets, log);
      return model;
    }),
    vscode.commands.registerCommand('localai.selectCompletionModel', () => pickModel('completion', secrets, log)),

    vscode.commands.registerCommand('localai.setApiKey', async () => {
      const key = await vscode.window.showInputBox({
        title: 'Bifrost API key or virtual key',
        prompt: 'Stored in the OS keychain via VS Code SecretStorage. Leave empty to cancel.',
        password: true,
        ignoreFocusOut: true,
      });
      if (key) {
        await secrets.store(SECRET_KEY, key.trim());
        vscode.window.showInformationMessage('LocalAI: Bifrost key saved.');
      }
    }),
    vscode.commands.registerCommand('localai.clearApiKey', async () => {
      await secrets.delete(SECRET_KEY);
      vscode.window.showInformationMessage('LocalAI: Bifrost key removed.');
    }),
    vscode.commands.registerCommand('localai.setBaseUrl', async () => {
      const url = await vscode.window.showInputBox({
        title: 'Bifrost endpoint URL',
        prompt: 'e.g. http://bifrost.internal:8080 (/v1 is added automatically)',
        value: resolveBaseUrl(),
        ignoreFocusOut: true,
        validateInput: (v) => (/^https?:\/\/[^/\s]+/i.test(v.trim()) ? undefined : 'Must start with http:// or https://'),
      });
      if (url !== undefined) {
        await cfg().update('bifrost.baseUrl', url.trim(), vscode.ConfigurationTarget.Global);
        await vscode.commands.executeCommand('localai.testConnection');
      }
    }),
    vscode.commands.registerCommand('localai.testConnection', () => testConnection(secrets, log, statusBar)),

    vscode.commands.registerCommand('localai.openChat', () => vscode.commands.executeCommand(`${ChatViewProvider.viewId}.focus`)),
    vscode.commands.registerCommand('localai.newChat', () => chat.newChat()),
    vscode.commands.registerCommand('localai.showLogs', () => log.show()),
    vscode.commands.registerCommand('localai.toggleInlineCompletions', async () => {
      const next = !cfg().get<boolean>('inlineCompletions.enabled');
      await cfg().update('inlineCompletions.enabled', next, vscode.ConfigurationTarget.Global);
      vscode.window.setStatusBarMessage(`LocalAI inline completions ${next ? 'enabled' : 'disabled'}`, 2500);
    }),

    ...Object.entries(SELECTION_PROMPTS).map(([cmd, prompt]) =>
      vscode.commands.registerCommand(`localai.${cmd}`, async () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor || editor.selection.isEmpty) {
          vscode.window.showWarningMessage('Select some code first.');
          return;
        }
        const ctx = describeEditorContext(editor, cfg().get<number>('chat.maxContextChars') ?? 12000);
        await chat.ask(prompt, ctx);
      })
    ),

    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('localai')) {
        statusBar.refresh();
        if (e.affectsConfiguration('localai.model')) {
          chat.modelChanged();
        }
      }
    }),
    secrets.onDidChange((e) => {
      if (e.key === SECRET_KEY) {
        void testConnection(secrets, log, statusBar, true);
      }
    })
  );

  log.info(`Activated. Bifrost endpoint: ${resolveBaseUrl()}`);
  void testConnection(secrets, log, statusBar, true);
}

async function testConnection(secrets: vscode.SecretStorage, log: Logger, statusBar: ModelStatusBar, quiet = false): Promise<void> {
  const run = async () => {
    let baseUrl = resolveBaseUrl();
    try {
      const client = await createClient(secrets);
      baseUrl = client.baseUrl;
      const models = await client.listModels();
      statusBar.setConnection('ok');
      const current = chatModel();
      if (!current && models.length > 0 && !quiet) {
        const choice = await vscode.window.showInformationMessage(
          `Connected to Bifrost at ${baseUrl}: ${models.length} model(s) available. No model selected yet.`,
          'Select Model'
        );
        if (choice) {
          await vscode.commands.executeCommand('localai.selectModel');
        }
      } else if (!quiet) {
        const known = current && models.some((m) => m.id === current);
        vscode.window.showInformationMessage(
          `Connected to Bifrost at ${baseUrl}: ${models.length} model(s).` +
            (current ? ` Current model ${current}${known ? ' is available.' : ' was NOT reported by Bifrost.'}` : '')
        );
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      log.error(`Connection test failed: ${msg}`);
      // Some gateways do not expose /v1/models; a configured model list still makes the extension usable.
      const configured = (cfg().get<string[]>('bifrost.models') ?? []).length;
      statusBar.setConnection('error', msg);
      if (!quiet) {
        const choice = await vscode.window.showErrorMessage(
          `LocalAI: cannot list models from ${baseUrl}. ${msg}` +
            (configured ? ` (${configured} configured model(s) still available.)` : ''),
          'Set Endpoint',
          'Set API Key',
          'Show Logs'
        );
        if (choice === 'Set Endpoint') {
          await vscode.commands.executeCommand('localai.setBaseUrl');
        } else if (choice === 'Set API Key') {
          await vscode.commands.executeCommand('localai.setApiKey');
        } else if (choice === 'Show Logs') {
          log.show();
        }
      }
    }
  };
  if (quiet) {
    await run();
  } else {
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'LocalAI: testing Bifrost connection' }, run);
  }
}

export function deactivate(): void {
  // Disposables are released through context.subscriptions.
}
