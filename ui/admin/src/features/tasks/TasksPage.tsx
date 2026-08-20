import { App, Button, Card } from 'antd';
import { DownloadOutlined, PlusOutlined } from '@ant-design/icons';
import { PageHeading } from '../../components/PageHeading';
import { TaskHistoryTable, TaskSubmitForm } from '../../components/skills';

export function TasksPage() {
  const { message } = App.useApp();
  return <div className="page-stack">
    <PageHeading title="任务中心" description="查看实时、异步与定时任务的统一状态，失败任务可重试，运行中任务可取消。" actions={<>
      <Button icon={<DownloadOutlined />} onClick={() => message.success('任务导出已开始')}>导出</Button>
      <TaskSubmitForm skillId="product-intelligence" taskType="collect_product" title="手动创建任务" schema={{ properties: { tenant_id: { title: '租户 ID' }, url: { title: '目标链接' }, platform: { title: '平台', enum: ['amazon', 'ebay'] } }, required: ['tenant_id', 'url', 'platform'] }} triggerLabel="新建任务" />
      <Button icon={<PlusOutlined />} onClick={() => message.info('请从业务页面选择对应任务类型')}>更多任务</Button>
    </>} />
    <Card className="surface-card table-card"><TaskHistoryTable /></Card>
  </div>;
}
