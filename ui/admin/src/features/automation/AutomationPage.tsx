import { useRef, useState } from 'react';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { ProFormSelect, ProFormTextArea } from '@ant-design/pro-components';
import { App, Button, Card, Popconfirm, Space, Tag } from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined, SendOutlined } from '@ant-design/icons';
import { dataApi } from '../../api/client';
import { DataTable } from '../../components/DataTable';
import { FormModal } from '../../components/FormModal';
import { PageHeading } from '../../components/PageHeading';
import { SkillTriggerButton, TaskSubmitForm } from '../../components/skills';

type PublishRow = Record<string, unknown> & { id: string; platform: string; content: string; status: string; scheduled_at?: string; published_at?: string; updated_at?: string };

export function AutomationPage() {
  const actionRef = useRef<ActionType | undefined>(undefined);
  const { message } = App.useApp();
  const [editing, setEditing] = useState<PublishRow | null>(null);
  const reload = () => actionRef.current?.reload();
  const columns: ProColumns<PublishRow>[] = [
    { title: '内容', dataIndex: 'content', ellipsis: true, width: 360 },
    { title: '平台', dataIndex: 'platform', width: 130, valueType: 'select', valueEnum: { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', tiktok: 'TikTok' }, render: (_, row) => <Tag>{row.platform}</Tag> },
    { title: '状态', dataIndex: 'status', width: 120, valueType: 'select', valueEnum: { draft: '草稿', scheduled: '已排期', published: '已发布', failed: '失败' }, render: (_, row) => <Tag color={row.status === 'published' ? 'success' : row.status === 'failed' ? 'error' : row.status === 'scheduled' ? 'processing' : 'default'}>{row.status}</Tag> },
    { title: '计划时间', dataIndex: 'scheduled_at', valueType: 'dateTime', width: 170, search: false },
    { title: '更新时间', dataIndex: 'updated_at', valueType: 'dateTime', width: 170, search: false },
    { title: '操作', valueType: 'option', fixed: 'right', width: 260, render: (_, row) => <Space size={2}>
      <SkillTriggerButton type="link" skillId="content-publishing" actionName="review_content" params={{ tenant_id: 'demo', platform: row.platform, content: row.content, objective: 'conversion' }} label="AI 审核" />
      <SkillTriggerButton type="link" skillId="content-publishing" actionName="publish_content" params={{ tenant_id: 'demo', platform: row.platform, content: row.content, dry_run: true, preview_request: true }} label="发布演练" icon={<SendOutlined />} />
      <Button type="link" size="small" icon={<EditOutlined />} onClick={() => setEditing(row)}>编辑</Button>
      <Popconfirm title="删除该发布任务？" onConfirm={async () => { await dataApi.remove('publish_jobs', row.id); message.success('已删除'); reload(); }}><Button type="link" danger size="small" icon={<DeleteOutlined />} /></Popconfirm>
    </Space> },
  ];
  const fields = <><ProFormSelect name="platform" label="发布平台" rules={[{ required: true }]} options={['instagram', 'facebook', 'linkedin', 'tiktok'].map((value) => ({ label: value, value }))} /><ProFormTextArea name="content" label="发布内容" fieldProps={{ autoSize: { minRows: 5, maxRows: 10 }, showCount: true, maxLength: 2200 }} rules={[{ required: true }]} /></>;
  return <div className="page-stack">
    <PageHeading title="内容自动化" description="统一完成内容审核、发布演练、正式发布和定时排期；真实发布默认关闭。" actions={<>
      <TaskSubmitForm skillId="content-publishing" taskType="schedule_publish" title="创建定时发布任务" mode="scheduled" schema={{ properties: { tenant_id: { title: '租户 ID' }, platform: { title: '平台', enum: ['instagram', 'facebook', 'linkedin'] }, content: { title: '内容' } }, required: ['tenant_id', 'platform', 'content'] }} triggerLabel="定时发布" onSubmit={reload} />
      <FormModal title="新建内容" trigger={<Button type="primary" icon={<PlusOutlined />}>新建内容</Button>} onFinish={async (values) => { await dataApi.create('publish_jobs', { ...values, tenant_id: 'demo', status: 'draft', dry_run: true }); message.success('草稿已创建'); reload(); return true; }}>{fields}</FormModal>
    </>} />
    <Card className="surface-card table-card"><DataTable<PublishRow> rowKey="id" columns={columns} actionRef={actionRef} request={async (params) => { const result = await dataApi.list<PublishRow>('publish_jobs', { ...params, page: params.current, page_size: params.pageSize }); return { data: result.data, total: result.total, success: true }; }} toolBarRender={() => [<Button key="batch" onClick={() => message.info('请选择内容后执行批量排期')}>批量操作</Button>, <Button key="export" onClick={() => message.success('导出任务已创建')}>导出</Button>]} /></Card>
    <FormModal title="编辑发布内容" open={Boolean(editing)} onOpenChange={(open) => { if (!open) setEditing(null); }} initialValues={editing || undefined} onFinish={async (values) => { if (!editing) return false; await dataApi.update('publish_jobs', editing.id, values); message.success('已更新'); setEditing(null); reload(); return true; }}>{fields}</FormModal>
  </div>;
}
