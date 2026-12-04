import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as tls from 'tls';
import { SseParser } from './sse';

/**
 * Client for a Bifrost gateway's OpenAI-compatible API (`/v1/models`, `/v1/chat/completions`).
 * Deliberately free of `vscode` imports so it can be unit-tested with plain Node.
 */

export type AuthHeader = 'authorization' | 'x-bf-vk' | 'x-api-key' | 'none';

export interface ClientOptions {
  baseUrl: string;
  apiKey?: string;
  authHeader?: AuthHeader;
  extraHeaders?: Record<string, string>;
  caCertPath?: string;
  rejectUnauthorized?: boolean;
  timeoutMs?: number;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  stop?: string[];
}

export interface ModelInfo {
  id: string;
  provider: string;
  name: string;
  ownedBy?: string;
}

export class BifrostError extends Error {
  constructor(message: string, readonly status?: number, readonly body?: string) {
    super(message);
    this.name = 'BifrostError';
  }
}

export class AbortError extends Error {
  constructor() {
    super('Request cancelled');
    this.name = 'AbortError';
  }
}

/** `http://host:8080` -> `http://host:8080/v1`; URLs already ending in `/v<N>` are kept. */
export function normalizeBaseUrl(raw: string): string {
  let url = (raw ?? '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+/i.test(url)) {
    throw new BifrostError(`Invalid Bifrost URL "${raw}": it must start with http:// or https://`);
  }
  if (!/\/v\d+$/i.test(url)) {
    url += '/v1';
  }
  return url;
}

/** Bifrost model IDs look like `provider/model`, e.g. `ollama/llama3.1:8b`. */
export function splitModelId(id: string): { provider: string; name: string } {
  const slash = id.indexOf('/');
  if (slash <= 0) {
    return { provider: 'default', name: id };
  }
  return { provider: id.slice(0, slash), name: id.slice(slash + 1) };
}

