import * as vscode from 'vscode';
import { ModelInfo, parseModelList } from './bifrostClient';
import { cfg, chatModel, completionModel, createClient } from './config';
import { Logger } from './logger';

type Target = 'chat' | 'completion';

interface ModelItem extends vscode.QuickPickItem {
  modelId?: string;
  manual?: boolean;
}

/** Live models from Bifrost merged with `localai.bifrost.models`, filtered by `localai.bifrost.modelFilter`. */
export async function fetchModels(secrets: vscode.SecretStorage, log: Logger): Promise<{ models: ModelInfo[]; error?: string }> {
  const configured = parseModelList(cfg().get<string[]>('bifrost.models') ?? []);
  let live: ModelInfo[] = [];
  let error: string | undefined;
  try {
    const client = await createClient(secrets);
    live = await client.listModels();
    log.info(`Fetched ${live.length} model(s) from ${client.baseUrl}/models`);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
    log.error(`Listing models failed: ${error}`);
  }
  const byId = new Map<string, ModelInfo>();
  for (const m of [...live, ...configured]) {
    byId.set(m.id, m);
  }
  let models = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  const filter = (cfg().get<string>('bifrost.modelFilter') ?? '').trim();
  if (filter) {
    try {
      const re = new RegExp(filter);
      models = models.filter((m) => re.test(m.id));
    } catch {
      log.error(`Ignoring invalid localai.bifrost.modelFilter: ${filter}`);
    }
  }
  return { models, error };
}

export async function pickModel(target: Target, secrets: vscode.SecretStorage, log: Logger): Promise<string | undefined> {
  const current = target === 'chat' ? chatModel() : completionModel();
  const qp = vscode.window.createQuickPick<ModelItem>();
  qp.title = target === 'chat' ? 'LocalAI: Select Chat Model' : 'LocalAI: Select Inline Completion Model';
  qp.placeholder = 'Loading models from Bifrost…';
  qp.busy = true;
  qp.matchOnDescription = true;
  qp.show();

  const { models, error } = await fetchModels(secrets, log);
  const items: ModelItem[] = [];
  let lastProvider = '';
  for (const m of models) {
    if (m.provider !== lastProvider) {
      items.push({ label: m.provider, kind: vscode.QuickPickItemKind.Separator });
      lastProvider = m.provider;
    }
    items.push({
      label: `${m.id === current ? '$(check) ' : ''}${m.name}`,
      description: m.id,
      detail: m.ownedBy ? `owned by ${m.ownedBy}` : undefined,
      modelId: m.id,
    });
  }
  items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
  items.push({ label: '$(edit) Enter model ID manually…', manual: true });
  if (target === 'completion') {
    items.push({ label: '$(arrow-left) Use the chat model', modelId: '' });
  }
  qp.items = items;
  qp.busy = false;
  qp.placeholder = error
    ? `Could not reach Bifrost (${error}). Showing configured models only.`
    : models.length === 0
      ? 'Bifrost reported no models. Enter an ID manually or set localai.bifrost.models.'
      : `Current: ${current || 'none'} - ${models.length} model(s) available`;

  const picked = await new Promise<ModelItem | undefined>((resolve) => {
    qp.onDidAccept(() => resolve(qp.selectedItems[0]));
    qp.onDidHide(() => resolve(undefined));
  });
  qp.dispose();
  if (!picked) {
    return undefined;
  }
  let modelId = picked.modelId;
  if (picked.manual) {
    modelId = await vscode.window.showInputBox({
      title: 'Bifrost model ID',
      prompt: 'Use Bifrost\'s provider/model form, e.g. ollama/qwen2.5-coder:7b',
      value: current,
      validateInput: (v) => (v.trim() ? undefined : 'Model ID cannot be empty'),
    });
    modelId = modelId?.trim();
  }
  if (modelId === undefined) {
    return undefined;
  }
  const key = target === 'chat' ? 'model' : 'inlineCompletions.model';
  await cfg().update(key, modelId, vscode.ConfigurationTarget.Global);
  log.info(`${target} model set to ${modelId || '(chat model)'}`);
  return modelId;
}
