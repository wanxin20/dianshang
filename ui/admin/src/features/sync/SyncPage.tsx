import { useEffect, useRef, useState } from 'react';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { ProFormDigit, ProFormSelect, ProFormText } from '@ant-design/pro-components';
import { Alert, App, Button, Card, Drawer, Space, Table, Tag, Typography } from 'antd';
import { ClockCircleOutlined, CloudDownloadOutlined, EyeOutlined, ReloadOutlined } from '@ant-design/icons';
import { crawlerApi, skillsApi } from '../../api/client';
import { ChannelGlyph } from '../../components/ChannelGlyph';
import { DataTable } from '../../components/DataTable';
import { FormModal } from '../../components/FormModal';
import { PageHeading } from '../../components/PageHeading';

type Batch = Record<string, unknown> & {
  id: string; source_name: string; channel: string; entry_url: string; brand?: string; ownership: string;
  status: string; requested_limit: number; discovered_count: number; collected_count: number;
  failed_count: number; blocked_count: number; skipped_count: number; started_at: string; completed_at?: string; error?: string;
};
type Item = { id: string; entity_type: string; channel_subtype?: string; title?: string; url: string; status: string; brand?: string; error?: string };
const channels = ['amazon', 'facebook', 'ebay', 'instagram', 'walmart', 'tiktok', 'aliexpress', 'google', 'shopify', 'youtube'];
const options = channels.map((value) => ({ label: value === 'shopify' ? 'Shopify 独立站' : value[0].toUpperCase() + value.slice(1), value }));
const statusColor: Record<string, string> = { running: 'processing', completed: 'success', partial: 'warning', failed: 'error', blocked: 'volcano' };

