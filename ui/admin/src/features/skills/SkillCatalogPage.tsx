import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Empty, Input, Segmented, Skeleton, Space, Tag, Typography } from 'antd';
import { ApiOutlined, BookOutlined, SearchOutlined } from '@ant-design/icons';
import { skillsApi } from '../../api/client';
import type { SkillInfo } from '../../api/types';
import { PageHeading } from '../../components/PageHeading';
import { SkillInfoPanel, SkillTriggerButton } from '../../components/skills';
import { SkillGlyph } from '../../components/skills/SkillGlyph';

const quickRuns: Record<string, { action: string; params: Record<string, unknown> }> = {
  'product-intelligence': { action: 'collect_product', params: { tenant_id: 'demo', platform: 'amazon', url: 'https://www.amazon.com/dp/TEST000001', ownership: 'competitor', dry_run: true } },
  'official-data-sync': { action: 'validate_connection', params: { tenant_id: 'demo', connection_id: 'demo-mock-facebook', resources: ['content'], dry_run: true } },
  'content-publishing': { action: 'publish_content', params: { tenant_id: 'demo', platform: 'facebook', content: 'CommercePilot 发布演练内容', dry_run: true, preview_request: true } },
  'support-assistant': { action: 'ingest_channel_message', params: { tenant_id: 'demo', channel: 'chatwoot', external_event_id: 'ui-dry-run', event: { type: 'message_created', content: '演练消息' }, dry_run: true } },
};

export function SkillCatalogPage() {
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState('all');
  const [selected, setSelected] = useState<string | null>(null);
  const query = useQuery({ queryKey: ['skills'], queryFn: skillsApi.list });
  const skills = useMemo(() => (query.data || []).filter((skill) => (mode === 'all' || skill.execution_modes.includes(mode)) && `${skill.name} ${skill.id} ${skill.description}`.toLowerCase().includes(search.toLowerCase())), [query.data, search, mode]);
  return <div className="page-stack">
    <PageHeading title="Skills 能力目录" description="浏览项目内全部 AI 与自动化能力，查看合同、管理表和执行模式，并进行安全演练。" actions={<Button icon={<ApiOutlined />} onClick={() => query.refetch()}>重新发现</Button>} />
    <Card className="surface-card toolbar-card"><Space wrap style={{ justifyContent: 'space-between', width: '100%' }}><Input prefix={<SearchOutlined />} value={search} onChange={(event) => setSearch(event.target.value)} allowClear placeholder="搜索 Skill" style={{ width: 320 }} /><Segmented value={mode} onChange={(value) => setMode(String(value))} options={[{ label: '全部', value: 'all' }, { label: '实时', value: 'realtime' }, { label: '异步', value: 'async' }, { label: '定时', value: 'scheduled' }]} /></Space></Card>
    {query.isLoading ? <div className="skill-grid">{Array.from({ length: 4 }).map((_, index) => <Card key={index}><Skeleton active /></Card>)}</div> : skills.length === 0 ? <Empty description="没有符合条件的 Skill" /> : <div className="skill-grid">{skills.map((skill: SkillInfo) => {
      const run = quickRuns[skill.id];
      return <div className="skill-card" key={skill.id}><div className="skill-card__head"><div className="skill-card__identity"><SkillGlyph skillId={skill.id} /><span><div className="skill-card__name">{skill.name}</div><div className="skill-card__id">{skill.id}</div></span></div><Tag color={skill.status === 'active' ? 'success' : 'default'}>{skill.status}</Tag></div><p className="skill-card__description">{skill.description}</p><div className="skill-card__meta">{skill.execution_modes.map((item) => <Tag key={item} color={item === 'realtime' ? 'blue' : item === 'scheduled' ? 'purple' : 'orange'}>{item}</Tag>)}{skill.tables.slice(0, 3).map((table) => <Tag key={table}>{table}</Tag>)}</div><div className="skill-card__footer"><Typography.Text type="secondary">{skill.actions.length} 个操作 · v{skill.version}</Typography.Text><Space><Button icon={<BookOutlined />} onClick={() => setSelected(skill.id)}>文档</Button>{run ? <SkillTriggerButton skillId={skill.id} actionName={run.action} params={run.params} label="演练" confirmText="将以 dry-run 模式执行，不会产生外部发布或同步。" /> : null}</Space></div></div>;
    })}</div>}
    <SkillInfoPanel skillId={selected} onClose={() => setSelected(null)} />
  </div>;
}
