import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { ProFormSelect, ProFormTextArea } from '@ant-design/pro-components';
import { App, Button, Card, Descriptions, Drawer, Empty, List, Progress, Space, Tabs, Tag, Typography } from 'antd';
import { EyeOutlined, RobotOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { intelligenceApi, skillsApi } from '../../api/client';
import { DataTable } from '../../components/DataTable';
import { FormModal } from '../../components/FormModal';
import { PageHeading } from '../../components/PageHeading';
import { SummaryCard } from '../../components/SummaryCard';

type ReportRow = Record<string, unknown> & {
  report_id: string; generated_at: string; analysis_type: string; executive_summary: string; overall_confidence?: number;
  data_quality_summary?: { records_used?: number; observed_ratio?: number; estimated_ratio?: number };
};

type RecommendationRow = Record<string, unknown> & {
  id: string; report_id: string; recommendation_id: string; priority: string; function: string; title: string; action: string;
  confidence: number; risk_level: string; approval_required: boolean; automation_boundary: string; status: string;
};

type ReportDetail = ReportRow & {
  evidence?: Array<{ evidence_id: string; field_name: string; value?: unknown; source_type: string; confidence: number; data_quality_status?: string }>;
  analyses: Array<{ analysis_id: string; module: string; conclusion: string; confidence: number; impact?: string }>;
  recommendations: Array<{ recommendation_id: string; priority: string; title: string; action: string; automation_boundary: string; approval_required: boolean }>;
  risks?: Array<{ risk_id: string; title: string; risk_level: string; mitigation?: string }>;
};

const priorityColor: Record<string, string> = { P0: 'red', P1: 'orange', P2: 'blue', P3: 'default' };
const riskColor: Record<string, string> = { critical: 'red', high: 'orange', medium: 'blue', low: 'default' };

export function AnalysisPage() {
  const reportsRef = useRef<ActionType | undefined>(undefined);
  const recommendationsRef = useRef<ActionType | undefined>(undefined);
  const { message } = App.useApp();
  const [selected, setSelected] = useState<ReportDetail | null>(null);
  const summaryQuery = useQuery({ queryKey: ['intelligence-summary'], queryFn: () => intelligenceApi.summary() });
  const summary = summaryQuery.data || {};

  const reportColumns: ProColumns<ReportRow>[] = [
    { title: '报告 ID', dataIndex: 'report_id', width: 190, ellipsis: true },
    { title: '分析类型', dataIndex: 'analysis_type', width: 130, valueType: 'select', valueEnum: { competitor: '竞品分析', owned: '自营分析', gap_analysis: '差距分析', market_scan: '市场扫描' } },
    { title: '执行摘要', dataIndex: 'executive_summary', ellipsis: true, width: 420, search: false },
    { title: '总体置信度', dataIndex: 'overall_confidence', width: 120, search: false, render: (_, row) => row.overall_confidence == null ? '-' : <Progress percent={Math.round(row.overall_confidence * 100)} size="small" strokeColor="#FF6A00" /> },
    { title: '使用记录', search: false, width: 100, render: (_, row) => row.data_quality_summary?.records_used ?? '-' },
    { title: '生成时间', dataIndex: 'generated_at', valueType: 'dateTime', width: 170, search: false },
    { title: '操作', valueType: 'option', width: 100, render: (_, row) => <Button type="link" icon={<EyeOutlined />} onClick={async () => { setSelected(await intelligenceApi.reports.get<ReportDetail>(row.report_id)); }}>查看</Button> },
  ];

  const recommendationColumns: ProColumns<RecommendationRow>[] = [
    { title: '优先级', dataIndex: 'priority', width: 90, valueType: 'select', valueEnum: { P0: 'P0', P1: 'P1', P2: 'P2', P3: 'P3' }, render: (_, row) => <Tag color={priorityColor[row.priority]}>{row.priority}</Tag> },
    { title: '职能', dataIndex: 'function', width: 120 },
    { title: '建议', dataIndex: 'title', width: 240, ellipsis: true },
    { title: '行动', dataIndex: 'action', width: 360, ellipsis: true, search: false },
    { title: '置信度', dataIndex: 'confidence', width: 90, search: false, render: (_, row) => `${Math.round(row.confidence * 100)}%` },
    { title: '风险', dataIndex: 'risk_level', width: 90, valueType: 'select', valueEnum: { low: '低', medium: '中', high: '高', critical: '严重' }, render: (_, row) => <Tag color={riskColor[row.risk_level]}>{row.risk_level}</Tag> },
    { title: '执行边界', dataIndex: 'automation_boundary', width: 140, valueType: 'select', valueEnum: { auto_allowed: '允许自动', human_review: '人工复核', human_required: '必须人工', prohibited: '禁止执行' } },
    { title: '审批', dataIndex: 'approval_required', width: 80, search: false, render: (_, row) => <Tag color={row.approval_required ? 'orange' : 'success'}>{row.approval_required ? '需要' : '无需'}</Tag> },
    { title: '状态', dataIndex: 'status', width: 90, valueType: 'select', valueEnum: { pending: '待处理', approved: '已批准', rejected: '已驳回', completed: '已完成' } },
  ];

  return <div className="page-stack">
    <PageHeading title="Agent 洞察" description="所有结论都绑定证据、来源和置信度；涉及价格、预算、库存等经营动作必须经过审批。" actions={
      <FormModal title="生成电商情报报告" trigger={<Button type="primary" icon={<RobotOutlined />}>生成 Agent 报告</Button>} onFinish={async (values) => {
        const execution = await skillsApi.execute('product-intelligence', {
          action: 'analyze_portfolio',
          params: { tenant_id: 'demo', analysis_type: values.analysis_type, platforms: values.platforms, question: values.question },
        });
        if (!execution.success) throw new Error(execution.error || 'Agent 分析失败');
        const envelope = execution.data as { result?: unknown } | undefined;
        if (!envelope?.result || typeof envelope.result !== 'object') throw new Error('Agent 未返回结构化报告');
        await intelligenceApi.reports.create(envelope.result as Record<string, unknown>);
        message.success('Agent 报告已校验并保存');
        reportsRef.current?.reload(); recommendationsRef.current?.reload(); summaryQuery.refetch();
        return true;
      }}>
        <ProFormSelect name="analysis_type" label="分析类型" initialValue="gap_analysis" rules={[{ required: true }]} options={[
          { label: '自营与竞品差距分析', value: 'gap_analysis' }, { label: '竞品分析', value: 'competitor' },
          { label: '自营经营分析', value: 'owned' }, { label: '市场扫描', value: 'market_scan' },
        ]} />
        <ProFormSelect name="platforms" label="平台" mode="multiple" initialValue={['amazon']} rules={[{ required: true }]} options={['amazon', 'tiktok_shop', 'shopify', 'meta', 'douyin', 'taobao', 'tmall', 'jd'].map((value) => ({ label: value, value }))} />
        <ProFormTextArea name="question" label="关注问题" placeholder="例如：找出转化与竞品视觉表达之间最值得优先验证的差距" fieldProps={{ rows: 4 }} />
      </FormModal>
    } />

    <div className="metric-grid">
      <SummaryCard title="自营商品" value={Number(summary.owned_products || 0)} foot="v1.0 主数据" icon={<SafetyCertificateOutlined />} />
      <SummaryCard title="竞品池" value={Number(summary.competitors || 0)} foot="公开证据对象" icon={<RobotOutlined />} color="#1677FF" soft="#EAF3FF" />
      <SummaryCard title="分析报告" value={Number(summary.reports || 0)} foot="严格 Schema 校验" icon={<EyeOutlined />} color="#8B5CF6" soft="#F2EDFF" />
      <SummaryCard title="待审建议" value={Number(summary.pending_recommendations || 0)} trend={Number(summary.high_risk_recommendations || 0) ? `${summary.high_risk_recommendations} 条高风险` : undefined} foot="不会自动执行" icon={<SafetyCertificateOutlined />} color="#16A34A" soft="#EAF8EE" />
    </div>

    <Card className="surface-card table-card">
      <Tabs items={[
        { key: 'reports', label: '分析报告', children: <DataTable<ReportRow> rowKey="report_id" columns={reportColumns} actionRef={reportsRef} request={async (params) => { const result = await intelligenceApi.reports.list<ReportRow>({ ...params, page: params.current, page_size: params.pageSize }); return { data: result.data, total: result.total, success: true }; }} /> },
        { key: 'recommendations', label: '建议与审批边界', children: <DataTable<RecommendationRow> rowKey="id" columns={recommendationColumns} actionRef={recommendationsRef} request={async (params) => { const result = await intelligenceApi.recommendations<RecommendationRow>({ ...params, page: params.current, page_size: params.pageSize }); return { data: result.data, total: result.total, success: true }; }} /> },
      ]} />
    </Card>

    <Drawer title={selected ? `分析报告 · ${selected.report_id}` : '分析报告'} width={720} open={Boolean(selected)} onClose={() => setSelected(null)}>
      {selected ? <Space direction="vertical" size={20} style={{ width: '100%' }}>
        <Descriptions column={2} size="small" items={[
          { key: 'type', label: '分析类型', children: selected.analysis_type },
          { key: 'confidence', label: '总体置信度', children: selected.overall_confidence == null ? '-' : `${Math.round(selected.overall_confidence * 100)}%` },
          { key: 'time', label: '生成时间', children: selected.generated_at, span: 2 },
          { key: 'summary', label: '执行摘要', children: selected.executive_summary, span: 2 },
        ]} />
        <div><Typography.Title level={5}>分析结论</Typography.Title><List dataSource={selected.analyses} locale={{ emptyText: '暂无分析结论' }} renderItem={(item) => <List.Item><List.Item.Meta title={<Space><Tag>{item.module}</Tag><Tag color={riskColor[item.impact || 'low']}>{item.impact || 'low'}</Tag></Space>} description={item.conclusion} /><span>{Math.round(item.confidence * 100)}%</span></List.Item>} /></div>
        <div><Typography.Title level={5}>建议</Typography.Title><List dataSource={selected.recommendations} locale={{ emptyText: '暂无建议' }} renderItem={(item) => <List.Item><List.Item.Meta title={<Space><Tag color={priorityColor[item.priority]}>{item.priority}</Tag>{item.title}</Space>} description={item.action} /><Tag color={item.approval_required ? 'orange' : 'success'}>{item.automation_boundary}</Tag></List.Item>} /></div>
        <div><Typography.Title level={5}>证据</Typography.Title>{selected.evidence?.length ? <List dataSource={selected.evidence} renderItem={(item) => <List.Item><List.Item.Meta title={`${item.field_name} · ${String(item.value ?? '-')}`} description={`${item.source_type} · ${item.data_quality_status || 'valid'}`} /><span>{Math.round(item.confidence * 100)}%</span></List.Item>} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无证据" />}</div>
      </Space> : null}
    </Drawer>
  </div>;
}

