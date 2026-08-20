const state = { tenantId: 'demo', platforms: [], connectors: [], connections: [] };
const $ = (selector) => document.querySelector(selector);
const pageMeta = {
  overview: { title: '运营总览', description: '查看关键指标、任务状态和平台接入情况。' },
  products: { title: '商品情报', description: '统一管理自有商品与公开竞品数据。' },
  automation: { title: '采集与发布', description: '创建公开页面采集任务和多渠道内容发布任务。' },
  sync: { title: '官方数据同步', description: '从已授权平台同步商品、库存、订单、退货、内容和分析数据。' },
  support: { title: '智能客服', description: '使用企业知识库测试回答，并管理可公开的客服知识。' },
  connections: { title: '平台连接', description: '管理官方 API、OAuth、Postiz 和企业 Webhook 连接。' },
};

function currentPage() {
  const page = location.pathname.replace(/^\/+|\/+$/g, '') || 'overview';
  return pageMeta[page] ? page : 'overview';
}

function showPage() {
  const page = currentPage(); const meta = pageMeta[page];
  document.querySelectorAll('.app-page').forEach((section) => { section.hidden = section.dataset.page !== page; });
  document.querySelectorAll('[data-nav]').forEach((item) => item.classList.toggle('active', item.dataset.nav === page));
  $('#pageTitle').textContent = meta.title; $('#pageDescription').textContent = meta.description; $('#breadcrumbLabel').textContent = meta.title;
  document.title = `${meta.title} · CommercePilot`;
  const actions = {
    overview: '<a href="/automation" class="btn btn-primary btn-sm"><i class="ti ti-plus me-1"></i>创建任务</a>',
    products: '<a href="/automation" class="btn btn-primary btn-sm"><i class="ti ti-world-search me-1"></i>采集商品</a>',
    sync: '<a href="/connections" class="btn btn-outline-primary btn-sm"><i class="ti ti-plug-connected me-1"></i>管理连接</a>',
    support: '<span class="badge bg-purple-lt"><i class="ti ti-shield-check me-1"></i>知识库受控回答</span>',
    connections: '<span class="badge bg-green-lt"><i class="ti ti-lock me-1"></i>凭据加密存储</span>',
  };
  $('#pageActions').innerHTML = actions[page] || '';
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}

function apiKey() { return $('#apiKey').value.trim(); }
async function api(path, options = {}) {
  const headers = { ...(options.body ? { 'content-type': 'application/json' } : {}), ...(options.headers || {}) };
  if (apiKey()) headers['x-api-key'] = apiKey();
  const response = await fetch(path, { ...options, headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `请求失败 ${response.status}`);
  return payload;
}

function toast(message) {
  const element = $('#toast'); element.textContent = message; element.classList.add('show');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => element.classList.remove('show'), 3200);
}

