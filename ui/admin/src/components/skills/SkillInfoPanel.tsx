import { useQuery } from '@tanstack/react-query';
import { Descriptions, Drawer, Empty, Space, Tabs, Tag, Typography } from 'antd';
import { skillsApi } from '../../api/client';
import { LoadingSpinner } from '../LoadingSpinner';

export function SkillInfoPanel({ skillId, onClose }: { skillId: string | null; onClose: () => void }) {
  const query = useQuery({ queryKey: ['skill', skillId], queryFn: () => skillsApi.get(skillId!), enabled: Boolean(skillId) });
  const skill = query.data;
  return (
    <Drawer width={620} open={Boolean(skillId)} onClose={onClose} title={skill?.name || 'Skill 详情'}>
      {query.isLoading ? <LoadingSpinner /> : !skill ? <Empty description="无法获取 Skill 信息" /> : (
        <Tabs items={[
          { key: 'overview', label: '概览', children: <Space direction="vertical" size={18} style={{ width: '100%' }}>
            <Typography.Paragraph style={{ fontSize: 14, lineHeight: 1.8 }}>{skill.description}</Typography.Paragraph>
            <Descriptions column={1} size="small" bordered items={[
              { key: 'id', label: '标识', children: <Typography.Text code>{skill.id}</Typography.Text> },
              { key: 'version', label: '版本', children: skill.version },
              { key: 'status', label: '状态', children: <Tag color="success">{skill.status}</Tag> },
              { key: 'tables', label: '业务表', children: skill.tables.join('、') || '只读/全局' },
            ]} />
            <div>{skill.execution_modes.map((mode) => <Tag key={mode} color={mode === 'realtime' ? 'blue' : mode === 'scheduled' ? 'purple' : 'orange'}>{mode}</Tag>)}</div>
          </Space> },
          { key: 'actions', label: `操作 (${skill.actions.length})`, children: <Space direction="vertical" style={{ width: '100%' }}>{skill.actions.map((action) => <div key={action.name} className="skill-card"><b>{action.label || action.name}</b><Typography.Paragraph type="secondary" style={{ margin: '8px 0' }}>{action.description || '暂无说明'}</Typography.Paragraph><Tag>{action.mode}</Tag><Tag color="gold">{action.execution_engine || 'cli'}</Tag></div>)}</Space> },
          { key: 'schema', label: '合同', children: <pre className="json-preview">{JSON.stringify(skill.actions, null, 2)}</pre> },
        ]} />
      )}
    </Drawer>
  );
}
