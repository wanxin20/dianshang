import { Button, Tooltip } from 'antd';
import { RobotOutlined } from '@ant-design/icons';

export function CardGenerateButton({ label = 'AI 生成', loading, onClick }: { label?: string; loading?: boolean; onClick: () => void }) {
  return <Tooltip title="针对当前记录调用 AI"><Button type="link" size="small" icon={<RobotOutlined />} loading={loading} onClick={(event) => { event.stopPropagation(); onClick(); }}>{label}</Button></Tooltip>;
}
