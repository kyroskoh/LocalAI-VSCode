import * as assert from 'node:assert/strict';
import { spawn, ChildProcess } from 'node:child_process';
import * as path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { AbortError, BifrostClient, BifrostError, normalizeBaseUrl, parseModelList, splitModelId } from '../src/bifrostClient';
import { cleanCompletion } from '../src/completionText';
import { SseParser } from '../src/sse';

describe('normalizeBaseUrl', () => {
  it('appends /v1 and strips trailing slashes', () => {
    assert.equal(normalizeBaseUrl('http://bifrost:8080'), 'http://bifrost:8080/v1');
    assert.equal(normalizeBaseUrl(' http://bifrost:8080/// '), 'http://bifrost:8080/v1');
    assert.equal(normalizeBaseUrl('https://gw.corp/bifrost/v1/'), 'https://gw.corp/bifrost/v1');
    assert.equal(normalizeBaseUrl('https://gw.corp/openai'), 'https://gw.corp/openai/v1');
  });
  it('rejects non-http URLs', () => {
    assert.throws(() => normalizeBaseUrl('bifrost:8080'), BifrostError);
  });
});

describe('model ids', () => {
  it('splits provider/model', () => {
    assert.deepEqual(splitModelId('ollama/llama3.1:8b'), { provider: 'ollama', name: 'llama3.1:8b' });
    assert.deepEqual(splitModelId('vllm/org/model'), { provider: 'vllm', name: 'org/model' });
    assert.deepEqual(splitModelId('gpt-oss'), { provider: 'default', name: 'gpt-oss' });
  });
  it('parses the model list shapes and de-duplicates', () => {
    const fromData = parseModelList({ data: [{ id: 'b/x', owned_by: 'b' }, { id: 'a/y' }, { id: 'a/y' }] });
    assert.deepEqual(fromData.map((m) => m.id), ['a/y', 'b/x']);
    assert.equal(fromData[1].ownedBy, 'b');
    assert.deepEqual(parseModelList({ models: [{ name: 'm' }] }).map((m) => m.id), ['m']);
    assert.deepEqual(parseModelList(['z', 'y']).map((m) => m.id), ['y', 'z']);
    assert.deepEqual(parseModelList(null), []);
  });
});

describe('SseParser', () => {
  it('handles events split across chunks and CRLF', () => {
    const p = new SseParser();
    assert.deepEqual(p.feed('data: {"a"'), []);
    assert.deepEqual(p.feed(':1}\r'), []);
    assert.deepEqual(p.feed('\n\r\ndata: [DONE]\n\n'), ['{"a":1}', '[DONE]']);
  });
  it('joins multi-line data, ignores comments, flushes at end', () => {
    const p = new SseParser();
    assert.deepEqual(p.feed(': keep-alive\nevent: x\ndata: one\ndata: two\n\ndata: tail'), ['one\ntwo']);
    assert.deepEqual(p.end(), ['tail']);
  });
});

describe('cleanCompletion', () => {
  it('strips fences and echoed prefix', () => {
    assert.equal(cleanCompletion('```ts\nreturn x;\n```', '  '), 'return x;');
    assert.equal(cleanCompletion('const y = 1;', 'const y'), ' = 1;');
    assert.equal(cleanCompletion('foo()\n\n', ''), 'foo()');
  });
});

describe('BifrostClient against mock Bifrost', () => {
  let server: ChildProcess;
  let base = '';
  const KEY = 'test-key';

  before(async () => {
    const script = path.resolve(__dirname, '../../../tools/mock-bifrost/server.mjs');
    server = spawn(process.execPath, [script, '--port', '0', '--key', KEY], { stdio: ['ignore', 'pipe', 'inherit'] });
    base = await new Promise<string>((resolve, reject) => {
      server.stdout!.on('data', (d: Buffer) => {
        const m = /listening on (http:\/\/\S+)\/v1/.exec(d.toString());
        if (m) resolve(m[1]);
      });
      server.on('exit', (code) => reject(new Error(`mock exited ${code}`)));
    });
  });
  after(() => server?.kill());

  it('lists models with bearer auth', async () => {
    const models = await new BifrostClient({ baseUrl: base, apiKey: KEY }).listModels();
    assert.ok(models.some((m) => m.id === 'ollama/llama3.1:8b'));
  });

  it('supports the x-bf-vk virtual key header', async () => {
    const models = await new BifrostClient({ baseUrl: base, apiKey: KEY, authHeader: 'x-bf-vk' }).listModels();
    assert.ok(models.length > 0);
  });

  it('reports 401 with the gateway message', async () => {
    await assert.rejects(new BifrostClient({ baseUrl: base, apiKey: 'wrong' }).listModels(), (e: BifrostError) => {
      assert.equal(e.status, 401);
      assert.match(e.message, /invalid or missing key/);
      return true;
    });
  });

  it('streams a chat completion', async () => {
    const client = new BifrostClient({ baseUrl: base, apiKey: KEY });
    let text = '';
    let chunks = 0;
    for await (const d of client.streamChat({ model: 'ollama/llama3.1:8b', messages: [{ role: 'user', content: 'hi there' }] })) {
      text += d;
      chunks++;
    }
    assert.ok(chunks > 1, 'expected multiple chunks');
    assert.match(text, /ollama\/llama3\.1:8b/);
    assert.match(text, /hi there/);
  });

  it('returns a non-streaming completion', async () => {
    const out = await new BifrostClient({ baseUrl: base, apiKey: KEY }).chat({ model: 'ollama/qwen2.5-coder:7b', messages: [{ role: 'user', content: 'x<|CURSOR|>y' }] });
    assert.equal(out, 'return a + b;');
  });

  it('cancels a stream', async () => {
    const ac = new AbortController();
    const client = new BifrostClient({ baseUrl: base, apiKey: KEY });
    await assert.rejects(
      (async () => {
        for await (const _ of client.streamChat({ model: 'ollama/llama3.1:8b', messages: [{ role: 'user', content: 'hi' }] }, ac.signal)) {
          ac.abort();
        }
      })(),
      AbortError
    );
  });

  it('surfaces unknown model errors', async () => {
    await assert.rejects(new BifrostClient({ baseUrl: base, apiKey: KEY }).chat({ model: 'nope/x', messages: [] }), /HTTP 404 - model nope\/x not found/);
  });

  it('reports unreachable gateways clearly', async () => {
    await assert.rejects(new BifrostClient({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 2000 }).listModels(), /Cannot reach Bifrost/);
  });
});
