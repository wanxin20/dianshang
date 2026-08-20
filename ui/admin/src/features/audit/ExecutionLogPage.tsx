import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { Button, Card, Descriptions, Drawer, Space, Tag } from 'antd';
import { DollarOutlined, DownloadOutlined, FieldTimeOutlined, ReloadOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { logsApi } from '../../api/client';
import type { LogEntry } from '../../api/types';
import { DataTable } from '../../components/DataTable';
import { PageHeading } from '../../components/PageHeading';
import { SummaryCard } from '../../components/SummaryCard';

export function ExecutionLogPage() {
  const actionRef = useRef<ActionType | undefined>(undefined);
  const [selected, setSelected] = useState<LogEntry | null>(null);
  const stats = useQuery({ queryKey: ['log-stats'], queryFn: logsApi.stats, refetchInterval: 10_000 });
  const columns: ProColumns<LogEntry>[] = [
    { title: '执行 ID', dataIndex: 'execution_id', width: 190, copyable: true, ellipsis: true },
    { title: 'Skill', dataIndex: 'skill_id', width: 190 },
    { title: '来源', dataIndex: 'trigger_source', width: 100, valueType: 'select', valueEnum: { api: 'API', ui: 'UI', scheduler: '调度', cli: 'CLI' } },
    { title: '状态', dataIndex: 'status', width: 110, valueType: 'select', valueEnum: { started: '运行中', completed: '成功', failed: '失败' }, render: (_, row) => <Tag color={row.status === 'completed' ? 'success' : row.status === 'failed' ? 'error' : 'processing'}>{row.status}</Tag> },
    { title: '耗时', dataIndex: 'duration_ms', width: 105, search: false, sorter: true, render: (_, row) => row.duration_ms == null ? '-' : `${row.duration_ms} ms` },
    { title: '费用', dataIndex: 'cost_usd', width: 100, search: false, render: (_, row) => row.cost_usd ? `$${Number(row.cost_usd).toFixed(4)}` : '-' },
    { title: 'CLI', dataIndex: 'cli_name', width: 90, search: false },
    { title: '开始时间', dataIndex: 'started_at', valueType: 'dateTime', width: 170, search: false },
    { title: '操作', valueType: 'option', fixed: 'right', width: 80, render: (_, row) => <Button type="link" onClick={() => setSelected(row)}>详情</Button> },
  ];
  const values = stats.data || {};
  return <div className="page-stack">
    <PageHeading title="执行审计" description="追踪每一次 Skill 执行的参数、结果、耗时、CLI 与费用，日志默认不可变。" actions={<Space><Button icon={<DownloadOutlined />}>导出</Button><Button icon={<ReloadOutlined />} onClick={() => { stats.refetch(); actionRef.current?.reload(); }}>刷新</Button></Space>} />
    <div className="metric-grid">
      <SummaryCard title="总执行次数" value={Number(values.total || 0).toLocaleString()} foot="全部时间" icon={<ThunderboltOutlined />} />
      <SummaryCard title="成功率" value={`${Number(values.success_rate || 0).toFixed(1)}%`} foot="终态执行" icon={<ReloadOutlined />} color="#16A34A" soft="#EAF8EE" />
      <SummaryCard title="平均耗时" value={`${Number(values.avg_duration_ms || 0).toFixed(0)} ms`} foot="最近样本" icon={<FieldTimeOutlined />} color="#1677FF" soft="#EAF3FF" />
      <SummaryCard title="累计费用" value={`$${Number(values.total_cost_usd || 0).toFixed(3)}`} foot="CLI 可计费执行" icon={<DollarOutlined />} color="#8B5CF6" soft="#F2EDFF" />
    </div>
    <Card className="surface-card table-card"><DataTable<LogEntry> rowKey="id" columns={columns} actionRef={actionRef} request={async (params) => { const result = await logsApi.list({ ...params, page: params.current, page_size: params.pageSize }); return { data: result.data, total: result.total, success: true }; }} /></Card>
    <Drawer width={650} title="执行详情" open={Boolean(selected)} onClose={() => setSelected(null)}>{selected ? <Space direction="vertical" size={18} style={{ width: '100%' }}><Descriptions bordered column={1} size="small" items={[{ key: 'id', label: '执行 ID', children: selected.execution_id }, { key: 'skill', label: 'Skill', children: selected.skill_id }, { key: 'status', label: '状态', children: selected.status }, { key: 'source', label: '来源', children: selected.trigger_source }, { key: 'duration', label: '耗时', children: `${selected.duration_ms || 0} ms` }, { key: 'cost', label: '费用', children: `$${selected.cost_usd || 0}` }]} /><div><b>参数</b><pre className="json-preview">{JSON.stringify(selected.params || {}, null, 2)}</pre></div><div><b>结果 / 错误</b><pre className="json-preview">{selected.error || JSON.stringify(selected.result || {}, null, 2)}</pre></div></Space> : null}</Drawer>
  </div>;
}
