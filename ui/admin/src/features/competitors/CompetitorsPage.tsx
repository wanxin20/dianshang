import { useRef } from 'react';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { ProFormDigit, ProFormSelect, ProFormText } from '@ant-design/pro-components';
import { Alert, App, Button, Card, Popconfirm, Space, Tabs, Tag } from 'antd';
import { CloudDownloadOutlined, DeleteOutlined, PlusOutlined, RadarChartOutlined, RobotOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { crawlerApi, intelligenceApi } from '../../api/client';
import { DataTable } from '../../components/DataTable';
import { FormModal } from '../../components/FormModal';
import { PageHeading } from '../../components/PageHeading';
import { SkillTriggerButton } from '../../components/skills';

type CompetitorRow = Record<string, unknown> & {
  record_id: string; platform: string; marketplace: string; entity_id: string; product_name: string; brand?: string;
  category_l3?: string; data_source_type: string; confidence: number; data_quality_status: string; updated_at?: string;
};

type MarketSnapshot = Record<string, unknown> & {
  record_id: string; entity_id: string; platform: string; marketplace: string; snapshot_type: string; snapshot_at: string;
  rating_avg?: number; review_count?: number; market_position?: string; threat_level?: string; confidence: number; data_quality_status: string;
};

const platforms = ['amazon', 'facebook', 'ebay', 'instagram', 'walmart', 'tiktok', 'aliexpress', 'google', 'shopify', 'youtube']
  .map((value) => ({ label: value, value }));
const qualityColor: Record<string, string> = { valid: 'success', partial: 'warning', suspect: 'error', missing: 'default', conflict: 'error' };
const threatColor: Record<string, string> = { low: 'default', medium: 'blue', high: 'orange', critical: 'red' };

export function CompetitorsPage() {
  const productsRef = useRef<ActionType | undefined>(undefined);
  const snapshotsRef = useRef<ActionType | undefined>(undefined);
  const { message } = App.useApp();

  const productColumns: ProColumns<CompetitorRow>[] = [
    { title: '竞品', dataIndex: 'product_name', width: 260, ellipsis: true },
    { title: '品牌', dataIndex: 'brand', width: 130, search: false },
    { title: '平台', dataIndex: 'platform', width: 120, valueType: 'select', valueEnum: Object.fromEntries(platforms.map((item) => [item.value, item.label])), render: (_, row) => <Tag>{row.platform}</Tag> },
    { title: '站点', dataIndex: 'marketplace', width: 90 },
    { title: '实体 ID', dataIndex: 'entity_id', width: 150, search: false, ellipsis: true },
    { title: '类目', dataIndex: 'category_l3', width: 130, search: false },
    { title: '来源', dataIndex: 'data_source_type', width: 110, search: false },
    { title: '置信度', dataIndex: 'confidence', width: 90, search: false, render: (_, row) => `${Math.round(Number(row.confidence) * 100)}%` },
    { title: '质量', dataIndex: 'data_quality_status', width: 90, search: false, render: (_, row) => <Tag color={qualityColor[row.data_quality_status]}>{row.data_quality_status}</Tag> },
    { title: '操作', valueType: 'option', width: 200, fixed: 'right', render: (_, row) => <Space size={2}>
      <SkillTriggerButton type="link" skillId="product-intelligence" actionName="analyze_portfolio" params={{ tenant_id: 'demo', analysis_type: 'competitor', platforms: [row.platform], competitor_ids: [row.entity_id] }} label="分析" icon={<RobotOutlined />} />
      <Popconfirm title="移除该竞品？" onConfirm={async () => { await intelligenceApi.products.remove(row.record_id); message.success('竞品已移除'); productsRef.current?.reload(); }}>
        <Button danger type="link" icon={<DeleteOutlined />} />
      </Popconfirm>
    </Space> },
  ];

  const snapshotColumns: ProColumns<MarketSnapshot>[] = [
    { title: '实体 ID', dataIndex: 'entity_id', width: 150 },
    { title: '平台/站点', search: false, width: 150, render: (_, row) => `${row.platform} · ${row.marketplace}` },
    { title: '快照类型', dataIndex: 'snapshot_type', width: 170, valueType: 'select', valueEnum: { competitor_listing: 'Listing', competitor_price: '价格', competitor_visual: '视觉', competitor_review: '评论', competitor_market: '市场', competitor_platform_kv: '平台扩展' } },
    { title: '评分', dataIndex: 'rating_avg', width: 90, search: false },
    { title: '评论数', dataIndex: 'review_count', width: 100, search: false },
    { title: '市场位置', dataIndex: 'market_position', width: 130, search: false },
    { title: '威胁等级', dataIndex: 'threat_level', width: 110, search: false, render: (_, row) => row.threat_level ? <Tag color={threatColor[row.threat_level]}>{row.threat_level}</Tag> : '-' },
    { title: '置信度', dataIndex: 'confidence', width: 90, search: false, render: (_, row) => `${Math.round(Number(row.confidence) * 100)}%` },
    { title: '质量', dataIndex: 'data_quality_status', width: 90, search: false, render: (_, row) => <Tag color={qualityColor[row.data_quality_status]}>{row.data_quality_status}</Tag> },
    { title: '快照时间', dataIndex: 'snapshot_at', valueType: 'dateTime', width: 170, search: false },
  ];

  return <div className="page-stack">
    <PageHeading title="竞品监控" description="只记录可观察或明确估计的竞品证据；真实 CTR、CVR、ROAS 不可得时不会伪造。" actions={<Space>
      <FormModal title="采集公开竞品页" trigger={<Button type="primary" icon={<CloudDownloadOutlined />}>采集公开页面</Button>} onFinish={async (values) => {
        await crawlerApi.collect({
          tenant_id: 'demo', url: values.url, ownership: 'competitor', platform: values.platform,
          marketplace: values.marketplace, source_name: values.source_name,
          access_mode: 'operator_controlled', rate_limit_per_minute: values.rate_limit_per_minute ?? 6,
        });
        message.success('竞品页面已采集并生成快照'); productsRef.current?.reload(); snapshotsRef.current?.reload(); return true;
      }}>
        <Alert showIcon type="info" message="按公开页面执行技术检查" description="系统会校验 HTTPS、目标域名、robots 和错误页；不会自动登录、读取浏览器 Cookie、处理验证码或绕过阻断。" style={{ marginBottom: 16 }} />
        <ProFormText name="url" label="商品页 URL" rules={[{ required: true, type: 'url' }]} />
        <ProFormText name="source_name" label="采集源名称" rules={[{ required: true }]} />
        <ProFormSelect name="platform" label="渠道" initialValue="walmart" rules={[{ required: true }]} options={platforms} />
        <ProFormText name="marketplace" label="国家/市场" initialValue="US" rules={[{ required: true }]} />
        <ProFormDigit name="rate_limit_per_minute" label="每分钟最大请求数" initialValue={6} min={1} max={30} />
      </FormModal>
      <FormModal title="导入竞品" trigger={<Button type="primary" icon={<PlusOutlined />}>新增竞品</Button>} onFinish={async (values) => {
        await intelligenceApi.products.save({ ...values, ownership: 'competitor', data_source_type: 'observed', confidence: values.confidence ?? 0.9, data_quality_status: 'valid' });
        message.success('竞品已导入'); productsRef.current?.reload(); return true;
      }}>
        <ProFormSelect name="platform" label="平台" rules={[{ required: true }]} options={platforms} />
        <ProFormText name="marketplace" label="站点/市场" rules={[{ required: true }]} placeholder="US / UK / CN" />
        <ProFormText name="entity_id" label="平台实体 ID" rules={[{ required: true }]} />
        <ProFormText name="product_name" label="竞品名称" rules={[{ required: true }]} />
        <ProFormText name="brand" label="品牌" />
        <ProFormText name="category_l3" label="末级类目" />
        <ProFormText name="source_url" label="公开来源 URL" />
        <ProFormDigit name="confidence" label="置信度" initialValue={0.9} min={0} max={1} fieldProps={{ step: 0.05 }} />
      </FormModal>
      <FormModal title="新增竞品市场快照" trigger={<Button icon={<RadarChartOutlined />}>新增市场快照</Button>} onFinish={async (values) => {
        await intelligenceApi.snapshots.create({
          ownership: 'competitor', snapshot_type: 'competitor_market', platform: values.platform, marketplace: values.marketplace,
          entity_id: values.entity_id, snapshot_at: values.snapshot_at || dayjs().toISOString(),
          data: { rating_avg: values.rating_avg, review_count: values.review_count, market_position: values.market_position, threat_level: values.threat_level },
          data_source_type: 'observed', confidence: values.confidence ?? 0.9, data_quality_status: 'valid',
        });
        message.success('市场快照已保存'); snapshotsRef.current?.reload(); return true;
      }}>
        <ProFormSelect name="platform" label="平台" rules={[{ required: true }]} options={platforms} />
        <ProFormText name="marketplace" label="站点/市场" rules={[{ required: true }]} />
        <ProFormText name="entity_id" label="平台实体 ID" rules={[{ required: true }]} />
        <ProFormDigit name="rating_avg" label="平均评分" min={0} max={5} fieldProps={{ step: 0.1 }} />
        <ProFormDigit name="review_count" label="评论数" min={0} />
        <ProFormText name="market_position" label="市场位置" />
        <ProFormSelect name="threat_level" label="威胁等级" options={['low', 'medium', 'high', 'critical'].map((value) => ({ label: value, value }))} />
        <ProFormDigit name="confidence" label="置信度" initialValue={0.9} min={0} max={1} fieldProps={{ step: 0.05 }} />
      </FormModal>
    </Space>} />
    <Card className="surface-card table-card">
      <Tabs items={[
        { key: 'products', label: '竞品主数据', children: <DataTable<CompetitorRow> rowKey="record_id" columns={productColumns} actionRef={productsRef} request={async (params) => { const result = await intelligenceApi.products.list<CompetitorRow>({ ...params, ownership: 'competitor', page: params.current, page_size: params.pageSize }); return { data: result.data, total: result.total, success: true }; }} /> },
        { key: 'snapshots', label: '公开指标快照', children: <DataTable<MarketSnapshot> rowKey="record_id" columns={snapshotColumns} actionRef={snapshotsRef} request={async (params) => { const result = await intelligenceApi.snapshots.list<MarketSnapshot>({ ...params, ownership: 'competitor', page: params.current, page_size: params.pageSize }); return { data: result.data, total: result.total, success: true }; }} /> },
      ]} />
    </Card>
  </div>;
}
