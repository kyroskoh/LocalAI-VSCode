import * as vscode from 'vscode';
import { AuthHeader, BifrostClient } from './bifrostClient';

export const SECRET_KEY = 'localai.bifrost.apiKey';
const DEFAULT_URL = 'http://localhost:8080';

export function cfg(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration('localai');
}

/** Setting > BIFROST_BASE_URL env (fleet deployment) > localhost. */
export function resolveBaseUrl(): string {
  const fromSetting = (cfg().get<string>('bifrost.baseUrl') ?? '').trim();
  return fromSetting || (process.env.BIFROST_BASE_URL ?? '').trim() || DEFAULT_URL;
}

export function chatModel(): string {
  return (cfg().get<string>('model') ?? '').trim();
}

export function completionModel(): string {
  return (cfg().get<string>('inlineCompletions.model') ?? '').trim() || chatModel();
}

/** Builds a client from current settings. API key: OS keychain (SecretStorage) > BIFROST_API_KEY env. */
export async function createClient(secrets: vscode.SecretStorage): Promise<BifrostClient> {
  const c = cfg();
  const apiKey = (await secrets.get(SECRET_KEY)) || process.env.BIFROST_API_KEY || undefined;
  const caCertPath = (c.get<string>('bifrost.caCertPath') ?? '').trim() || process.env.BIFROST_CA_CERT || undefined;
  return new BifrostClient({
    baseUrl: resolveBaseUrl(),
    apiKey,
    authHeader: c.get<AuthHeader>('bifrost.authHeader') ?? 'authorization',
    extraHeaders: c.get<Record<string, string>>('bifrost.extraHeaders') ?? {},
    caCertPath,
    rejectUnauthorized: c.get<boolean>('bifrost.rejectUnauthorized') ?? true,
    timeoutMs: c.get<number>('bifrost.timeoutMs') ?? 120000,
  });
}

export function toAbortSignal(token: vscode.CancellationToken): { signal: AbortSignal; dispose(): void } {
  const ac = new AbortController();
  if (token.isCancellationRequested) {
    ac.abort();
  }
  const sub = token.onCancellationRequested(() => ac.abort());
  return { signal: ac.signal, dispose: () => sub.dispose() };
}
