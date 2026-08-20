import { useEffect, useRef, useState } from 'react';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { ProFormDigit, ProFormSelect, ProFormText } from '@ant-design/pro-components';
import { App, Button, Card, Popconfirm, Space, Tag, Typography } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { crawlerApi } from '../../api/client';
import { ChannelGlyph } from '../../components/ChannelGlyph';
import { DataTable } from '../../components/DataTable';
import { FormModal } from '../../components/FormModal';
import { PageHeading } from '../../components/PageHeading';

type Channel = { id: string; label: string; entity_types: string[]; live_mode: string };
type CrawlSourceRow = Record<string, unknown> & {
  id: string; name: string; domain: string; platform: string; marketplace: string; entry_url?: string;
  brand_scope?: string; access_mode: string; entity_types: string[]; enabled: boolean; collector_engine?: string;
  discovery_limit: number; rate_limit_per_minute: number; last_status: string; last_collected_at?: string; last_error?: string;
};

const fallbackChannels: Channel[] = [
  ['amazon', 'Amazon', ['product']], ['facebook', 'Facebook', ['page', 'post', 'video']], ['ebay', 'eBay', ['product']],
  ['instagram', 'Instagram', ['profile', 'post', 'video']], ['walmart', 'Walmart', ['product']],
  ['tiktok', 'TikTok', ['product', 'profile', 'video']], ['aliexpress', 'AliExpress', ['product']],
  ['google', 'Google', ['search_result']], ['shopify', 'Shopify 独立站', ['product']], ['youtube', 'YouTube', ['profile', 'video']],
].map(([id, label, entity_types]) => ({ id: id as string, label: label as string, entity_types: entity_types as string[], live_mode: 'public_page' }));
const statusColor: Record<string, string> = { configured: 'blue', running: 'processing', completed: 'success', failed: 'error', disabled: 'default' };

export function ConnectionsPage() {
  const actionRef = useRef<ActionType | undefined>(undefined);
  const { message } = App.useApp();
  const [channels, setChannels] = useState<Channel[]>(fallbackChannels);
  useEffect(() => { crawlerApi.channels<Channel>().then((result) => setChannels(result.data)).catch(() => undefined); }, []);
  const reload = () => actionRef.current?.reload();
  const channelOptions = channels.map((item) => ({ label: item.label, value: item.id }));
  const columns: ProColumns<CrawlSourceRow>[] = [
    { title: '渠道与入口', dataIndex: 'name', width: 300, render: (_, row) => <Space><ChannelGlyph channel={row.platform} /><span><b>{row.name}</b><div className="channel-meta">{row.entry_url || row.domain}</div></span></Space> },
    { title: '品牌', dataIndex: 'brand_scope', width: 120, render: (_, row) => row.brand_scope || '未限定' },
    { title: '市场', dataIndex: 'marketplace', width: 80 },
    { title: '发现对象', dataIndex: 'entity_types', width: 190, search: false, render: (_, row) => <Space size={[4, 4]} wrap>{(row.entity_types || []).map((value) => <Tag key={value}>{value}</Tag>)}</Space> },
    { title: '运行上限', dataIndex: 'discovery_limit', width: 95, search: false, render: (_, row) => `${row.discovery_limit} 条/批` },
    { title: '引擎', dataIndex: 'collector_engine', width: 120, search: false, render: (_, row) => <Tag>{row.collector_engine === 'crawlee-playwright' ? '本机浏览器' : 'HTTP'}</Tag> },
    { title: '访问频率', dataIndex: 'rate_limit_per_minute', width: 95, search: false, render: (_, row) => `${row.rate_limit_per_minute} 次/分` },
    { title: '状态', dataIndex: 'last_status', width: 105, valueType: 'select', valueEnum: { configured: '已配置', running: '采集中', completed: '正常', failed: '异常', disabled: '已停用' }, render: (_, row) => <Tag color={statusColor[row.last_status]}>{row.last_status}</Tag> },
    { title: '最近采集', dataIndex: 'last_collected_at', valueType: 'dateTime', width: 170, search: false },
    { title: '操作', valueType: 'option', fixed: 'right', width: 90, render: (_, row) => <Popconfirm title="停用该渠道入口？" description="历史批次和数据会保留。" onConfirm={async () => { await crawlerApi.sources.remove(row.id); message.success('入口已停用'); reload(); }}><Button type="link" danger icon={<DeleteOutlined />}>停用</Button></Popconfirm> },
  ];
  return <div className="page-stack">
      <PageHeading title="十渠道采集目录" description="由操作员配置目标 URL、品牌、市场、批次上限与访问频率，运行结果按渠道完整留痕。" actions={<FormModal title="新增渠道入口" trigger={<Button type="primary" icon={<PlusOutlined />}>新增入口</Button>} onFinish={async (values) => { const { collector_engine, ...rest } = values; await crawlerApi.sources.save({ ...rest, access_mode: 'operator_controlled', ...(collector_engine ? { collector_engine } : {}) }); message.success('渠道入口已保存'); reload(); return true; }}>
      <ProFormText name="name" label="入口名称" rules={[{ required: true }]} placeholder="创维 Amazon 美国站" />
      <ProFormSelect name="channel" label="渠道" rules={[{ required: true }]} options={channelOptions} />
      <ProFormText name="entry_url" label="入口 URL" rules={[{ required: true, type: 'url' }]} placeholder="https://..." />
      <ProFormText name="brand_scope" label="品牌范围" initialValue="SKYWORTH" />
      <ProFormText name="marketplace" label="国家/市场" rules={[{ required: true }]} initialValue="US" />
      <ProFormDigit name="discovery_limit" label="每批最多发现" initialValue={20} min={1} max={100} />
      <ProFormDigit name="rate_limit_per_minute" label="每分钟最大请求数" initialValue={6} min={1} max={30} />
      <ProFormSelect name="collector_engine" label="采集引擎" initialValue="" options={[
        { label: '按渠道自动（Amazon/eBay/社媒/Google/速卖通走本机浏览器）', value: '' },
        { label: '本机 Edge/Chrome（复用登录态）', value: 'crawlee-playwright' },
        { label: 'HTTP / Cheerio', value: 'crawlee-cheerio' },
      ]} />
    </FormModal>} />
    <Card className="surface-card" title="渠道能力"><div className="channel-catalog">{channels.map((channel) => <div className="channel-catalog__item" key={channel.id}>
      <ChannelGlyph channel={channel.id} size={42} />
      <div><div className="channel-catalog__name">{channel.label}</div><div className="channel-catalog__meta">{channel.entity_types.join(' · ')} · {channel.live_mode === 'browser_page' ? '本机浏览器' : '公开页 HTTP'}</div></div>
    </div>)}</div></Card>
    <Card className="surface-card table-card" title={<Typography.Text strong>已配置入口</Typography.Text>}><DataTable<CrawlSourceRow> rowKey="id" columns={columns} actionRef={actionRef} request={async (params) => { const result = await crawlerApi.sources.list<CrawlSourceRow>({ ...params, page: params.current, page_size: params.pageSize }); return { data: result.data, total: result.total, success: true }; }} /></Card>
  </div>;
}