export function SyncPage() {
  const actionRef = useRef<ActionType | undefined>(undefined);
  const { message } = App.useApp();
  const [items, setItems] = useState<Item[]>([]);
  const [drawer, setDrawer] = useState<{ open: boolean; title: string }>({ open: false, title: '' });
  const [browser, setBrowser] = useState<{ connected: boolean; browser?: string; hint?: string }>({ connected: false });
  const reload = () => { actionRef.current?.reload(); crawlerApi.browser().then(setBrowser).catch(() => setBrowser({ connected: false })); };
  useEffect(() => { crawlerApi.browser().then(setBrowser).catch(() => setBrowser({ connected: false })); }, []);
  const openItems = async (row: Batch) => {
    const result = await crawlerApi.batches.items<Item>(row.id, { page: 1, page_size: 500 });
    setItems(result.data); setDrawer({ open: true, title: `${row.channel} · ${row.brand || row.source_name}` });
  };
  const columns: ProColumns<Batch>[] = [
    { title: '渠道批次', dataIndex: 'source_name', width: 240, render: (_, row) => <Space><ChannelGlyph channel={row.channel} /><span><b>{row.source_name}</b><div className="channel-meta">{row.brand || '未限定品牌'} · {row.ownership === 'owned' ? '自营' : '竞品'}</div></span></Space> },
    { title: '入口', dataIndex: 'entry_url', width: 280, ellipsis: true, search: false, render: (_, row) => <Typography.Link href={row.entry_url} target="_blank" rel="noreferrer">{row.entry_url}</Typography.Link> },
    { title: '状态', dataIndex: 'status', width: 95, valueType: 'select', valueEnum: { running: '运行中', completed: '完成', partial: '部分完成', failed: '失败', blocked: '被拦截' }, render: (_, row) => <Tag color={statusColor[row.status]}>{row.status}</Tag> },
    { title: '发现', dataIndex: 'discovered_count', width: 70, search: false },
    { title: '成功', dataIndex: 'collected_count', width: 70, search: false },
    { title: '失败', dataIndex: 'failed_count', width: 70, search: false },
    { title: '拦截', dataIndex: 'blocked_count', width: 70, search: false },
    { title: '开始时间', dataIndex: 'started_at', valueType: 'dateTime', width: 165, search: false },
    { title: '错误摘要', dataIndex: 'error', width: 220, ellipsis: true, search: false },
    { title: '操作', valueType: 'option', fixed: 'right', width: 90, render: (_, row) => <Button type="link" icon={<EyeOutlined />} onClick={() => openItems(row)}>明细</Button> },
  ];
  const collectionFields = <>
    <ProFormSelect name="channel" label="渠道" rules={[{ required: true }]} options={options} />
    <ProFormText name="entry_url" label="发现入口 URL" rules={[{ required: true, type: 'url' }]} placeholder="品牌主页、店铺页、类目页或搜索页" />
    <ProFormText name="brand" label="品牌" initialValue="SKYWORTH" rules={[{ required: true }]} />
    <ProFormSelect name="ownership" label="数据归属" initialValue="owned" options={[{ label: '创维自营/品牌数据', value: 'owned' }, { label: '竞品数据', value: 'competitor' }]} />
    <ProFormText name="marketplace" label="国家/市场" initialValue="US" />
    <ProFormDigit name="limit" label="本批最多条目" initialValue={8} min={1} max={100} />
    <ProFormDigit name="rate_limit_per_minute" label="每分钟最大请求数" initialValue={6} min={1} max={30} />
    <ProFormSelect name="collector_engine" label="采集引擎" initialValue="" options={[
      { label: '按渠道自动（JS 重的渠道走本机浏览器）', value: '' },
      { label: '本机 Edge/Chrome（复用登录态）', value: 'crawlee-playwright' },
      { label: 'HTTP / Cheerio', value: 'crawlee-cheerio' },
    ]} />
  </>;
  return <div className="page-stack">
    <PageHeading title="渠道采集中心" description="按入口发现链接，再逐条采集并入库；商品进入统一商品合同，帖子、视频和主页保存在渠道条目中。" actions={<Space>
      <Button icon={<ReloadOutlined />} onClick={reload}>刷新</Button>
      <FormModal title="发现并批量采集" trigger={<Button type="primary" icon={<CloudDownloadOutlined />}>新建批次</Button>} onFinish={async (values) => { const { collector_engine, ...rest } = values; await crawlerApi.pipeline({ ...rest, tenant_id: 'demo', access_mode: 'operator_controlled', ...(collector_engine ? { collector_engine } : {}) }); message.success('渠道批次执行完成'); reload(); return true; }}>{collectionFields}</FormModal>
      <FormModal title="配置周期监控" trigger={<Button icon={<ClockCircleOutlined />}>周期监控</Button>} onFinish={async (values) => {
        const { collector_engine, ...rest } = values;
        const result = await skillsApi.execute('product-intelligence', { action: 'schedule_channel_collection', params: { ...rest, tenant_id: 'demo', access_mode: 'operator_controlled', ...(collector_engine ? { collector_engine } : {}) } });
        if (!result.success) throw new Error(result.error || '周期监控配置失败');
        message.success('周期任务已加入调度中心'); return true;
      }}>{collectionFields}<ProFormDigit name="interval_minutes" label="执行间隔（分钟）" initialValue={1440} min={5} max={525600} /></FormModal>
    </Space>} />
    <Alert showIcon type={browser.connected ? 'success' : 'warning'} message={browser.connected ? `本机浏览器已连接${browser.browser ? ` · ${browser.browser}` : ''}，将复用窗口登录态` : '本机浏览器未连接'} description={browser.connected ? 'Amazon / eBay / 社媒 / Google / 速卖通会在这个已登录的 Edge 或 Chrome 里打开新标签采集。不解验证码、不读取未授权的 Cookie 文件。建议每批 5–8 条。' : '请先运行 scripts/start-operator-browser.ps1。要复用日常登录：先完全退出 Edge/Chrome，再执行 ./scripts/start-operator-browser.ps1 -UseDefaultProfile。'} />
    <Card className="surface-card table-card"><DataTable<Batch> rowKey="id" columns={columns} actionRef={actionRef} request={async (params) => { const result = await crawlerApi.batches.list<Batch>({ ...params, page: params.current, page_size: params.pageSize }); return { data: result.data, total: result.total, success: true }; }} /></Card>
    <Drawer open={drawer.open} title={drawer.title} width={860} onClose={() => setDrawer({ ...drawer, open: false })}>
      <Table<Item> rowKey="id" size="small" pagination={{ pageSize: 20 }} dataSource={items} columns={[
        { title: '类型', dataIndex: 'entity_type', width: 100, render: (value, row) => <Tag>{row.channel_subtype || value}</Tag> },
        { title: '标题', dataIndex: 'title', ellipsis: true },
        { title: '状态', dataIndex: 'status', width: 95, render: (value) => <Tag color={value === 'collected' ? 'success' : value === 'blocked' ? 'volcano' : value === 'failed' ? 'error' : 'default'}>{value}</Tag> },
        { title: '链接', dataIndex: 'url', width: 250, ellipsis: true, render: (value) => <Typography.Link href={value} target="_blank" rel="noreferrer">{value}</Typography.Link> },
        { title: '错误', dataIndex: 'error', width: 180, ellipsis: true },
      ]} />
    </Drawer>
  </div>;
}
