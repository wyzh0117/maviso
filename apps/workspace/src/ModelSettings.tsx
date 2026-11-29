import { useEffect, useId, useRef, useState } from 'react';
import type { Capability, CapabilityReport, ModelConnection, ModelDescriptor } from '../../../packages/models/src/types.ts';
import type { JobRecord } from '../../../packages/contracts/src/index.ts';
import { request, messageOf } from './bridge.ts';
import { validatedConnection, validatedDiscoveryDraft } from './interaction.ts';
import { Empty, Field, Icon, IconButton } from './ui.tsx';

const capabilityLabels = {
  authentication: '连接与鉴权', text: '文字请求', image: '图片输入', structuredOutput: '结构化输出',
} as const;
const capabilityStatusLabels: Record<Capability['status'], string> = {
  unverified: '未验证', verified: '已验证', unsupported: '不支持', failed: '验证失败',
};
type PublicCapabilities = Pick<CapabilityReport, 'model' | 'checkedAt'> & Record<keyof typeof capabilityLabels, Pick<Capability, 'status'>>;
export interface CapabilityActions {
  start: (connectionId: string) => void;
  activeJob: (connectionId: string) => JobRecord | undefined;
  cancel: (jobId: string) => Promise<void>;
}

export interface ModelsState {
  connections: ModelConnection[];
  defaultId?: string;
  credentialStates: Record<string, unknown>;
  capabilityReports?: Record<string, PublicCapabilities>;
}
export const emptyModels: ModelsState = { connections: [], credentialStates: {} };
interface ModelDiscoveryResult {
  status: 'ready' | 'catalogUnsupported' | 'catalogInvalid' | 'authenticationFailed' | 'requestFailed';
  models?: unknown;
  credentialReady: boolean;
  leasePending: boolean;
  manualFallbackAllowed: boolean;
  message?: string;
}

export function credentialLabel(value: unknown): string {
  if (value === 'set' || value === true || (typeof value === 'object' && value !== null && ('configured' in value && value.configured === true || 'isSet' in value && value.isSet === true))) return 'API Key 已设置';
  if (value === 'missing' || value === false) return 'API Key 未设置';
  return 'API Key 状态未知';
}

function protocolLabel(provider: ModelConnection['provider']): string {
  return provider === 'deepseek' ? 'DeepSeek · OpenAI-compatible' : 'OpenAI-compatible';
}
function baseFor(provider: ModelConnection['provider']): string {
  return provider === 'deepseek' ? 'https://api.deepseek.com/v1' : 'https://api.openai.com/v1';
}
function newConnection(): ModelConnection {
  const provider: ModelConnection['provider'] = 'openai-compatible';
  return { id: crypto.randomUUID(), name: protocolLabel(provider), provider, protocol: 'openai', baseURL: baseFor(provider), model: '', credentialOrigin: '', timeoutMs: 300000, maxOutputTokens: 4096 };
}
function modelName(connection: ModelConnection['provider'], descriptor: ModelDescriptor): string {
  const label = typeof descriptor.name === 'string' && descriptor.name.trim() ? descriptor.name.trim() : descriptor.id;
  return `${protocolLabel(connection)} · ${label}`.slice(0, 128);
}
function safeCatalog(value: unknown): ModelDescriptor[] {
  if (!Array.isArray(value) || value.length > 5000) throw new Error('模型服务返回的目录格式无效，请稍后重试。');
  const seen = new Set<string>(), result: ModelDescriptor[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as Record<string, unknown>;
    const id = typeof candidate.id === 'string' ? candidate.id.trim() : '';
    if (!id || id.length > 256 || /[\u0000-\u001f\u007f]/.test(id) || seen.has(id)) continue;
    const rawName = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    const name = rawName && rawName.length <= 256 && !/[\u0000-\u001f\u007f]/.test(rawName) ? rawName : undefined;
    const input_modalities = Array.isArray(candidate.input_modalities) ? candidate.input_modalities.filter((item): item is 'text' | 'image' => item === 'text' || item === 'image') : undefined;
    const output_modalities = Array.isArray(candidate.output_modalities) ? candidate.output_modalities.filter((item): item is string => item === 'text' || item === 'image' || item === 'audio' || item === 'video') : undefined;
    seen.add(id); result.push({ id, ...(name ? { name } : {}), ...(input_modalities ? { input_modalities } : {}), ...(output_modalities ? { output_modalities } : {}) });
  }
  if (!result.length) throw new Error('模型服务未返回可选择的模型；请重试或在发现失败后手动填写模型 ID。');
  return result;
}

