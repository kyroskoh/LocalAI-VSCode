import * as vscode from 'vscode';
import { AbortError, ChatMessage } from './bifrostClient';
import { cfg, chatModel, createClient } from './config';
import { Logger } from './logger';

type FromWebview =
  | { type: 'ready' }
  | { type: 'send'; text: string; includeContext: boolean }
  | { type: 'stop' }
  | { type: 'clear' }
  | { type: 'pickModel' }
  | { type: 'insert'; code: string }
  | { type: 'copy'; code: string }
  | { type: 'newFile'; code: string; language?: string };

interface DisplayMessage {
  role: 'user' | 'assistant' | 'error';
  content: string;
  context?: string;
}

export class ChatViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewId = 'localai.chatView';

  private view?: vscode.WebviewView;
  private history: ChatMessage[] = [];
  private display: DisplayMessage[] = [];
  private inflight?: AbortController;
  private pending: { text: string; context?: string }[] = [];
  private lastEditor?: vscode.TextEditor;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly secrets: vscode.SecretStorage,
    private readonly log: Logger,
    private readonly onConnection: (ok: boolean, detail?: string) => void
  ) {
    // Remember the last real text editor: focusing the chat view clears activeTextEditor.
    this.lastEditor = vscode.window.activeTextEditor;
    this.disposables.push(
      vscode.window.onDidChangeActiveTextEditor((e) => {
        if (e) {
          this.lastEditor = e;
        }
      })
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')] };
    view.webview.html = this.html(view.webview);
    this.disposables.push(
      view.webview.onDidReceiveMessage((m: FromWebview) => this.onMessage(m)),
      view.onDidDispose(() => {
        this.view = undefined;
      })
    );
  }

  /** Called by editor commands: open the view and send a prompt with explicit context. */
  async ask(text: string, context?: string): Promise<void> {
    this.pending.push({ text, context });
    await vscode.commands.executeCommand(`${ChatViewProvider.viewId}.focus`);
    if (this.view) {
      this.flushPending();
    }
  }

  newChat(): void {
    this.inflight?.abort();
    this.history = [];
    this.display = [];
    this.postState();
  }

  modelChanged(): void {
    this.post({ type: 'model', model: chatModel() });
  }

  dispose(): void {
    this.inflight?.abort();
    this.disposables.forEach((d) => d.dispose());
  }

  private async onMessage(m: FromWebview): Promise<void> {
    switch (m.type) {
      case 'ready':
        this.postState();
        this.flushPending();
        break;
      case 'send': {
        const context = m.includeContext ? this.editorContext() : undefined;
        await this.send(m.text, context);
        break;
      }
      case 'stop':
        this.inflight?.abort();
        break;
      case 'clear':
        this.newChat();
        break;
      case 'pickModel':
        await vscode.commands.executeCommand('localai.selectModel');
        break;
      case 'copy':
        await vscode.env.clipboard.writeText(m.code);
        vscode.window.setStatusBarMessage('$(check) Copied', 1500);
        break;
      case 'insert': {
        const editor = this.lastEditor;
        if (!editor || editor.document.isClosed) {
          vscode.window.showWarningMessage('Open an editor to insert code into.');
          return;
        }
        await editor.edit((b) => b.replace(editor.selection, m.code));
        await vscode.window.showTextDocument(editor.document, editor.viewColumn);
        break;
      }
      case 'newFile': {
        const doc = await vscode.workspace.openTextDocument({ content: m.code, language: m.language || undefined });
        await vscode.window.showTextDocument(doc);
        break;
      }
    }
  }

  private flushPending(): void {
    const items = this.pending.splice(0);
    void (async () => {
      for (const p of items) {
        await this.send(p.text, p.context);
      }
    })();
  }

  /** Selection if there is one, otherwise the visible file, capped by localai.chat.maxContextChars. */
  private editorContext(): string | undefined {
    const editor = this.lastEditor;
    if (!editor || editor.document.isClosed) {
      return undefined;
    }
    return describeEditorContext(editor, cfg().get<number>('chat.maxContextChars') ?? 12000);
  }

  private async send(text: string, context?: string): Promise<void> {
    text = text.trim();
    if (!text) {
      return;
    }
    if (this.inflight) {
      vscode.window.showInformationMessage('LocalAI is still answering. Stop it first or wait.');
      return;
    }
    const model = chatModel();
    if (!model) {
      const picked = await vscode.commands.executeCommand<string | undefined>('localai.selectModel');
      if (!picked) {
        this.post({ type: 'error', message: 'Select a model first (LocalAI: Select Chat Model).' });
        return;
      }
    }
    const c = cfg();
    const userContent = context ? `${context}\n\n${text}` : text;
    this.history.push({ role: 'user', content: userContent });
    this.display.push({ role: 'user', content: text, context: context ? context.split('\n')[0] : undefined });
    this.post({ type: 'user', content: text, context: context ? context.split('\n')[0] : undefined });

    const systemPrompt = c.get<string>('chat.systemPrompt') ?? '';
    const messages: ChatMessage[] = systemPrompt ? [{ role: 'system', content: systemPrompt }, ...this.history] : [...this.history];

    const ac = new AbortController();
    this.inflight = ac;
    this.post({ type: 'start', model: chatModel() });
    let answer = '';
    try {
      const client = await createClient(this.secrets);
      for await (const delta of client.streamChat(
        { model: chatModel(), messages, temperature: c.get<number>('chat.temperature'), maxTokens: c.get<number>('chat.maxTokens') },
        ac.signal
      )) {
        answer += delta;
        this.post({ type: 'delta', text: delta });
      }
      this.onConnection(true);
      this.post({ type: 'end' });
    } catch (e) {
      if (e instanceof AbortError) {
        this.post({ type: 'end', stopped: true });
      } else {
        const msg = e instanceof Error ? e.message : String(e);
        this.log.error(`Chat failed: ${msg}`);
        this.onConnection(false, msg);
        this.post({ type: 'error', message: msg });
        this.display.push({ role: 'error', content: msg });
      }
    } finally {
      this.inflight = undefined;
      if (answer) {
        this.history.push({ role: 'assistant', content: answer });
        this.display.push({ role: 'assistant', content: answer });
      } else {
        // Keep the conversation well-formed: drop the unanswered user turn from the model history.
        this.history.pop();
      }
    }
  }

  private postState(): void {
    this.post({ type: 'state', model: chatModel(), messages: this.display, busy: !!this.inflight });
  }

  private post(msg: unknown): void {
    void this.view?.webview.postMessage(msg);
  }

  private html(webview: vscode.Webview): string {
    const nonce = [...Array(32)].map(() => Math.floor(Math.random() * 36).toString(36)).join('');
    const script = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'chat.js'));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'chat.css'));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link href="${style}" rel="stylesheet">
