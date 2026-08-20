import { useRef, useState } from 'react';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { ProFormDigit, ProFormSelect, ProFormText } from '@ant-design/pro-components';
import { App, Button, Card, Popconfirm, Space, Tag } from 'antd';
import { DeleteOutlined, DownloadOutlined, EditOutlined, PlusOutlined, RobotOutlined } from '@ant-design/icons';
import { intelligenceApi } from '../../api/client';
import { DataTable } from '../../components/DataTable';
import { FormModal } from '../../components/FormModal';
import { PageHeading } from '../../components/PageHeading';
import { SkillTriggerButton } from '../../components/skills';

type ProductRow = Record<string, unknown> & {
  record_id: string;
  ownership: 'owned';
  platform: string;
  marketplace: string;
  entity_id: string;
  internal_sku?: string;
  product_name: string;
  brand?: string;
  category_l3?: string;
  currency?: string;
  cost_of_goods?: number;
  data_source_type: string;
  confidence: number;
  data_quality_status: string;
  updated_at?: string;
};

const platformOptions = ['amazon', 'tiktok_shop', 'tiktok_live', 'shopify', 'meta', 'douyin', 'taobao', 'tmall', 'jd', 'other']
  .map((value) => ({ label: value, value }));

const qualityColor: Record<string, string> = { valid: 'success', partial: 'warning', suspect: 'error', missing: 'default', conflict: 'error' };

export function ProductsPage() {
  const actionRef = useRef<ActionType | undefined>(undefined);
  const { message } = App.useApp();
  const [editing, setEditing] = useState<ProductRow | null>(null);
  const reload = () => actionRef.current?.reload();

  const saveProduct = async (values: Record<string, unknown>) => {
    await intelligenceApi.products.save({
      ...values,
      record_id: editing?.record_id,
      ownership: 'owned',
      data_source_type: values.data_source_type || 'manual',
      confidence: values.confidence ?? 1,
      data_quality_status: values.data_quality_status || 'valid',
    });
    message.success(editing ? '自营商品已更新' : '自营商品已导入');
    setEditing(null);
    reload();
    return true;
  };

  const columns: ProColumns<ProductRow>[] = [
    { title: '商品', dataIndex: 'product_name', ellipsis: true, width: 260 },
    { title: '内部 SKU', dataIndex: 'internal_sku', width: 130 },
    { title: '平台', dataIndex: 'platform', width: 120, valueType: 'select', valueEnum: Object.fromEntries(platformOptions.map((item) => [item.value, item.label])), render: (_, row) => <Tag>{row.platform}</Tag> },
    { title: '站点', dataIndex: 'marketplace', width: 90 },
    { title: '品牌', dataIndex: 'brand', width: 130, search: false },
    { title: '末级类目', dataIndex: 'category_l3', width: 130, search: false },
    { title: '数据来源', dataIndex: 'data_source_type', width: 120, search: false, render: (_, row) => <Tag color={row.data_source_type === 'owned_api' ? 'blue' : 'default'}>{row.data_source_type}</Tag> },
    { title: '置信度', dataIndex: 'confidence', width: 90, search: false, render: (_, row) => `${Math.round(Number(row.confidence || 0) * 100)}%` },
    { title: '质量', dataIndex: 'data_quality_status', width: 90, search: false, render: (_, row) => <Tag color={qualityColor[row.data_quality_status]}>{row.data_quality_status}</Tag> },
    { title: '更新时间', dataIndex: 'updated_at', valueType: 'dateTime', width: 170, search: false },
    { title: '操作', valueType: 'option', fixed: 'right', width: 220, render: (_, row) => <Space size={2}>
      <SkillTriggerButton
        type="link"
        skillId="product-intelligence"
        actionName="analyze_portfolio"
        params={{ tenant_id: 'demo', analysis_type: 'owned', platforms: [row.platform], entity_ids: [row.entity_id] }}
        label="AI 分析"
        icon={<RobotOutlined />}
      />
      <Button type="link" size="small" icon={<EditOutlined />} onClick={() => setEditing(row)}>编辑</Button>
      <Popconfirm title="删除该自营商品？" description="情报主数据删除后无法恢复。" onConfirm={async () => { await intelligenceApi.products.remove(row.record_id); message.success('商品已删除'); reload(); }}>
        <Button type="link" size="small" danger icon={<DeleteOutlined />} />
      </Popconfirm>
    </Space> },
  ];

  const exportData = async () => {
    const result = await intelligenceApi.products.list<ProductRow>({ ownership: 'owned', page: 1, page_size: 1000 });
    const csv = ['record_id,internal_sku,product_name,platform,marketplace,brand,data_quality_status', ...result.data.map((row) => [row.record_id, row.internal_sku || '', JSON.stringify(row.product_name), row.platform, row.marketplace, row.brand || '', row.data_quality_status].join(','))].join('\n');
    const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'owned-products-v1.0.csv';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const productForm = <>
    <ProFormSelect name="platform" label="平台" rules={[{ required: true }]} options={platformOptions} />
    <ProFormText name="marketplace" label="站点/市场" rules={[{ required: true }]} placeholder="US / UK / CN" />
    <ProFormText name="entity_id" label="平台实体 ID" rules={[{ required: true }]} />
    <ProFormText name="internal_sku" label="内部 SKU" />
    <ProFormText name="product_name" label="商品名称" rules={[{ required: true }]} />
    <ProFormText name="listing_title" label="Listing 标题" />
    <ProFormText name="brand" label="品牌" />
    <ProFormText name="category_l3" label="末级类目" />
    <ProFormText name="currency" label="币种" placeholder="USD" />
    <ProFormDigit name="cost_of_goods" label="商品成本" min={0} fieldProps={{ precision: 2 }} />
    <ProFormSelect name="data_source_type" label="数据来源" initialValue="manual" options={['owned_api', 'manual'].map((value) => ({ label: value, value }))} />
    <ProFormDigit name="confidence" label="置信度" initialValue={1} min={0} max={1} fieldProps={{ step: 0.05 }} />
    <ProFormSelect name="data_quality_status" label="数据质量" initialValue="valid" options={['valid', 'partial', 'suspect', 'missing', 'conflict'].map((value) => ({ label: value, value }))} />
  </>;

  return <div className="page-stack">
    <PageHeading title="自营商品" description="按 ecommerce_intelligence.v1.0 管理自营商品主数据、来源、置信度与质量状态。" actions={
      <FormModal title="导入自营商品" trigger={<Button type="primary" icon={<PlusOutlined />}>新增自营商品</Button>} onFinish={saveProduct}>{productForm}</FormModal>
    } />
    <Card className="surface-card table-card">
      <DataTable<ProductRow>
        rowKey="record_id"
        columns={columns}
        actionRef={actionRef}
        request={async (params) => {
          const result = await intelligenceApi.products.list<ProductRow>({ ...params, ownership: 'owned', page: params.current, page_size: params.pageSize });
          return { data: result.data, total: result.total, success: true };
        }}
        toolBarRender={() => [<Button key="export" icon={<DownloadOutlined />} onClick={exportData}>导出数据合同</Button>]}
      />
    </Card>
    <FormModal title="编辑自营商品" open={Boolean(editing)} onOpenChange={(open) => { if (!open) setEditing(null); }} initialValues={editing || undefined} onFinish={saveProduct}>
      {productForm}
    </FormModal>
  </div>;
}
