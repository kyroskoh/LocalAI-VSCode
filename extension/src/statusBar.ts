import * as vscode from 'vscode';
import { chatModel, cfg, resolveBaseUrl } from './config';

export class ModelStatusBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem('localai.model', vscode.StatusBarAlignment.Right, 100);
  private state: 'unknown' | 'ok' | 'error' = 'unknown';
  private detail = '';

  constructor() {
    this.item.name = 'LocalAI Model';
    this.item.command = 'localai.selectModel';
    this.refresh();
    this.item.show();
  }

  setConnection(state: 'ok' | 'error', detail = ''): void {
    this.state = state;
    this.detail = detail;
    this.refresh();
  }

  refresh(): void {
    const model = chatModel();
    const icon = this.state === 'error' ? '$(debug-disconnect)' : '$(hubot)';
    this.item.text = `${icon} ${model ? shortName(model) : 'Select model'}`;
    this.item.backgroundColor = this.state === 'error' ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    const md = new vscode.MarkdownString(undefined, true);
    md.appendMarkdown(`**LocalAI via Bifrost**\n\n`);
    md.appendMarkdown(`Endpoint: \`${resolveBaseUrl()}\`\n\n`);
    md.appendMarkdown(`Chat model: \`${model || 'not set'}\`\n\n`);
    md.appendMarkdown(`Inline completions: ${cfg().get<boolean>('inlineCompletions.enabled') ? 'on' : 'off'}\n\n`);
    if (this.state === 'error') {
      md.appendMarkdown(`$(warning) ${escapeMd(this.detail)}\n\n`);
    }
    md.appendMarkdown('Click to change the model.');
    this.item.tooltip = md;
  }

  dispose(): void {
    this.item.dispose();
  }
}

function shortName(id: string): string {
  const slash = id.indexOf('/');
  return slash > 0 ? id.slice(slash + 1) : id;
}

function escapeMd(s: string): string {
  return s.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, '\\$&');
}
