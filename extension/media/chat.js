// @ts-check
(function () {
  // @ts-ignore acquireVsCodeApi is injected by VS Code
  const vscode = acquireVsCodeApi();
  const log = /** @type {HTMLElement} */ (document.getElementById('log'));
  const input = /** @type {HTMLTextAreaElement} */ (document.getElementById('input'));
  const sendBtn = /** @type {HTMLButtonElement} */ (document.getElementById('send'));
  const stopBtn = /** @type {HTMLButtonElement} */ (document.getElementById('stop'));
  const modelBtn = /** @type {HTMLButtonElement} */ (document.getElementById('model'));
  const clearBtn = /** @type {HTMLButtonElement} */ (document.getElementById('clear'));
  const ctx = /** @type {HTMLInputElement} */ (document.getElementById('ctx'));

  /** @type {HTMLElement | null} */
  let current = null;
  let currentText = '';
  let renderQueued = false;

  const saved = vscode.getState();
  if (saved && typeof saved.includeContext === 'boolean') {
    ctx.checked = saved.includeContext;
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function inline(s) {
    return escapeHtml(s)
      .replace(/`([^`\n]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  }

  /** Tiny markdown renderer: fenced code blocks, headings, lists, paragraphs, inline code, bold. */
  function render(md) {
    const container = document.createElement('div');
    const fenceRe = /(^|\n)(```|~~~~)([\w+#.-]*)[^\n]*\n([\s\S]*?)(?:\n\2[ \t]*(?=\n|$)|$)/g;
    let last = 0;
    let m;
    while ((m = fenceRe.exec(md)) !== null) {
      appendText(container, md.slice(last, m.index));
      container.appendChild(codeBlock(m[4], m[3]));
      last = fenceRe.lastIndex;
    }
    appendText(container, md.slice(last));
    return container;
  }

  function appendText(container, text) {
    const blocks = text.split(/\n{2,}/);
    for (const block of blocks) {
      if (!block.trim()) continue;
      const lines = block.split('\n').filter((l) => l.trim() !== '');
      if (lines.every((l) => /^\s*([-*]|\d+\.)\s+/.test(l))) {
        const ordered = /^\s*\d+\./.test(lines[0]);
        const list = document.createElement(ordered ? 'ol' : 'ul');
        for (const l of lines) {
          const li = document.createElement('li');
          li.innerHTML = inline(l.replace(/^\s*([-*]|\d+\.)\s+/, ''));
          list.appendChild(li);
        }
        container.appendChild(list);
      } else if (/^#{1,6}\s/.test(block)) {
        const h = document.createElement('h4');
        h.innerHTML = inline(block.replace(/^#{1,6}\s+/, ''));
        container.appendChild(h);
      } else {
        const p = document.createElement('p');
        p.innerHTML = lines.map(inline).join('<br>');
        container.appendChild(p);
      }
    }
  }

  function codeBlock(code, lang) {
    const wrap = document.createElement('div');
    wrap.className = 'code';
    const bar = document.createElement('div');
    bar.className = 'bar';
    const label = document.createElement('span');
    label.textContent = lang || 'code';
    bar.appendChild(label);
    for (const [name, type] of [['Copy', 'copy'], ['Insert', 'insert'], ['New file', 'newFile']]) {
      const b = document.createElement('button');
      b.textContent = name;
      b.addEventListener('click', () => vscode.postMessage({ type, code, language: lang }));
      bar.appendChild(b);
    }
    const pre = document.createElement('pre');
    const c = document.createElement('code');
    c.textContent = code;
    pre.appendChild(c);
    wrap.appendChild(bar);
    wrap.appendChild(pre);
    return wrap;
  }

  function addMessage(role, content, context) {
    const div = document.createElement('div');
    div.className = 'msg ' + role;
    if (context) {
      const c = document.createElement('div');
      c.className = 'ctx';
      c.textContent = context.replace(/^Context:\s*/, 'Attached: ');
      div.appendChild(c);
    }
    const body = document.createElement('div');
    body.className = 'body';
    if (role === 'user' || role === 'error') {
      body.textContent = content;
    } else {
      body.appendChild(render(content));
    }
    div.appendChild(body);
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    return body;
  }

  function setBusy(busy) {
    sendBtn.hidden = busy;
    stopBtn.hidden = !busy;
  }

  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      if (!current) return;
      const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
      current.replaceChildren(render(currentText));
      if (atBottom) log.scrollTop = log.scrollHeight;
    });
  }

  function send() {
    const text = input.value.trim();
    if (!text) return;
    vscode.postMessage({ type: 'send', text, includeContext: ctx.checked });
    input.value = '';
  }

  sendBtn.addEventListener('click', send);
  stopBtn.addEventListener('click', () => vscode.postMessage({ type: 'stop' }));
  clearBtn.addEventListener('click', () => vscode.postMessage({ type: 'clear' }));
  modelBtn.addEventListener('click', () => vscode.postMessage({ type: 'pickModel' }));
  ctx.addEventListener('change', () => vscode.setState({ includeContext: ctx.checked }));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });

  window.addEventListener('message', (event) => {
    const msg = event.data;
    switch (msg.type) {
      case 'state':
        log.replaceChildren();
        for (const m of msg.messages) addMessage(m.role, m.content, m.context);
        modelBtn.textContent = msg.model || 'Select model';
        setBusy(!!msg.busy);
        if (!msg.messages.length) {
          const empty = document.createElement('div');
          empty.className = 'empty';
          empty.textContent = 'Chat with models served by your Bifrost gateway. Nothing leaves your network.';
          log.appendChild(empty);
        }
        break;
      case 'model':
        modelBtn.textContent = msg.model || 'Select model';
        break;
      case 'user':
        log.querySelector('.empty')?.remove();
        addMessage('user', msg.content, msg.context);
        break;
      case 'start':
        currentText = '';
        current = addMessage('assistant', '');
        current.classList.add('streaming');
        if (msg.model) modelBtn.textContent = msg.model;
        setBusy(true);
        break;
      case 'delta':
        currentText += msg.text;
        scheduleRender();
        break;
      case 'end':
        if (current) {
          current.classList.remove('streaming');
          current.replaceChildren(render(currentText + (msg.stopped ? '\n\n*(stopped)*' : '')));
          if (!currentText && !msg.stopped) current.parentElement?.remove();
        }
        current = null;
        setBusy(false);
        break;
      case 'error':
        if (current && !currentText) current.parentElement?.remove();
        current = null;
        addMessage('error', msg.message);
        setBusy(false);
        break;
    }
  });

  vscode.postMessage({ type: 'ready' });
})();