<title>LocalAI Chat</title>
</head>
<body>
<header>
  <button id="model" class="model" title="Change model"></button>
  <button id="clear" class="icon" title="New chat">New</button>
</header>
<main id="log" aria-live="polite"></main>
<footer>
  <textarea id="input" rows="3" placeholder="Ask your local model… (Enter to send, Shift+Enter for a new line)"></textarea>
  <div class="row">
    <label><input type="checkbox" id="ctx" checked> Include selection / current file</label>
    <button id="send">Send</button>
    <button id="stop" hidden>Stop</button>
  </div>
</footer>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }
}

export function describeEditorContext(editor: vscode.TextEditor, maxChars: number): string | undefined {
  if (maxChars <= 0) {
    return undefined;
  }
  const doc = editor.document;
  const sel = editor.selection;
  const rel = vscode.workspace.asRelativePath(doc.uri);
  let range: vscode.Range;
  let label: string;
  if (!sel.isEmpty) {
    range = sel;
    label = `selection from ${rel} (lines ${sel.start.line + 1}-${sel.end.line + 1})`;
  } else {
    range = new vscode.Range(0, 0, doc.lineCount, 0);
    label = `file ${rel}`;
  }
  let text = doc.getText(range);
  let truncated = false;
  if (text.length > maxChars) {
    text = text.slice(0, maxChars);
    truncated = true;
  }
  const fence = text.includes('```') ? '~~~~' : '```';
  return `Context: ${label}${truncated ? ' (truncated)' : ''}\n${fence}${doc.languageId}\n${text}\n${fence}`;
}
