'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../src/pages/opencode/templates.mjs');

test('内置模板覆盖 11 个厂家共 40 个子系列且数据完整，每厂末尾恰有一个兜底', async () => {
  const t = await load();
  assert.deepEqual(t.TEMPLATE_GROUPS, ['Claude', 'GPT', 'Gemini', 'DeepSeek', 'GLM', 'Kimi', 'Qwen', 'Grok', 'MiniMax', 'Mistral', 'MiMo']);
  assert.equal(t.BUILTIN_TEMPLATES.length, 40);
  const ids = new Set();
  for (const x of t.BUILTIN_TEMPLATES) {
    assert.equal(x.builtin, true, x.name);
    assert.equal(ids.has(x.id), false, 'duplicate id ' + x.id);
    ids.add(x.id);
    assert.ok(t.TEMPLATE_GROUPS.includes(x.group), x.name + ' group');
    assert.equal(t.templateGroup(x), x.group);
    assert.ok(x.patterns.length > 0, x.name);
    assert.ok(x.limit.context > 0 && x.limit.output > 0, x.name);
    assert.equal(typeof x.tool_call, 'boolean', x.name);
    for (const k of ['reasoning', 'temperature']) assert.ok(['unset', 'yes', 'no'].includes(x[k]), x.name + k);
    assert.equal('attachment' in x, false, x.name);
    assert.ok(x.modalities.input.includes('text') && x.modalities.output.includes('text'), x.name);
    assert.ok(!x.effort || x.efforts.includes(x.effort), x.name);
  }
  for (const g of t.TEMPLATE_GROUPS) {
    const items = t.BUILTIN_TEMPLATES.filter(x => x.group === g);
    assert.ok(items.length >= 2, g);
    assert.equal(items.filter(x => x.fallback).length, 1, g + ' fallback count');
    assert.equal(items[items.length - 1].fallback, true, g + ' last is fallback');
  }
  // 原 11 个 builtin-* ID 全部保留，已有模型的 template.id 引用不断
  for (const legacyId of ['builtin-claude', 'builtin-gpt', 'builtin-gemini', 'builtin-deepseek', 'builtin-glm',
    'builtin-kimi', 'builtin-qwen', 'builtin-grok', 'builtin-minimax', 'builtin-mistral', 'builtin-mimo']) {
    assert.ok(ids.has(legacyId), legacyId);
  }
  const byId = Object.fromEntries(t.BUILTIN_TEMPLATES.map(x => [x.id, x]));
  // Claude 子系列：5 系 5 档禁 Temp，4.6 4 档，4.5 兜底 200K/64K/3 档
  assert.deepEqual(byId['builtin-claude'].efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(byId['builtin-claude'].temperature, 'no');
  assert.deepEqual(byId['builtin-claude-4-6'].efforts, ['low', 'medium', 'high', 'max']);
  assert.deepEqual(byId['builtin-claude-fallback'].limit, { context: 200000, output: 64000 });
  // GPT 子系列：6.3 Astra 带 audio，6.2/6.1-Sol/6-Astra 5 档，6.1-Terra/6-Sol/5.6 含 none 6 档，5.4-Mini 400K 无 pdf
  assert.deepEqual(byId['builtin-gpt-6-3-astra'].limit, { context: 500000, output: 128000 });
  assert.deepEqual(byId['builtin-gpt-6-3-astra'].efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(byId['builtin-gpt-6-3-astra'].temperature, 'no');
  assert.deepEqual(byId['builtin-gpt-6-3-astra'].modalities.input, ['text', 'image', 'audio', 'pdf']);
  assert.deepEqual(byId['builtin-gpt'].limit, { context: 500000, output: 128000 });
  assert.deepEqual(byId['builtin-gpt-6-six'].efforts, ['none', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(byId['builtin-gpt-5-4-mini'].modalities.input, ['text', 'image']);
  // Gemini Helium + 4 系与 3.x Flash 档位/输出细分
  assert.deepEqual(byId['builtin-gemini-helium'].limit, { context: 1000000, output: 128000 });
  assert.deepEqual(byId['builtin-gemini-helium'].efforts, ['minimal', 'low', 'medium', 'high', 'xhigh']);
  assert.equal(byId['builtin-gemini-helium'].effort, 'high');
  assert.deepEqual(byId['builtin-gemini-4-hydrogen'].limit, { context: 1000000, output: 264000 });
  assert.deepEqual(byId['builtin-gemini-4-hydrogen'].efforts, ['low', 'medium', 'high', 'xhigh']);
  assert.equal(byId['builtin-gemini-4-hydrogen'].effort, 'xhigh');
  assert.deepEqual(byId['builtin-gemini-4-neon'].limit, { context: 1000000, output: 128000 });
  assert.deepEqual(byId['builtin-gemini-4-neon'].efforts, ['low', 'medium', 'high', 'xhigh']);
  assert.deepEqual(byId['builtin-gemini-4-argon'].efforts, ['low', 'medium', 'high']);
  assert.deepEqual(byId['builtin-gemini-3-5-flash'].efforts, ['minimal', 'low', 'medium', 'high']);
  assert.equal(byId['builtin-gemini'].temperature, 'unset', '没把握的不写，交给 OpenCode 默认');
  // DeepSeek：V4.1 识图，V4 Pro/早期纯文本，V3/R1 164K/64K 思考开关
  assert.deepEqual(byId['builtin-deepseek'].modalities.input, ['text', 'image']);
  assert.deepEqual(byId['builtin-deepseek-v4'].modalities.input, ['text']);
  assert.deepEqual(byId['builtin-deepseek-fallback'].limit, { context: 163840, output: 65536 });
  assert.deepEqual(byId['builtin-deepseek-fallback'].efforts, []);
  // GLM：5.4 视觉识图+PDF（无 video）、5.3 Flash 多模态 vs 5.3 纯文本
  assert.deepEqual(byId['builtin-glm-5-4'].limit, { context: 1000000, output: 128000 });
  assert.deepEqual(byId['builtin-glm-5-4'].efforts, ['low', 'high', 'max']);
  assert.equal(byId['builtin-glm-5-4'].effort, 'high');
  assert.deepEqual(byId['builtin-glm-5-4'].modalities.input, ['text', 'image', 'pdf']);
  assert.deepEqual(byId['builtin-glm-5-3-flash'].modalities.input, ['text', 'image', 'video', 'pdf']);
  assert.deepEqual(byId['builtin-glm'].modalities.input, ['text']);
  assert.deepEqual(byId['builtin-glm'].limit, { context: 1000000, output: 128000 });
  // MiniMax M4：1M/256K，5 档默认 max，禁 Temp
  assert.deepEqual(byId['builtin-minimax-m4'].limit, { context: 1000000, output: 262144 });
  assert.deepEqual(byId['builtin-minimax-m4'].efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(byId['builtin-minimax-m4'].effort, 'max');
  assert.equal(byId['builtin-minimax-m4'].temperature, 'no');
  // Codestral / Devstral 不支持推理
  assert.equal(byId['builtin-mistral-code'].reasoning, 'no');
  assert.deepEqual(byId['builtin-mistral-code'].efforts, []);
});

test('按模型名匹配：子系列分流、版本号 . 与 - 互通、中转前缀两段匹配、自定义优先', async () => {
  const t = await load();
  const list = t.BUILTIN_TEMPLATES;
  assert.equal(t.matchTemplate(list, 'claude-opus-5-5').id, 'builtin-claude');
  assert.equal(t.matchTemplate(list, 'anthropic/Claude-Sonnet-4.6').id, 'builtin-claude-4-6');
  assert.equal(t.matchTemplate(list, 'claude-sonnet-4-5-20250929').id, 'builtin-claude-fallback');
  assert.equal(t.matchTemplate(list, 'claude-3-5-sonnet-20241022').id, 'builtin-claude-fallback');
  assert.equal(t.matchTemplate(list, 'gpt-6.3-astra').id, 'builtin-gpt-6-3-astra');
  assert.equal(t.matchTemplate(list, 'openai/gpt-6.3-astra').id, 'builtin-gpt-6-3-astra');
  assert.equal(t.matchTemplate(list, 'person-gpt-6-3-astra').id, 'builtin-gpt-6-3-astra');
  assert.equal(t.matchTemplate(list, 'gpt-6.2-sol').id, 'builtin-gpt');
  assert.equal(t.matchTemplate(list, 'gpt-6.1-terra').id, 'builtin-gpt-6-six');
  assert.equal(t.matchTemplate(list, 'gpt-5.4-mini').id, 'builtin-gpt-5-4-mini');
  assert.equal(t.matchTemplate(list, 'gpt-5.5').id, 'builtin-gpt-fallback');
  assert.equal(t.matchTemplate(list, 'gemini-helium').id, 'builtin-gemini-helium');
  assert.equal(t.matchTemplate(list, 'google/gemini-helium').id, 'builtin-gemini-helium');
  assert.equal(t.matchTemplate(list, 'gemini-4-helium').id, 'builtin-gemini-helium');
  assert.equal(t.matchTemplate(list, 'person-gemini-helium').id, 'builtin-gemini-helium');
  assert.equal(t.matchTemplate(list, 'gemini-4-hydrogen').id, 'builtin-gemini-4-hydrogen');
  assert.equal(t.matchTemplate(list, 'gemini-4-neon').id, 'builtin-gemini-4-neon');
  assert.equal(t.matchTemplate(list, 'gemini-4-carbon').id, 'builtin-gemini-4-argon');
  assert.equal(t.matchTemplate(list, 'gemini-3.5-flash-lite').id, 'builtin-gemini-3-5-flash');
  assert.equal(t.matchTemplate(list, 'gemini-3.8-flash').id, 'builtin-gemini');
  // DeepSeek 子系列 + 中转前缀 + 蒸馏模型不误判
  assert.equal(t.matchTemplate(list, 'deepseek-v4.1-flash-sg').id, 'builtin-deepseek');
  assert.equal(t.matchTemplate(list, 'person-deepseek-v4-1-flash-261017').id, 'builtin-deepseek');
  assert.equal(t.matchTemplate(list, 'deepseek-v4-pro').id, 'builtin-deepseek-v4');
  assert.equal(t.matchTemplate(list, 'deepseek-v4-flash-0731').id, 'builtin-deepseek-v4');
  assert.equal(t.matchTemplate(list, 'deepseek-r1-distill-qwen-32b').id, 'builtin-deepseek-fallback');
  // GLM / Kimi / Qwen / MiniMax / Mistral / MiMo
  assert.equal(t.matchTemplate(list, 'GLM-5.4').id, 'builtin-glm-5-4');
  assert.equal(t.matchTemplate(list, 'zai-coding-plan/glm-5.4').id, 'builtin-glm-5-4');
  assert.equal(t.matchTemplate(list, 'coding-glm-5.4').id, 'builtin-glm-5-4');
  assert.equal(t.matchTemplate(list, 'person-glm-5-4-261123').id, 'builtin-glm-5-4');
  assert.equal(t.matchTemplate(list, 'GLM-5.3-Flash').id, 'builtin-glm-5-3-flash');
  assert.equal(t.matchTemplate(list, 'zai-glm-5-3-flash').id, 'builtin-glm-5-3-flash');
  assert.equal(t.matchTemplate(list, 'zai-glm-5-3').id, 'builtin-glm');
  assert.equal(t.matchTemplate(list, 'GLM-5.3').id, 'builtin-glm');
  assert.equal(t.matchTemplate(list, 'glm-4.6v').id, 'builtin-glm-vision');
  assert.equal(t.matchTemplate(list, 'glm-4.7-preview').id, 'builtin-glm-fallback');
  assert.equal(t.matchTemplate(list, 'person-kimi-k3-1-pro-highspeed-261111').id, 'builtin-kimi');
  assert.equal(t.matchTemplate(list, 'kimi-k2.7-code').id, 'builtin-kimi-fallback');
  assert.equal(t.matchTemplate(list, 'qwen4-max').id, 'builtin-qwen-4-max');
  assert.equal(t.matchTemplate(list, 'qwen3.8-omni-flash').id, 'builtin-qwen-3-8-omni');
  assert.equal(t.matchTemplate(list, 'qwen3.8-max').id, 'builtin-qwen');
  assert.equal(t.matchTemplate(list, 'minimax-m4').id, 'builtin-minimax-m4');
  assert.equal(t.matchTemplate(list, 'dihuang-workbuddy/minimax-m4').id, 'builtin-minimax-m4');
  assert.equal(t.matchTemplate(list, 'MiniMax-M4').id, 'builtin-minimax-m4');
  assert.equal(t.matchTemplate(list, 'MiniMax-M3.1-Flash').id, 'builtin-minimax-m3-1');
  assert.equal(t.matchTemplate(list, 'MiniMax-M3').id, 'builtin-minimax');
  assert.equal(t.matchTemplate(list, 'MiniMax-M2.7').id, 'builtin-minimax-fallback');
  assert.equal(t.matchTemplate(list, 'codestral-2508').id, 'builtin-mistral-code');
  assert.equal(t.matchTemplate(list, 'mimo-v2.5-pro').id, 'builtin-mimo-pro');
  assert.equal(t.matchTemplate(list, 'mimo-v2.6-pro').id, 'builtin-mimo');
  // 泛化前缀词不误中兜底模板
  assert.equal(t.matchTemplate(list, 'my-gpt-x'), null);
  assert.equal(t.matchTemplate(list, 'acme-internal-x'), null);
  assert.equal(t.matchTemplate(list, ''), null);
  const custom = { ...list[0], id: 'c1', name: '内网 GPT', builtin: false, patterns: ['gpt-6*'] };
  assert.equal(t.matchTemplate([...list, custom], 'gpt-6.1-sol').name, '内网 GPT');
});

test('套用模板后写入 OpenCode 的模型块不含模板元数据，档位写成 variants', async () => {
  const t = await load();
  const { modelsToBlocks } = require('../electron/lib/opencode.js');
  const model = t.applyTemplate({ id: 'claude-opus-5-5', name: 'Opus', options: {} }, t.BUILTIN_TEMPLATES[0], 1);
  const block = modelsToBlocks([model])['claude-opus-5-5'];
  assert.equal(JSON.stringify(block).includes('template'), false);
  assert.equal(block.settings.reasoningEffort, 'high');
  assert.deepEqual(block.variants.map(v => v.id), ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.deepEqual(block.limit, { context: 1000000, output: 128000 });
});

test('旧对象形态 variants 的导入模型套模板后，新增档位也写成 variants', async () => {
  const t = await load();
  const { modelsToBlocks } = require('../electron/lib/opencode.js');
  const imported = { id: 'claude-opus-5-5', name: 'Opus', options: {}, variantsShape: 'object',
    variantsRaw: { high: { effort: 'high' } }, efforts: ['high'], effort: 'high', baseEffort: '' };
  const block = modelsToBlocks([t.applyTemplate(imported, t.BUILTIN_TEMPLATES[0], 1)])['claude-opus-5-5'];
  assert.deepEqual(block.variants.map(v => v.id).sort(), ['high', 'low', 'max', 'medium', 'xhigh']);
  assert.equal(new Set(block.variants.map(v => v.id)).size, block.variants.length);
});

test('取消默认模型时只清除指向本 Provider 的全局 model，不动其它 Provider 的默认', () => {
  const { mergeProviderBlock } = require('../electron/lib/opencode.js');
  const base = { providers: { a: { package: 'x', models: {} } } };
  const pd = { id: 'a', package: 'x', name: 'A', settings: {}, models: [], defaultModel: '', clearDefaultModel: true };
  assert.equal(mergeProviderBlock({ ...base, model: 'a/m1' }, pd).model, undefined);
  assert.equal(mergeProviderBlock({ ...base, model: 'a/m1' }, { ...pd, clearDefaultModel: false }).model, 'a/m1');
  assert.equal(mergeProviderBlock({ ...base, model: 'b/m1' }, pd).model, 'b/m1');
  assert.equal(mergeProviderBlock({ ...base, model: 'b/m1' }, { ...pd, defaultModel: 'a/m2' }).model, 'a/m2');
});

test('思考档位按协议写字段：Anthropic 用 effort，OpenAI Chat/Responses 用 reasoningEffort（实测请求体确认）', async () => {
  const t = await load();
  const { modelsToBlocks, mergeProviderBlock, providerBlockToRS, PROVIDER_PACKAGES } = require('../electron/lib/opencode.js');
  const model = t.applyTemplate({ id: 'claude-opus-5-5', name: 'Opus', options: {} }, t.BUILTIN_TEMPLATES[0], 1);
  const anth = modelsToBlocks([{ ...model, effort: 'max' }], PROVIDER_PACKAGES.message)['claude-opus-5-5'];
  assert.deepEqual(anth.settings, { effort: 'max' });
  assert.ok(anth.variants.every(v => v.settings.effort === v.id && !('reasoningEffort' in v.settings)));
  for (const pkg of [PROVIDER_PACKAGES.chat, PROVIDER_PACKAGES.responses]) {
    const b = modelsToBlocks([{ ...model, effort: 'max' }], pkg)['claude-opus-5-5'];
    assert.deepEqual(b.settings, { reasoningEffort: 'max' });
    assert.ok(b.variants.every(v => v.settings.reasoningEffort === v.id && !('effort' in v.settings)));
  }
  // 旧版 RS 写坏的 Anthropic 配置：读回后重新保存应改正为 effort
  const broken = { package: PROVIDER_PACKAGES.message, settings: { baseURL: 'https://x/v1' }, models: { 'claude-opus-5-5': {
    name: 'Opus', modelID: 'claude-opus-5-5', settings: { reasoningEffort: 'max' },
    variants: [{ id: 'low', settings: { reasoningEffort: 'low' } }, { id: 'max', settings: { reasoningEffort: 'max' } }] } } };
  const rs = providerBlockToRS('Lovable', broken, {});
  assert.equal(rs.models[0].effort, 'max');
  const out = mergeProviderBlock({ providers: { Lovable: broken } }, { id: 'Lovable', package: PROVIDER_PACKAGES.message,
    name: 'Lovable', settings: { baseURL: 'https://x/v1' }, models: rs.models });
  const fixed = out.providers.Lovable.models['claude-opus-5-5'];
  assert.deepEqual(fixed.settings, { effort: 'max' });
  assert.equal(JSON.stringify(fixed).includes('reasoningEffort'), false);
  assert.deepEqual(fixed.variants.map(v => v.settings.effort).sort(), ['low', 'max']);
  // 正确写法 effort 也能读回
  const good = providerBlockToRS('L', { package: PROVIDER_PACKAGES.message, models: { m: { settings: { effort: 'high' } } } }, {});
  assert.equal(good.models[0].effort, 'high');
});

test('token 数显示为 M/K', async () => {
  const t = await load();
  assert.equal(t.fmtTokens(1000000), '1M');
  assert.equal(t.fmtTokens(1048576), '1.05M');
  assert.equal(t.fmtTokens(128000), '128K');
  assert.equal(t.fmtTokens(0), '—');
});

test('套用模板：复制参数、保留身份字段、记录来源、不共享引用', async () => {
  const t = await load();
  const tpl = t.BUILTIN_TEMPLATES[0];
  const model = { id: 'claude-opus-5-5', name: 'Opus', options: { a: 1 }, rawExtra: { cost: 1 },
    limit: { context: 0, output: 0 }, reasoning: 'unset', tool_call: false, temperature: 'yes',
    modalities: { input: ['text'], output: ['text'] }, efforts: ['ultra'], effort: 'ultra', baseEffort: 'ultra' };
  const out = t.applyTemplate(model, tpl, 1000);
  assert.equal(out.id, 'claude-opus-5-5');
  assert.equal(out.name, 'Opus');
  assert.deepEqual(out.options, { a: 1 });
  assert.deepEqual(out.rawExtra, { cost: 1 });
  assert.deepEqual(out.limit, tpl.limit);
  assert.equal(out.temperature, 'no');
  assert.equal(out.reasoning, 'yes');
  assert.deepEqual(out.efforts, tpl.efforts);
  assert.equal(out.effort, tpl.effort);
  assert.deepEqual(out.modalities, tpl.modalities);
  assert.equal(out.template.id, tpl.id);
  assert.equal(out.template.name, tpl.name);
  assert.equal(out.template.appliedAt, 1000);
  out.efforts.push('x'); out.limit.context = 1; out.modalities.input.push('audio');
  assert.equal(tpl.efforts.includes('x'), false);
  assert.equal(tpl.limit.context, 1000000);
  assert.equal(tpl.modalities.input.includes('audio'), false);
  assert.equal(out.template.values.limit.context, 1000000);
});

test('已修改判定只标与套用时模板值不同的字段', async () => {
  const t = await load();
  const applied = t.applyTemplate({ id: 'claude-x', name: 'x' }, t.BUILTIN_TEMPLATES[0], 1);
  assert.deepEqual(t.templateDiff(applied), []);
  const edited = { ...applied, limit: { ...applied.limit, output: 64000 }, temperature: 'yes',
    modalities: { ...applied.modalities, input: ['pdf', 'image', 'text'] } };
  assert.deepEqual(t.templateDiff(edited).sort(), ['limit.output', 'temperature']);
  assert.deepEqual(t.templateDiff({ id: 'none' }), []);
  // 旧版本存下的套用快照是布尔值：推理 true 对应「支持」，不算修改
  const legacy = { ...applied, template: { ...applied.template, values: { ...applied.template.values, reasoning: true, attachment: true } } };
  assert.deepEqual(t.templateDiff(legacy), []);
  // 旧版 RS 从不把推理/温度写进配置，旧快照里的布尔值和配置无关：不参与比较，免得没动过的模型满屏「已修改」
  const gem = t.applyTemplate({ id: 'gemini-x', name: 'g' }, t.BUILTIN_TEMPLATES[2], 1);
  for (const values of [{ temperature: true, reasoning: true }, { temperature: false, reasoning: false }]) {
    const legacySnap = { ...gem, reasoning: 'unset', temperature: 'unset', template: { ...gem.template, values: { ...gem.template.values, ...values } } };
    assert.deepEqual(t.templateDiff(legacySnap), []);
  }
  // 新版本套用的快照是三态，照常比较
  assert.deepEqual(t.templateDiff({ ...gem, reasoning: 'no' }), ['reasoning']);
});

test('旧模板迁移与子系列补齐：旧布尔转三态、补入新增子系列、收窄未改过的旧通配并保留用户修改', async () => {
  const t = await load();
  const oldClaude = { ...t.BUILTIN_TEMPLATES.find(x => x.id === 'builtin-claude'), name: 'Claude', patterns: ['claude-*'],
    reasoning: true, attachment: true, temperature: false, limit: { context: 5, output: 6 } };
  const oldGemini = { ...t.BUILTIN_TEMPLATES.find(x => x.id === 'builtin-gemini'), name: 'Gemini', patterns: ['gemini-*'],
    reasoning: true, attachment: true, temperature: true };
  const oldGlmCustomPattern = { ...t.BUILTIN_TEMPLATES.find(x => x.id === 'builtin-glm'), name: '我的 GLM', patterns: ['glm-custom-*'],
    reasoning: true, temperature: true };
  const stored = [
    oldClaude, oldGemini, oldGlmCustomPattern,
    { id: 'c1', name: '自定义', builtin: false, patterns: ['x-*'], reasoning: false, attachment: false, tool_call: true, temperature: false,
      modalities: { input: ['text'], output: ['text'] }, efforts: ['low'], effort: 'low', limit: { context: 1, output: 1 } },
    { id: 'c2', name: '自定义2', builtin: false, patterns: ['y-*'], reasoning: true, temperature: true, tool_call: true,
      modalities: { input: ['text'], output: ['text'] }, efforts: [], effort: '', limit: { context: 1, output: 1 } }
  ];
  const resolved = t.resolveTemplates(stored);
  assert.equal(resolved.length, 42, '2 个自定义 + 40 个内置全部补齐');
  assert.deepEqual(resolved.slice(0, 2).map(x => x.id), ['c1', 'c2'], '自定义模板排在最前');
  // 存量升级自动补入新增内置模板（glm-5.4 / gpt-6.3-astra / gemini-helium / minimax-m4）
  const v1200Stored = t.BUILTIN_TEMPLATES.filter(x => !['builtin-glm-5-4', 'builtin-gpt-6-3-astra', 'builtin-gemini-helium', 'builtin-minimax-m4'].includes(x.id));
  assert.equal(t.matchTemplate(t.resolveTemplates(v1200Stored), 'GLM-5.4').id, 'builtin-glm-5-4');
  assert.equal(t.matchTemplate(t.resolveTemplates(v1200Stored), 'gpt-6.3-astra').id, 'builtin-gpt-6-3-astra');
  assert.equal(t.matchTemplate(t.resolveTemplates(v1200Stored), 'gemini-helium').id, 'builtin-gemini-helium');
  assert.equal(t.matchTemplate(t.resolveTemplates(v1200Stored), 'minimax-m4').id, 'builtin-minimax-m4');
  const byId = Object.fromEntries(resolved.map(x => [x.id, x]));
  assert.equal(byId['builtin-claude'].reasoning, 'yes');
  assert.equal(byId['builtin-claude'].temperature, 'no');
  assert.deepEqual(byId['builtin-claude'].limit, { context: 5, output: 6 }, '用户改过的数值保留');
  assert.equal(byId['builtin-claude'].patterns.includes('claude-*'), false, '未改过的旧通配自动收窄，避免吞掉 4.6 / 4.5');
  assert.equal(t.matchTemplate(resolved, 'claude-sonnet-4-6').id, 'builtin-claude-4-6');
  assert.deepEqual(byId['builtin-glm'].patterns, ['glm-custom-*'], '用户改过的匹配规则保留不覆盖');
  assert.equal(byId['builtin-gemini'].temperature, 'unset');
  assert.equal(byId.c1.reasoning, 'unset'); assert.equal(byId.c1.temperature, 'unset');
  assert.equal(byId.c2.reasoning, 'yes'); assert.equal(byId.c2.temperature, 'yes');
  assert.equal(t.templateGroup(byId.c1), '自定义');
  for (const x of [byId['builtin-claude'], byId['builtin-gemini'], byId.c1, byId.c2]) assert.equal('attachment' in x, false);
  assert.equal(t.capState('no'), 'no');
  assert.equal(t.capState(true), 'yes');
  assert.equal(t.capState(false), 'unset');
  assert.equal(t.capState(undefined), 'unset');
});

test('store 持久化模板列表：未保存为 null，保存后重开仍在，且不写入 opencodeProviders', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { createStore } = require('../electron/lib/store.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-tpl-store-'));
  try {
    const s = createStore(dir);
    s.load();
    assert.equal(s.getOpenCodeTemplates(), null);
    s.saveOpenCodeTemplates([{ id: 'c1', name: 'X', builtin: false, patterns: ['x-*'] }]);
    const again = createStore(dir);
    again.load();
    assert.deepEqual(again.getOpenCodeTemplates().map(t => t.id), ['c1']);
    assert.deepEqual(again.listOpenCodeProviders(), []);
    assert.throws(() => again.saveOpenCodeTemplates('bad'), /数组/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('模板列表：null 回退内置，恢复内置保留自定义，可由模型生成新模板', async () => {
  const t = await load();
  assert.equal(t.resolveTemplates(null).length, 40);
  const custom = { ...t.BUILTIN_TEMPLATES[0], id: 'c1', name: '自定义', builtin: false };
  const changed = t.resolveTemplates([{ ...t.BUILTIN_TEMPLATES[0], limit: { context: 1, output: 1 } }, custom]);
  const reset = t.resetBuiltins(changed);
  assert.equal(reset.length, 41);
  assert.deepEqual(reset.find(x => x.id === t.BUILTIN_TEMPLATES[0].id).limit, { context: 1000000, output: 128000 });
  assert.ok(reset.some(x => x.id === 'c1'));
  const fromModel = t.templateFromModel({ id: 'acme-1', name: 'Acme', limit: { context: 5, output: 6 },
    reasoning: 'yes', tool_call: true, temperature: 'no',
    modalities: { input: ['text'], output: ['text'] }, efforts: ['low'], effort: 'low' }, 'tid');
  assert.equal(fromModel.id, 'tid');
  assert.equal(fromModel.builtin, false);
  assert.deepEqual(fromModel.patterns, ['acme-1']);
  assert.equal(fromModel.name, 'Acme');
  assert.deepEqual(fromModel.efforts, ['low']);
  assert.equal(fromModel.reasoning, 'yes');
  assert.equal(fromModel.temperature, 'no');
  const blank = t.blankTemplate('b1');
  assert.equal(blank.reasoning, 'unset');
  assert.equal(blank.temperature, 'unset');
  assert.equal('attachment' in blank, false);
});
