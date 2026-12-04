import * as vscode from 'vscode';

export class Logger implements vscode.Disposable {
  private readonly channel = vscode.window.createOutputChannel('LocalAI (Bifrost)');

  info(msg: string): void {
    this.write('INFO', msg);
  }

  error(msg: string): void {
    this.write('ERROR', msg);
  }

  show(): void {
    this.channel.show(true);
  }

  dispose(): void {
    this.channel.dispose();
  }

  private write(level: string, msg: string): void {
    this.channel.appendLine(`${new Date().toISOString()} [${level}] ${msg}`);
  }
}