/** Accepts the shapes different gateways return: `{data:[...]}`, `{models:[...]}` or a bare array. */
export function parseModelList(json: unknown): ModelInfo[] {
  const root = json as Record<string, unknown> | unknown[] | null;
  let items: unknown[] = [];
  if (Array.isArray(root)) {
    items = root;
  } else if (root && Array.isArray((root as Record<string, unknown>).data)) {
    items = (root as Record<string, unknown>).data as unknown[];
  } else if (root && Array.isArray((root as Record<string, unknown>).models)) {
    items = (root as Record<string, unknown>).models as unknown[];
  }
  const seen = new Set<string>();
  const out: ModelInfo[] = [];
  for (const item of items) {
    let id: string | undefined;
    let ownedBy: string | undefined;
    if (typeof item === 'string') {
      id = item;
    } else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>;
      const candidate = o.id ?? o.name ?? o.model;
      id = typeof candidate === 'string' ? candidate : undefined;
      ownedBy = typeof o.owned_by === 'string' ? o.owned_by : undefined;
    }
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push({ id, ownedBy, ...splitModelId(id) });
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

function extractDelta(payload: unknown): string {
  const choice = (payload as { choices?: Array<Record<string, any>> })?.choices?.[0];
  if (!choice) {
    return '';
  }
  return choice.delta?.content ?? choice.message?.content ?? choice.text ?? '';
}

function errorMessageFromBody(body: string): string | undefined {
  try {
    const j = JSON.parse(body);
    const e = j?.error;
    if (typeof e === 'string') {
      return e;
    }
    if (e && typeof e.message === 'string') {
      return e.message;
    }
    if (typeof j?.message === 'string') {
      return j.message;
    }
  } catch {
    // not JSON
  }
  return body.trim().slice(0, 500) || undefined;
}

export class BifrostClient {
  readonly baseUrl: string;
  private readonly ca?: string[];

  constructor(private readonly opts: ClientOptions) {
    this.baseUrl = normalizeBaseUrl(opts.baseUrl);
    if (opts.caCertPath) {
      const pem = fs.readFileSync(opts.caCertPath, 'utf8');
      this.ca = [...tls.rootCertificates, pem];
    }
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const res = await this.request('GET', '/models', undefined, signal);
    const body = await readBody(res, signal);
    try {
      return parseModelList(JSON.parse(body));
    } catch {
      throw new BifrostError('Bifrost returned an invalid model list', res.statusCode, body);
    }
  }

  async chat(req: ChatRequest, signal?: AbortSignal): Promise<string> {
    const res = await this.request('POST', '/chat/completions', this.payload(req, false), signal);
    const body = await readBody(res, signal);
    try {
      return extractDelta(JSON.parse(body));
    } catch {
      throw new BifrostError('Bifrost returned an invalid completion', res.statusCode, body);
    }
  }

  async *streamChat(req: ChatRequest, signal?: AbortSignal): AsyncGenerator<string> {
    const res = await this.request('POST', '/chat/completions', this.payload(req, true), signal);
    const contentType = String(res.headers['content-type'] ?? '');
    if (!contentType.includes('text/event-stream')) {
      // Gateway ignored `stream: true`: return the whole answer at once.
      const body = await readBody(res, signal);
      try {
        yield extractDelta(JSON.parse(body));
      } catch {
        throw new BifrostError('Bifrost returned an invalid completion', res.statusCode, body);
      }
      return;
    }
    const parser = new SseParser();
    res.setEncoding('utf8');
    const onAbort = () => res.destroy(new AbortError());
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      for await (const chunk of res as AsyncIterable<string>) {
        for (const data of parser.feed(chunk)) {
          const text = this.handleEvent(data);
          if (text === null) {
            return;
          }
          if (text) {
            yield text;
          }
        }
      }
      for (const data of parser.end()) {
        const text = this.handleEvent(data);
        if (text) {
          yield text;
        }
      }
    } catch (err) {
      if (signal?.aborted) {
        throw new AbortError();
      }
      throw err;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      res.destroy();
    }
  }

  /** Returns null on `[DONE]`. */
  private handleEvent(data: string): string | null {
    if (data.trim() === '[DONE]') {
      return null;
    }
    let json: any;
    try {
      json = JSON.parse(data);
    } catch {
      return '';
    }
    if (json?.error) {
      throw new BifrostError(errorMessageFromBody(data) ?? 'Bifrost stream error');
    }
    return extractDelta(json);
  }

  private payload(req: ChatRequest, stream: boolean): string {
    const body: Record<string, unknown> = { model: req.model, messages: req.messages, stream };
    if (req.temperature !== undefined) {
      body.temperature = req.temperature;
    }
    if (req.maxTokens !== undefined) {
      body.max_tokens = req.maxTokens;
    }
    if (req.stop && req.stop.length > 0) {
      body.stop = req.stop;
    }
    return JSON.stringify(body);
  }

  private headers(body?: string): Record<string, string> {
    const h: Record<string, string> = { Accept: 'application/json, text/event-stream', ...(this.opts.extraHeaders ?? {}) };
    if (body !== undefined) {
      h['Content-Type'] = 'application/json';
      h['Content-Length'] = String(Buffer.byteLength(body));
    }
    const key = this.opts.apiKey;
    if (key) {
      switch (this.opts.authHeader ?? 'authorization') {
        case 'authorization':
          h.Authorization = `Bearer ${key}`;
          break;
        case 'x-bf-vk':
          h['x-bf-vk'] = key;
          break;
        case 'x-api-key':
          h['x-api-key'] = key;
          break;
        case 'none':
          break;
      }
    }
    return h;
  }

  private request(method: string, path: string, body: string | undefined, signal?: AbortSignal): Promise<http.IncomingMessage> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new AbortError());
        return;
      }
      const url = new URL(this.baseUrl + path);
      const isHttps = url.protocol === 'https:';
      const options: https.RequestOptions = { method, headers: this.headers(body) };
      if (isHttps) {
        options.rejectUnauthorized = this.opts.rejectUnauthorized ?? true;
        if (this.ca) {
          options.ca = this.ca;
        }
      }
      const req = (isHttps ? https : http).request(url, options, (res) => {
        signal?.removeEventListener('abort', onAbort);
        const status = res.statusCode ?? 0;
        if (status >= 200 && status < 300) {
          resolve(res);
          return;
        }
        readBody(res).then(
          (text) => {
            const detail = errorMessageFromBody(text);
            reject(new BifrostError(`Bifrost ${method} ${path} failed: HTTP ${status}${detail ? ` - ${detail}` : ''}`, status, text));
          },
          () => reject(new BifrostError(`Bifrost ${method} ${path} failed: HTTP ${status}`, status))
        );
      });
      const onAbort = () => req.destroy(new AbortError());
      signal?.addEventListener('abort', onAbort, { once: true });
      req.setTimeout(this.opts.timeoutMs ?? 120000, () => {
        req.destroy(new BifrostError(`Bifrost did not respond within ${this.opts.timeoutMs ?? 120000} ms`));
      });
      req.on('error', (err) => {
        signal?.removeEventListener('abort', onAbort);
        if (signal?.aborted) {
          reject(new AbortError());
        } else if (err instanceof BifrostError) {
          reject(err);
        } else {
          reject(new BifrostError(`Cannot reach Bifrost at ${this.baseUrl}: ${err.message}`));
        }
      });
      if (body !== undefined) {
        req.write(body);
      }
      req.end();
    });
  }
}

function readBody(res: http.IncomingMessage, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const onAbort = () => {
      res.destroy();
      reject(new AbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => {
      signal?.removeEventListener('abort', onAbort);
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    res.on('error', (e) => {
      signal?.removeEventListener('abort', onAbort);
      reject(e);
    });
  });
}
