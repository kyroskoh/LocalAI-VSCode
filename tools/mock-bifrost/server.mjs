#!/usr/bin/env node
// Mock Bifrost gateway exposing the OpenAI-compatible endpoints the extension uses.
// For offline development and demos only. Usage:
//   node tools/mock-bifrost/server.mjs [--port 8080] [--key secret] [--models a/b,c/d] [--no-models-endpoint]
import http from 'node:http';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : def;
};
const port = Number(opt('port', process.env.PORT ?? 8080));
const key = opt('key', process.env.MOCK_BIFROST_KEY ?? '');
const models = opt('models', 'ollama/qwen2.5-coder:7b,ollama/llama3.1:8b,vllm/deepseek-coder-v2-lite').split(',').filter(Boolean);
const noModels = args.includes('--no-models-endpoint');

function authorized(req) {
  if (!key) return true;
  return req.headers.authorization === `Bearer ${key}` || req.headers['x-bf-vk'] === key || req.headers['x-api-key'] === key;
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function reply(model, messages) {
  const last = [...messages].reverse().find((m) => m.role === 'user');
  const text = String(last?.content ?? '');
  if (text.includes('<|CURSOR|>')) {
    return 'return a + b;';
  }
  const preview = text.split('\n').filter(Boolean).pop()?.slice(0, 120) ?? '';
  return `Hello from **${model}** via mock Bifrost.\n\nYou asked: \`${preview}\`\n\n\`\`\`js\nconsole.log("air-gapped and happy");\n\`\`\`\n`;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (!authorized(req)) {
    return json(res, 401, { error: { message: 'invalid or missing key' } });
  }
  if (req.method === 'GET' && url.pathname === '/v1/models') {
    if (noModels) return json(res, 404, { error: { message: 'not found' } });
    return json(res, 200, { object: 'list', data: models.map((id) => ({ id, object: 'model', owned_by: id.split('/')[0] })) });
  }
  if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        return json(res, 400, { error: { message: 'invalid JSON' } });
      }
      if (!body.model) return json(res, 400, { error: { message: 'model is required' } });
      if (!models.includes(body.model)) return json(res, 404, { error: { message: `model ${body.model} not found` } });
      const answer = reply(body.model, body.messages ?? []);
      if (!body.stream) {
        return json(res, 200, { id: 'mock', object: 'chat.completion', model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: answer }, finish_reason: 'stop' }] });
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      const pieces = answer.match(/.{1,8}/gs) ?? [];
      let i = 0;
      const timer = setInterval(() => {
        if (i < pieces.length) {
          res.write(`data: ${JSON.stringify({ id: 'mock', object: 'chat.completion.chunk', model: body.model, choices: [{ index: 0, delta: { content: pieces[i++] } }] })}\n\n`);
        } else {
          clearInterval(timer);
          res.write('data: [DONE]\n\n');
          res.end();
        }
      }, 15);
      res.on('close', () => clearInterval(timer));
    });
    return;
  }
  json(res, 404, { error: { message: `no route for ${req.method} ${url.pathname}` } });
});

server.listen(port, () => {
  console.log(`mock Bifrost listening on http://localhost:${server.address().port}/v1 (models: ${models.join(', ')})`);
});

export default server;
