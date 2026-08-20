import { useQuery } from '@tanstack/react-query';
import { Tag, Tooltip } from 'antd';
import { tasksApi } from '../../api/client';

const statusConfig = {
  pending: { color: 'default', label: '等待中' },
  running: { color: 'processing', label: '执行中' },
  completed: { color: 'success', label: '已完成' },
  failed: { color: 'error', label: '失败' },
  cancelled: { color: 'warning', label: '已取消' },
} as const;

export function TaskStatusBadge({ taskId, status }: { taskId?: number; status?: keyof typeof statusConfig }) {
  const query = useQuery({
    queryKey: ['task', taskId],
    queryFn: () => tasksApi.get(taskId!),
    enabled: Boolean(taskId && !status),
    refetchInterval: (state) => ['completed', 'failed', 'cancelled'].includes(state.state.data?.status || '') ? false : 5000,
  });
  const current = status || query.data?.status || 'pending';
  const config = statusConfig[current];
  return <Tooltip title={taskId ? `任务 #${taskId}` : undefined}><Tag color={config.color}><span className="status-dot" />{config.label}</Tag></Tooltip>;
}