function compact(value) { return new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format(Number(value || 0)); }
function currency(value, code = 'USD') {
  try { return new Intl.NumberFormat('zh-CN', { style: 'currency', currency: code, maximumFractionDigits: 0 }).format(Number(value || 0)); }
  catch { return `${code} ${new Intl.NumberFormat('zh-CN').format(Number(value || 0))}`; }
}
function ago(value) {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(value)) / 60000));
  if (minutes < 1) return '刚刚'; if (minutes < 60) return `${minutes} 分钟前`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`;
  return `${Math.floor(minutes / 1440)} 天前`;
}
function platformName(id) { return state.platforms.find((item) => item.id === id)?.name || id; }
function connectionName(id) { return state.connections.find((item) => item.id === id)?.displayName || id; }
function parseJson(value, label) {
  try {
    const parsed = JSON.parse(value || '{}');
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error();
    return parsed;
  } catch { throw new Error(`${label}必须是 JSON 对象`); }
}

const statusText = { completed: '已完成', pending: '等待中', running: '执行中', failed: '失败', needs_auth: '待授权', ready: '已就绪', error: '异常' };
const statusClass = { completed: 'bg-green-lt', ready: 'bg-green-lt', pending: 'bg-yellow-lt', running: 'bg-azure-lt', failed: 'bg-red-lt', needs_auth: 'bg-orange-lt', error: 'bg-red-lt' };
function statusBadge(status) { return `<span class="badge ${statusClass[status] || 'bg-secondary-lt'}">${escapeHtml(statusText[status] || status)}</span>`; }

function renderDashboard(data) {
  $('#statProducts').textContent = compact(data.products);
  $('#statMix').textContent = `${data.ownProducts} 自有 / ${data.competitorProducts} 竞品`;
  $('#statOrders').textContent = compact(data.orders30d);
  $('#statRevenue').textContent = data.revenueByCurrency30d?.length
    ? data.revenueByCurrency30d.map((item) => currency(item.value, item.currency)).join(' · ')
    : currency(data.revenue30d);
  $('#statJobs').textContent = compact(data.activeCollectionJobs + data.activePublishJobs + (data.activeSyncJobs || 0));
  $('#statConnections').textContent = `${data.connectionsReady} 个连接已就绪`;
  $('#statSupport').textContent = compact(data.openConversations);
}

function productIdentity(product) {
  return `<div class="product-cell"><img class="product-thumb" src="${escapeHtml(product.imageUrl || '')}" alt="" onerror="this.style.visibility='hidden'"><div><a class="product-name" href="${escapeHtml(product.url)}" target="_blank" rel="noreferrer">${escapeHtml(product.title)}</a><div class="product-meta">${escapeHtml(product.brand || product.externalId || '无品牌信息')}</div></div></div>`;
}

function renderProducts(products) {
  const overview = products.slice(0, 5).map((product) => `<tr><td>${productIdentity(product)}</td><td><span class="text-secondary">${escapeHtml(platformName(product.platform))}</span></td><td><span class="badge ${product.ownership === 'own' ? 'bg-blue-lt' : 'bg-orange-lt'}">${product.ownership === 'own' ? '自有' : '竞品'}</span></td><td>${product.price == null ? '<span class="text-secondary">—</span>' : `${escapeHtml(product.currency || '')} ${escapeHtml(product.price)}`}</td><td class="text-secondary small">${ago(product.observedAt)}</td></tr>`).join('');
  $('#overviewProductRows').innerHTML = overview || '<tr><td colspan="5" class="text-center text-secondary py-5">暂无商品数据</td></tr>';
  $('#productRows').innerHTML = products.length ? products.map((product) => {
    const metrics = (product.metrics || []).slice(0, 4).map((metric) => `<span class="metric-chip">${escapeHtml(metric.name)} <b>${compact(metric.value)}</b></span>`).join('');
    return `<tr><td>${productIdentity(product)}</td><td>${escapeHtml(platformName(product.platform))}</td><td><span class="badge ${product.ownership === 'own' ? 'bg-blue-lt' : 'bg-orange-lt'}">${product.ownership === 'own' ? '自有' : '竞品'}</span></td><td>${product.price == null ? '<span class="text-secondary">—</span>' : `${escapeHtml(product.currency || '')} ${escapeHtml(product.price)}`}</td><td>${metrics || '<span class="text-secondary">—</span>'}</td><td class="text-secondary small">${ago(product.observedAt)}</td></tr>`;
  }).join('') : '<tr><td colspan="6" class="text-center text-secondary py-5">暂无商品数据</td></tr>';
}

function renderTasks(selector, jobs, kind = '') {
  $(selector).innerHTML = jobs.slice(0, 6).map((job) => {
    const subject = job.content || job.url || (kind === 'sync' ? `${connectionName(job.connectionId)} · ${(job.resources || []).join(', ')}` : job.id);
    return `<div class="task-item"><div class="task-title">${escapeHtml(subject)}</div>${statusBadge(job.status)}<small>${escapeHtml(platformName(job.platform))} · ${ago(job.updatedAt)}</small><small class="text-end">${job.error ? escapeHtml(job.error) : `尝试 ${job.attempts}/${job.maxAttempts}`}</small></div>`;
  }).join('') || '<div class="text-secondary text-center small py-3">暂无任务</div>';
}

function renderOverviewStatus(dashboard, collections, publications, syncJobs, knowledge) {
  const activeJobs = dashboard.activeCollectionJobs + dashboard.activePublishJobs + (dashboard.activeSyncJobs || 0);
  const totalConnections = state.connections.length;
  const items = [
    { icon: 'ti-plug-connected', color: 'green', label: '平台连接', detail: `${dashboard.connectionsReady}/${totalConnections} 已就绪`, href: '/connections' },
    { icon: 'ti-progress-check', color: 'azure', label: '自动化任务', detail: `${activeJobs} 项处理中`, href: '/automation' },
    { icon: 'ti-refresh-dot', color: 'purple', label: '最近同步', detail: syncJobs[0] ? `${statusText[syncJobs[0].status] || syncJobs[0].status} · ${ago(syncJobs[0].updatedAt)}` : '尚未执行', href: '/sync' },
    { icon: 'ti-book-2', color: 'yellow', label: '客服知识库', detail: `${knowledge.length} 条知识`, href: '/support' },
    { icon: 'ti-activity', color: 'orange', label: '最近任务活动', detail: [...collections, ...publications].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0] ? ago([...collections, ...publications].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0].updatedAt) : '暂无活动', href: '/automation' },
  ];
  $('#overviewStatus').innerHTML = items.map((item) => `<a href="${item.href}" class="list-group-item list-group-item-action"><div class="d-flex align-items-center"><span class="avatar avatar-sm bg-${item.color}-lt me-3"><i class="ti ${item.icon}"></i></span><div><div class="fw-semibold small">${item.label}</div><div class="text-secondary small mt-1">${escapeHtml(item.detail)}</div></div><i class="ti ti-chevron-right ms-auto text-secondary"></i></div></a>`).join('');
}

function renderRecords(records) {
  $('#platformRecords').innerHTML = records.length ? records.slice(0, 50).map((record) => {
    const fields = Object.entries(record.summary || {}).slice(0, 6).map(([key, value]) => `<span><b>${escapeHtml(key)}</b>${escapeHtml(value == null ? '—' : typeof value === 'object' ? JSON.stringify(value) : value)}</span>`).join('');
    return `<article class="record-item"><div class="record-heading">${escapeHtml(record.resourceType)} · ${escapeHtml(record.externalId)}</div><div class="record-meta">${escapeHtml(platformName(record.platform))} / ${escapeHtml(connectionName(record.connectionId))}</div><div class="record-fields">${fields || '<span>无摘要字段</span>'}</div><time class="record-time">${ago(record.occurredAt || record.observedAt)}</time></article>`;
  }).join('') : '<div class="empty-state"><i class="ti ti-database-off"></i><p>暂无官方平台记录</p></div>';
}

function renderConnections() {
  const oauthSupported = new Set(['shopify', 'amazon_sp_api', 'ebay', 'walmart', 'google_merchant', 'youtube', 'meta', 'tiktok']);
  const ready = new Set(state.connections.filter((item) => item.status === 'ready').map((item) => item.platform));
  $('#connectionList').innerHTML = state.connections.map((connection) => {
    const definition = state.connectors.find((item) => item.adapter === connection.adapter);
    return `<article class="list-group-item connection-item"><span class="status-dot ${connection.status === 'ready' ? 'status-green' : connection.status === 'error' ? 'status-red' : 'status-orange'}"></span><div class="connection-item-main"><strong>${escapeHtml(connection.displayName)}</strong><small>${escapeHtml(platformName(connection.platform))} · ${escapeHtml(definition?.name || connection.adapter)}</small></div><div class="connection-actions">${statusBadge(connection.status)}${oauthSupported.has(connection.adapter) ? `<button type="button" class="btn btn-sm btn-outline-primary oauth-button" data-connection-id="${escapeHtml(connection.id)}" data-adapter="${escapeHtml(connection.adapter)}"><i class="ti ti-login me-1"></i>授权</button>` : ''}</div></article>`;
  }).join('');
  $('#platformGrid').innerHTML = state.platforms.filter((item) => item.id !== 'generic').map((platform) => `<article class="platform-card"><span class="status-dot ${ready.has(platform.id) ? 'status-green' : ''}"></span><span class="avatar avatar-sm bg-${ready.has(platform.id) ? 'primary' : 'secondary'}-lt"><i class="ti ${platform.group === 'social' ? 'ti-social' : platform.group === 'marketplace' ? 'ti-building-store' : 'ti-world'}"></i></span><strong>${escapeHtml(platform.name)}</strong><p>${ready.has(platform.id) ? '已连接，可执行授权范围内任务' : escapeHtml(platform.auth[0] || '需要平台授权')}</p></article>`).join('');
  const publishing = state.connections.filter((item) => item.status === 'ready' && ['mock', 'postiz', 'webhook'].includes(item.adapter));
  $('#connectionSelect').innerHTML = '<option value="">未选择</option>' + publishing.map((connection) => `<option value="${escapeHtml(connection.id)}" data-platform="${escapeHtml(connection.platform)}">${escapeHtml(connection.displayName)} · ${escapeHtml(platformName(connection.platform))}</option>`).join('');
  const syncable = state.connections.filter((item) => item.status === 'ready' && (state.connectors.find((connector) => connector.adapter === item.adapter)?.resources.length || 0) > 0);
  $('#syncConnection').innerHTML = '<option value="">请选择连接</option>' + syncable.map((connection) => `<option value="${escapeHtml(connection.id)}">${escapeHtml(connection.displayName)} · ${escapeHtml(platformName(connection.platform))}</option>`).join('');
  renderSyncResources();
}

function renderSyncResources() {
  const connection = state.connections.find((item) => item.id === $('#syncConnection').value);
  const resources = state.connectors.find((item) => item.adapter === connection?.adapter)?.resources || [];
  $('#syncResources').innerHTML = resources.length ? resources.map((resource) => `<label class="form-check"><input type="checkbox" class="form-check-input" name="resources" value="${escapeHtml(resource)}" checked><span class="form-check-label">${escapeHtml(resource)}</span></label>`).join('') : '<div class="text-secondary small">选择连接后显示可同步资源</div>';
}

function updateConnectorForm() {
  const definition = state.connectors.find((item) => item.adapter === $('#connectionAdapter').value);
  if (!definition) return;
  const allowed = definition.platforms.includes('*') ? state.platforms : state.platforms.filter((platform) => definition.platforms.includes(platform.id));
  $('#connectionPlatform').innerHTML = allowed.map((platform) => `<option value="${escapeHtml(platform.id)}">${escapeHtml(platform.name)}</option>`).join('');
  $('#connectorHint').textContent = `配置：${definition.requiredConfig.join('、') || '无'}；凭据：${definition.requiredSecrets.join('、') || '无'}。${definition.notes}`;
}

function fillOptions() {
  const options = state.platforms.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
  $('#collectPlatform').innerHTML = options; $('#publishPlatform').innerHTML = options;
  $('#collectPlatform').value = 'amazon'; $('#publishPlatform').value = 'facebook';
  $('#connectionAdapter').innerHTML = state.connectors.map((item) => `<option value="${escapeHtml(item.adapter)}">${escapeHtml(item.name)}</option>`).join('');
  updateConnectorForm();
}

async function loadRecords() {
  const resource = $('#recordResource').value;
  const query = new URLSearchParams({ tenantId: state.tenantId, limit: '100' });
  if (resource) query.set('resourceType', resource);
  const data = await api(`/api/platform-records?${query}`); renderRecords(data.records);
}

async function loadAll() {
  try {
    const tenant = encodeURIComponent(state.tenantId);
    const [health, platformData, connectorData, dashboard, products, collections, publications, connections, syncJobs, records, conversations, knowledge] = await Promise.all([
      api('/api/health'), api('/api/platforms'), api('/api/connectors'), api(`/api/dashboard?tenantId=${tenant}`), api(`/api/products?tenantId=${tenant}`),
      api(`/api/collection-jobs?tenantId=${tenant}`), api(`/api/publish-jobs?tenantId=${tenant}`), api(`/api/connections?tenantId=${tenant}`),
      api(`/api/sync-jobs?tenantId=${tenant}`), api(`/api/platform-records?tenantId=${tenant}`), api(`/api/conversations?tenantId=${tenant}`), api(`/api/knowledge?tenantId=${tenant}`),
    ]);
    state.platforms = platformData.platforms; state.connectors = connectorData.connectors; state.connections = connections.connections;
    $('#healthTime').textContent = `更新于 ${new Date(health.time).toLocaleTimeString('zh-CN')}`;
    renderDashboard(dashboard.dashboard); renderProducts(products.products); renderTasks('#collectionJobs', collections.jobs); renderTasks('#publishJobs', publications.jobs); renderTasks('#syncJobs', syncJobs.jobs, 'sync');
    $('#conversationCount').textContent = conversations.conversations.length; $('#knowledgeCount').textContent = knowledge.documents.length;
    fillOptions(); renderConnections(); renderRecords(records.records); renderOverviewStatus(dashboard.dashboard, collections.jobs, publications.jobs, syncJobs.jobs, knowledge.documents);
  } catch (error) { toast(error.message); }
}

showPage();
$('#apiKey').value = localStorage.getItem('commercepilot-api-key') || '';
$('#apiKey').addEventListener('change', () => { localStorage.setItem('commercepilot-api-key', apiKey()); loadAll(); });
$('#refresh').addEventListener('click', loadAll);
$('#recordResource').addEventListener('change', () => loadRecords().catch((error) => toast(error.message)));
$('#connectionAdapter').addEventListener('change', updateConnectorForm);
$('#syncConnection').addEventListener('change', renderSyncResources);

$('#connectionList').addEventListener('click', async (event) => {
  const button = event.target.closest('.oauth-button'); if (!button) return;
  try {
    const redirectUri = `${location.origin}/oauth/callback/${encodeURIComponent(button.dataset.adapter)}`;
    const data = await api(`/api/connections/${encodeURIComponent(button.dataset.connectionId)}/oauth/start`, { method: 'POST', body: JSON.stringify({ tenantId: state.tenantId, redirectUri }) });
    window.open(data.oauth.authorizationUrl, '_blank', 'noopener,noreferrer');
    toast('已打开平台授权页，授权完成后会自动回到控制台');
  } catch (error) { toast(error.message); }
});

$('#collectForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const form = new FormData(event.currentTarget); const interval = form.get('intervalMinutes');
  try {
    await api('/api/collection-jobs', { method: 'POST', body: JSON.stringify({ tenantId: state.tenantId, url: form.get('url'), platform: form.get('platform'), ownership: form.get('ownership'), intervalMinutes: interval ? Number(interval) : undefined, runNow: form.get('runNow') === 'on' }) });
    toast('采集任务已创建'); event.currentTarget.reset(); setTimeout(loadAll, 700);
  } catch (error) { toast(error.message); }
});

$('#publishForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const form = new FormData(event.currentTarget);
  try {
    await api('/api/publish-jobs', { method: 'POST', body: JSON.stringify({ tenantId: state.tenantId, platform: form.get('platform'), connectionId: form.get('connectionId') || undefined, content: form.get('content'), mediaUrls: [], mode: form.get('mode'), scheduledAt: new Date().toISOString(), dryRun: form.get('dryRun') === 'on', runNow: true }) });
    toast('发布任务已创建'); event.currentTarget.reset(); setTimeout(loadAll, 500);
  } catch (error) { toast(error.message); }
});

$('#syncForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const form = new FormData(event.currentTarget); const resources = form.getAll('resources'); const interval = form.get('intervalMinutes');
  if (!resources.length) return toast('请至少选择一种同步资源');
  try {
    await api('/api/sync-jobs', { method: 'POST', body: JSON.stringify({ tenantId: state.tenantId, connectionId: form.get('connectionId'), resources, intervalMinutes: interval ? Number(interval) : undefined, runNow: form.get('runNow') === 'on' }) });
    toast('同步任务已执行'); setTimeout(loadAll, 400);
  } catch (error) { toast(error.message); }
});

$('#connectionForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const form = new FormData(event.currentTarget);
  try {
    const config = parseJson(form.get('config'), '公开配置'); const secrets = parseJson(form.get('secrets'), '凭据');
    if (Object.values(secrets).some((value) => typeof value !== 'string')) throw new Error('凭据 JSON 的所有值必须是字符串');
    await api('/api/connections', { method: 'POST', body: JSON.stringify({ tenantId: state.tenantId, adapter: form.get('adapter'), platform: form.get('platform'), displayName: form.get('displayName'), config, secrets }) });
    toast('连接已安全保存'); event.currentTarget.reset(); event.currentTarget.elements.config.value = '{}'; event.currentTarget.elements.secrets.value = '{}'; await loadAll();
  } catch (error) { toast(error.message); }
});

$('#connectionSelect').addEventListener('change', (event) => {
  const option = event.currentTarget.selectedOptions[0]; if (option?.dataset.platform) $('#publishPlatform').value = option.dataset.platform;
});

$('#supportForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const input = event.currentTarget.elements.question; const question = input.value.trim(); if (!question) return;
  $('#chatMessages').insertAdjacentHTML('beforeend', `<div class="chat-bubble user"><span class="avatar avatar-xs bg-dark text-white">我</span><div>${escapeHtml(question)}</div></div>`); input.value = '';
  try {
    const data = await api('/api/support/answer', { method: 'POST', body: JSON.stringify({ tenantId: state.tenantId, question, channel: 'dashboard' }) });
    const sources = data.answer.citations.map((item) => item.title).join('、');
    $('#chatMessages').insertAdjacentHTML('beforeend', `<div class="chat-bubble assistant"><span class="avatar avatar-xs bg-primary text-white">AI</span><div>${escapeHtml(data.answer.text)}<small>${data.answer.handoff ? '已转人工 · ' : ''}${escapeHtml(data.answer.provider)} · 置信度 ${Math.round(data.answer.confidence * 100)}%${sources ? ` · ${escapeHtml(sources)}` : ''}</small></div></div>`);
    $('#chatMessages').scrollTop = $('#chatMessages').scrollHeight; loadAll();
  } catch (error) { toast(error.message); }
});

$('#knowledgeForm').addEventListener('submit', async (event) => {
  event.preventDefault(); const form = new FormData(event.currentTarget);
  try {
    const tags = String(form.get('tags') || '').split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
    await api('/api/knowledge', { method: 'POST', body: JSON.stringify({ tenantId: state.tenantId, title: form.get('title'), content: form.get('content'), tags }) });
    toast('知识条目已写入'); event.currentTarget.reset(); loadAll();
  } catch (error) { toast(error.message); }
});

const oauthResult = new URLSearchParams(location.search);
if (oauthResult.get('oauth') === 'success') {
  setTimeout(() => toast('平台账号授权成功，凭据已加密保存'), 300); history.replaceState({}, '', '/connections');
} else if (oauthResult.get('oauth') === 'error') {
  setTimeout(() => toast(`平台账号授权失败：${oauthResult.get('message') || '请重新发起授权'}`), 300); history.replaceState({}, '', '/connections');
}
loadAll();
