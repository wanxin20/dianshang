import { useRef } from 'react';
import { App, Button, Popconfirm, Space, Tag } from 'antd';
import { DeleteOutlined, RedoOutlined } from '@ant-design/icons';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { DataTable } from '../DataTable';
import { tasksApi } from '../../api/client';
import type { TaskDetail } from '../../api/types';
import { TaskStatusBadge } from './TaskStatusBadge';

export function TaskHistoryTable({ skillId }: { skillId?: string }) {
  const actionRef = useRef<ActionType | undefined>(undefined);
  const { message } = App.useApp();
  const columns: ProColumns<TaskDetail>[] = [
    { title: 'ID', dataIndex: 'id', width: 78, search: false, render: (_, row) => `#${row.id}` },
    { title: '任务', dataIndex: 'title', ellipsis: true },
    { title: 'Skill', dataIndex: 'skill_id', width: 180, initialValue: skillId },
    { title: '类型', dataIndex: 'task_type', width: 160, search: false },
    { title: '状态', dataIndex: 'status', width: 110, valueType: 'select', valueEnum: { pending: '等待中', running: '执行中', completed: '已完成', failed: '失败', cancelled: '已取消' }, render: (_, row) => <TaskStatusBadge status={row.status} /> },
    { title: '优先级', dataIndex: 'priority', width: 95, search: false, render: (_, row) => <Tag color={row.priority > 1 ? 'red' : row.priority > 0 ? 'orange' : 'default'}>{row.priority > 1 ? '紧急' : row.priority > 0 ? '高' : '普通'}</Tag> },
    { title: '创建时间', dataIndex: 'created_at', valueType: 'dateTime', width: 170, search: false },
    { title: '操作', valueType: 'option', width: 130, render: (_, row) => <Space>
      <Button type="link" size="small" icon={<RedoOutlined />} disabled={row.status !== 'failed'} onClick={async () => { await tasksApi.retry(row.id); message.success('任务已重新排队'); actionRef.current?.reload(); }}>重试</Button>
      <Popconfirm title="确认取消该任务？" onConfirm={async () => { await tasksApi.cancel(row.id); message.success('任务已取消'); actionRef.current?.reload(); }}><Button type="link" danger size="small" icon={<DeleteOutlined />} disabled={!['pending', 'running'].includes(row.status)}>取消</Button></Popconfirm>
    </Space> },
  ];
  return <DataTable<TaskDetail> rowKey="id" actionRef={actionRef} columns={columns} request={async (params) => { const result = await tasksApi.list({ ...params, skill_id: skillId || params.skill_id, page: params.current, page_size: params.pageSize }); return { data: result.data, total: result.total, success: true }; }} />;
}