export function ModelSetupCard({ models, connection, reload, report, compact = false, active = true, capabilities, onSaved, onRemoved }: {
  models: ModelsState;
  connection?: ModelConnection;
  reload: () => Promise<void>;
  report: (message: string) => void;
  compact?: boolean;
  active?: boolean;
  capabilities?: CapabilityActions;
  onSaved?: (connection: ModelConnection) => void;
  onRemoved?: (connectionId: string) => void;
}) {
  const [draft, setDraft] = useState<ModelConnection>(() => connection ? { ...connection } : newConnection());
  const draftRef = useRef(draft); draftRef.current = draft;
  const draftRevision = useRef(0);
  const [catalog, setCatalog] = useState<ModelDescriptor[]>([]);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<ModelDescriptor | undefined>(() => connection?.model ? { id: connection.model, name: connection.name } : undefined);
  const [manual, setManual] = useState(false);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState(compact && !!connection?.model);
  const [pendingCredential, setPendingCredential] = useState(false);
  const [credentialReadyForDraft, setCredentialReadyForDraft] = useState(false);
  const [deleteConnectionId, setDeleteConnectionId] = useState<string>();
  const deleteButton = useRef<HTMLButtonElement>(null);
  const deletePromptId = useId();
  const confirmingDelete = active && !!connection && deleteConnectionId === connection.id;
  const activeDraftToken = useRef<string | undefined>(undefined);
  const discoveryRevision = useRef(0);
  const discoveryInFlightToken = useRef<string | undefined>(undefined);
  // React state renders after an event turn; secure native operations need a synchronous owner.
  const operationInFlight = useRef(false);

  function discardLease(connectionId = draftRef.current.id, token = activeDraftToken.current) {
    activeDraftToken.current = undefined;
    setPendingCredential(false); setCredentialReadyForDraft(false);
    if (token) void request('models.discardDraft', { connectionId, draftToken: token }).catch(() => {});
  }
  function clearTransientDraft(reportMessage = false, force = false) {
    const token = activeDraftToken.current;
    if (!token && !force) return;
    discoveryRevision.current++;
    discardLease(draftRef.current.id, token);
    setBusy(!!discoveryInFlightToken.current); setCatalog([]); setSearch(''); setSelected(undefined); setManual(false); setFailure('');
    setDraft(current => connection ? ({ ...current, model: '', name: protocolLabel(current.provider) }) : newConnection());
    if (token && reportMessage) report('已请求取消模型目录查询并清除本地草稿；已经发送到服务端的请求无法撤回。重新选择模型前请重新获取目录。');
  }
  useEffect(() => {
    if (!active) {
      clearTransientDraft(true);
      setDeleteConnectionId(undefined);
    }
  }, [active]);
  useEffect(() => () => {
    if (activeDraftToken.current) discardLease();
  }, []);

  function selectModel(model: ModelDescriptor) {
    draftRevision.current++;
    setSelected(model);
    setDraft(current => ({ ...current, model: model.id, name: modelName(current.provider, model) }));
    setFailure(''); setManual(false);
  }
  function updateEndpoint(next: Partial<ModelConnection>) {
    const changed = next.provider !== undefined && next.provider !== draft.provider || next.baseURL !== undefined && next.baseURL !== draft.baseURL;
    if (changed) {
      discoveryRevision.current++;
      discardLease(draft.id);
      draftRevision.current++;
      setCatalog([]); setSearch(''); setSelected(undefined); setManual(false); setFailure('');
      setDraft(current => ({ ...current, ...next, model: '', name: protocolLabel(next.provider ?? current.provider) }));
      return;
    }
    setDraft(current => ({ ...current, ...next }));
  }
  async function discover() {
    if (operationInFlight.current) return;
    operationInFlight.current = true;
    setFailure('');
    const priorToken = activeDraftToken.current;
    if (priorToken) discardLease(draft.id, priorToken);
    const token = crypto.randomUUID(), revision = ++discoveryRevision.current;
    activeDraftToken.current = token;
    discoveryInFlightToken.current = token;
    setPendingCredential(false); setCredentialReadyForDraft(false);
    let config: ModelConnection;
    try { config = validatedDiscoveryDraft({ ...draft, model: '' }); }
    catch (error) { activeDraftToken.current = undefined; discoveryInFlightToken.current = undefined; operationInFlight.current = false; setFailure(messageOf(error)); return; }
    setBusy(true); setCatalog([]); setFailure(''); setManual(false); setSelected(undefined); setSearch('');
    setDraft(current => ({ ...current, model: '', name: protocolLabel(current.provider) }));
    try {
      const raw = await request<ModelDiscoveryResult | null>('models.discoverDraft', { connection: config, draftToken: token });
      if (activeDraftToken.current !== token || discoveryRevision.current !== revision) return;
      if (raw === null) {
        discardLease(draft.id, token);
        setCatalog([]); setSelected(undefined); setManual(false); setDraft(current => ({ ...current, model: '', name: protocolLabel(current.provider) }));
        setFailure('模型连接已取消；未保存 API Key。');
        return;
      }
      if (!raw || typeof raw !== 'object' || typeof raw.credentialReady !== 'boolean' || typeof raw.leasePending !== 'boolean' || typeof raw.manualFallbackAllowed !== 'boolean') throw new Error('模型目录响应格式无效；未保存 API Key。');
      const message = typeof raw.message === 'string' && raw.message.length <= 512 ? raw.message : '';
      if (raw.status === 'ready' && raw.credentialReady) {
        const results = safeCatalog(raw.models);
        setPendingCredential(raw.leasePending); setCredentialReadyForDraft(true); setCatalog(results);
        const match = connection?.model ? results.find(item => item.id === connection.model) : undefined;
        if (match) selectModel(match);
        else if (results.length === 1) selectModel(results[0]);
      } else if ((raw.status === 'catalogUnsupported' || raw.status === 'catalogInvalid') && raw.manualFallbackAllowed && raw.credentialReady) {
        setPendingCredential(raw.leasePending); setCredentialReadyForDraft(true); setFailure(message || '服务未提供可用模型目录；可手动填写模型 ID。'); setManual(true); setCatalog([]);
      } else {
        discardLease(draft.id, token); setManual(false); setCatalog([]); setSelected(undefined);
        setFailure(message || (raw.status === 'authenticationFailed' ? 'API Key 鉴权失败，请检查密钥后重试。' : '模型目录请求未完成；请检查连接后重试。'));
      }
    } catch (error) {
      if (activeDraftToken.current !== token || discoveryRevision.current !== revision) return;
      discardLease(draft.id, token); setFailure(messageOf(error)); setManual(false); setCatalog([]); setSelected(undefined);
    } finally { if (discoveryInFlightToken.current === token) { discoveryInFlightToken.current = undefined; operationInFlight.current = false; setBusy(false); } }
  }
  async function save() {
    if (operationInFlight.current) return;
    operationInFlight.current = true;
    try {
      if (!draft.model.trim()) throw new Error('请先从目录中选择模型，或在目录发现失败后填写模型 ID。');
      const credentialMatches = credentialReadyForDraft || !!connection && connection.baseURL === draft.baseURL && connection.credentialOrigin === draft.credentialOrigin && models.credentialStates[connection.id] === 'set';
      if (!credentialMatches) throw new Error('请先通过原生安全输入框获取当前服务的模型目录，再保存模型配置。');
      const next = validatedConnection(draft), submitted = next, submittedRevision = draftRevision.current;
      setBusy(true);
      const result = await request<ModelsState | null>('models.save', { connection: next, setDefault: true, ...(activeDraftToken.current ? { draftToken: activeDraftToken.current } : {}) });
      if (!result) { discardLease(draft.id); report('已取消保存；未保存的 API Key 已清除。重新获取模型目录后可再次尝试。'); return; }
      const confirmed = result.connections.find(item => item.id === next.id);
      if (!confirmed) throw new Error('原生保存未返回已确认的模型配置。');
      setPendingCredential(false); setCredentialReadyForDraft(false);
      activeDraftToken.current = undefined;
      if (draftRevision.current === submittedRevision) setDraft(current => current.id === submitted.id ? confirmed : current);
      // Refresh the list before selecting the new ID: an older list must not clear it.
      await reload(); onSaved?.(confirmed);
      report('模型配置已保存；密钥由原生凭据存储与公开配置分开保管。');
      if (compact) setCollapsed(true);
    } catch (error) { discardLease(draft.id); setFailure('保存未完成；为保护密钥，已清除未保存的 API Key。请重新获取模型目录后重试。'); report(messageOf(error)); }
    finally { operationInFlight.current = false; setBusy(false); }
  }
  async function changeCredential() {
    if (!connection) { await discover(); return; }
    if (operationInFlight.current) return;
    operationInFlight.current = true;
    setBusy(true);
    try {
      const result = await request<{ status?: string } | null>('models.credential', { connectionId: connection.id, action: 'set' });
      if (result === null) return;
      await reload();
      report(result?.status === 'set' ? 'API Key 已通过原生安全窗口更新。' : 'API Key 更新状态未确认；请重新检查 API Key 状态。');
    }
    catch (error) { report(messageOf(error)); }
    finally { operationInFlight.current = false; setBusy(false); }
  }
  function cancelDelete() {
    setDeleteConnectionId(undefined);
    deleteButton.current?.focus();
  }
  async function remove() {
    if (!connection || !confirmingDelete || operationInFlight.current) return;
    operationInFlight.current = true;
    setDeleteConnectionId(undefined);
    setBusy(true);
    try { discardLease(connection.id); await request('models.delete', { connectionId: connection.id }); await reload(); report('模型配置已删除。'); onRemoved?.(connection.id); }
    catch (error) { report(messageOf(error)); }
    finally { operationInFlight.current = false; setBusy(false); }
  }
  const filtered = catalog.filter(item => `${item.name ?? ''} ${item.id}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const credential = connection ? models.credentialStates[connection.id] : undefined;
  const existingCredentialMatches = !!connection && connection.baseURL === draft.baseURL && connection.credentialOrigin === draft.credentialOrigin && credential === 'set';
  const credentialReady = credentialReadyForDraft || existingCredentialMatches;
  const capabilityMatches = existingCredentialMatches && draft.model === connection?.model && draft.provider === connection?.provider &&
    draft.protocol === connection?.protocol && !pendingCredential;
  const capability = capabilityMatches && connection ? models.capabilityReports?.[connection.id] : undefined;
  const capabilityJob = connection && capabilities?.activeJob(connection.id);
  const credentialText = pendingCredential ? 'API Key 已准备；保存模型后由原生安全存储保管' : credentialReadyForDraft ? 'API Key 已验证，可保存当前服务' : existingCredentialMatches ? credentialLabel(credential) : connection ? '此服务地址需要重新输入 API Key' : '尚未输入 API Key';

  if (collapsed && compact) return <section className="home-model-summary" data-testid="model-setup-collapsed">
    <div className="home-model-summary-icon"><Icon name="settings"/></div>
    <div><small>模型配置</small><strong>{connection?.name ?? draft.name}</strong><span>{credentialLabel(credential)}</span></div>
    <button className="text-button" onClick={() => setCollapsed(false)}>展开设置</button>
  </section>;

  return <section className={`model-setup-card ${compact ? 'compact' : ''}`} data-testid="model-setup-card">
    <div className="model-setup-heading"><div><span className="eyebrow">{connection ? '已配置模型' : '先连接一个模型服务'}</span><h2>{draft.name || '模型配置'}</h2><p>API Key 通过 macOS 安全输入框处理，不进入网页。</p></div>{connection && compact && <IconButton label="收起模型配置" icon="close" onClick={() => { setDeleteConnectionId(undefined); setCollapsed(true); }}/>}</div>
    <div className="model-setup-form">
      <Field label="API 协议"><select aria-label="API 协议" value={draft.provider} disabled={busy} onChange={event => updateEndpoint({ provider: event.target.value as ModelConnection['provider'], baseURL: baseFor(event.target.value as ModelConnection['provider']) })}><option value="openai-compatible">OpenAI-compatible</option><option value="deepseek">DeepSeek · OpenAI-compatible</option></select></Field>
      <Field label="Base URL"><input aria-label="Base URL" spellCheck={false} value={draft.baseURL} disabled={busy} onChange={event => updateEndpoint({ baseURL: event.target.value })}/></Field>
      <div className="model-credential-actions"><div><strong>API Key</strong><small>{credentialText}</small></div><button className="button primary" disabled={busy} onClick={discover}>{busy ? '正在连接…' : connection ? '获取模型列表' : '输入 API Key 并获取模型'}</button>{connection && <button className="text-button" disabled={busy} onClick={changeCredential}>更换 API Key</button>}</div>
      {failure && <p className="model-discovery-error" role="alert"><Icon name="alert"/>{failure}</p>}
      {catalog.length > 0 && <div className="model-catalog" role="listbox" aria-label="可用模型"><Field label="搜索模型"><input aria-label="搜索模型" type="search" value={search} placeholder="按名称或模型 ID 搜索" onChange={event => setSearch(event.target.value)}/></Field><div className="model-catalog-options">{filtered.map(item => <button type="button" role="option" aria-selected={draft.model === item.id} key={item.id} data-input-modalities={item.input_modalities?.join(',') ?? ''} data-output-modalities={item.output_modalities?.join(',') ?? ''} onClick={() => selectModel(item)}><span>{item.name || item.id}</span><small>{item.id}</small></button>)}{!filtered.length && <p className="muted">没有匹配的模型。</p>}</div></div>}
      {manual && <Field label="手动模型 ID"><input aria-label="手动模型 ID" spellCheck={false} maxLength={256} value={draft.model} placeholder="填写服务商提供的模型 ID" onChange={event => { draftRevision.current++; const model = event.target.value; setSelected(undefined); setDraft(current => ({ ...current, model, name: model.trim() ? modelName(current.provider, { id: model.trim() }) : protocolLabel(current.provider) })); }}/></Field>}
      {catalog.length > 0 && !manual && <Field label="模型 ID"><input aria-label="模型 ID" spellCheck={false} value={draft.model} readOnly placeholder="从上方搜索并选择模型"/></Field>}
      {draft.model && <Field label="配置名称"><input aria-label="配置名称" value={draft.name} readOnly/></Field>}
      <div className="model-setup-footer"><span className="muted">{draft.model ? '已选择模型' : connection ? `当前模型：${connection.model}` : '尚未保存连接'}</span><div className="button-row">{!connection && <button className="text-button" disabled={busy && !discoveryInFlightToken.current} onClick={() => clearTransientDraft(true, true)}>{busy ? activeDraftToken.current ? '取消目录查询并清除草稿' : '正在取消目录查询…' : '放弃此连接'}</button>}{connection && <button ref={deleteButton} type="button" className="text-button" aria-expanded={confirmingDelete} disabled={busy} onClick={() => setDeleteConnectionId(connection.id)}>删除连接</button>}<button className="button primary" disabled={busy || !draft.model.trim() || !credentialReady} onClick={save}>保存模型配置</button></div></div>
      {connection && !compact && <section className="model-capabilities" aria-label="模型能力">
        <h3>模型能力</h3>
        <div aria-live="polite">
          <p className="muted">{capability ? <>检查模型：{capability.model} <time dateTime={capability.checkedAt}>{new Date(capability.checkedAt).toLocaleString('zh-CN')}</time></> : `模型：${draft.model || '未选择'}`}</p>
          <dl>{(Object.keys(capabilityLabels) as (keyof typeof capabilityLabels)[]).map(key => <div key={key}>
            <dt>{capabilityLabels[key]}</dt><dd>{capabilityStatusLabels[capability?.[key]?.status ?? 'unverified']}</dd>
          </div>)}</dl>
        </div>
        <p className="muted">验证会向已保存的服务地址发送简短的合成请求，可能附带一张测试图片。服务商可能计费。</p>
        {capabilityJob ? <div className="button-row"><span role="status">正在验证…</span><button type="button" className="button" onClick={() => void capabilities?.cancel(capabilityJob.jobId)}>取消验证</button></div>
          : <button type="button" className="button" disabled={!capabilities || !active || busy || !capabilityMatches} onClick={() => capabilities?.start(connection.id)}>验证模型能力</button>}
      </section>}
      {confirmingDelete && <div className="confirm-inline" role="group" aria-labelledby={deletePromptId} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); cancelDelete(); } }}>
        <p id={deletePromptId}>删除「{connection.name}」？此连接已保存的 API Key 也会删除。</p>
        <button type="button" className="button" autoFocus onClick={cancelDelete}>取消</button>
        <button type="button" className="button danger" disabled={busy} onClick={remove}>确认删除</button>
      </div>}
    </div>
  </section>;
}

export function ModelHomeSetup({ models, reload, report, active = true }: { models: ModelsState; reload: () => Promise<void>; report: (message: string) => void; active?: boolean }) {
  const connection = models.connections.find(item => item.id === models.defaultId && !!item.model);
  return <ModelSetupCard key={connection?.id ?? 'home-new-model'} models={models} connection={connection} reload={reload} report={report} compact active={active}/>
}

export function ModelSettings({ models, reload, report, active = true, capabilities }: { models: ModelsState; reload: () => Promise<void>; report: (message: string) => void; active?: boolean; capabilities?: CapabilityActions }) {
  const [activeId, setActiveId] = useState<string | null | undefined>(models.defaultId ?? models.connections[0]?.id);
  const [newKey, setNewKey] = useState(0);
  useEffect(() => {
    if (activeId === null) return;
    if (activeId !== undefined && models.connections.some(item => item.id === activeId)) return;
    const preferred = models.connections.find(item => item.id === models.defaultId)?.id ?? models.connections[0]?.id;
    if (activeId !== preferred) setActiveId(preferred);
  }, [models.connections, models.defaultId, activeId]);
  const selected = models.connections.find(item => item.id === activeId);
  return <div className="settings-page" data-testid="model-settings"><nav className="settings-nav"><span className="eyebrow">设置</span><div className="settings-nav-item"><Icon name="settings"/>模型配置</div></nav><main className="settings-main">
    <div className="settings-title"><div><span className="eyebrow">连接你的模型服务</span><h1>模型配置</h1><p>连接模型后，可用于资料理解、对话与生成。</p></div><button className="button" onClick={() => { setActiveId(null); setNewKey(key => key + 1); }}><Icon name="plus"/>添加连接</button></div>
    <div className="settings-columns"><div className="connections-list">{models.connections.map(item => <button key={item.id} className={`connection-card ${activeId === item.id ? 'selected' : ''}`} onClick={() => setActiveId(item.id)}><div><Icon name="web"/><strong>{item.name}</strong>{models.defaultId === item.id && <span className="tag">默认</span>}</div><small>{item.model}</small><small>{credentialLabel(models.credentialStates[item.id])}</small></button>)}{!models.connections.length && <p className="muted">还没有模型配置。可以先导入并编辑本地文档。</p>}</div><div className="connection-editor"><ModelSetupCard key={selected?.id ?? `new-${newKey}`} models={models} connection={selected} reload={reload} report={report} active={active} capabilities={capabilities} onSaved={connection => setActiveId(connection.id)} onRemoved={() => setActiveId(undefined)}/></div></div>
  </main></div>;
}
