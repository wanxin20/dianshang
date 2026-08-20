import { useQuery } from '@tanstack/react-query';
import { Button, Card, Empty, Progress, Skeleton, Space, Tag } from 'antd';
import {
  ArrowRightOutlined, AuditOutlined, CloudDownloadOutlined, CustomerServiceOutlined, InboxOutlined,
  BulbOutlined, GlobalOutlined, ProductOutlined, RadarChartOutlined, ReloadOutlined, RocketOutlined, ShopOutlined, ThunderboltOutlined,
} from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import { PageHeading } from '../../components/PageHeading';
import { SummaryCard } from '../../components/SummaryCard';

interface OverviewData {
  metrics: { products: number; owned_products?: number; competitors?: number; analysis_reports?: number; pending_recommendations?: number; high_risk_recommendations?: number; connections: number; pending_tasks: number; support_today: number; product_delta?: string; sync_rate?: string; task_delta?: string; response_rate?: string };
  trend: Array<{ label: string; value: number }>;
  channels: Array<{ name: string; status: string; detail: string; progress: number }>;
  recent_tasks: Array<{ id: number; title: string; status: string; time: string }>;
}

const emptyData: OverviewData = {
  metrics: { products: 0, connections: 0, pending_tasks: 0, support_today: 0 },
  trend: [], channels: [], recent_tasks: [],
};

const quickLinks = [
  { to: '/products', icon: <ProductOutlined />, title: '自营商品', desc: '主数据与经营快照' },
  { to: '/competitors', icon: <RadarChartOutlined />, title: '竞品监控', desc: '公开证据与威胁等级' },
  { to: '/analysis', icon: <BulbOutlined />, title: 'Agent 洞察', desc: '证据化分析与审批建议' },
  { to: '/automation', icon: <RocketOutlined />, title: '内容自动化', desc: '审核、发布与排期' },
  { to: '/sync', icon: <CloudDownloadOutlined />, title: '网页采集', desc: '公开商品与价格快照' },
  { to: '/support', icon: <CustomerServiceOutlined />, title: '智能客服', desc: '知识问答与转人工' },
  { to: '/connections', icon: <GlobalOutlined />, title: '采集源', desc: '域名、许可与限速' },
  { to: '/tasks', icon: <InboxOutlined />, title: '任务中心', desc: '队列、重试与调度' },
  { to: '/skills', icon: <ThunderboltOutlined />, title: 'Skills', desc: '能力目录与执行' },
  { to: '/audit', icon: <AuditOutlined />, title: '审计日志', desc: '成本与执行追踪' },
];

export function OverviewPage() {
  const query = useQuery({ queryKey: ['overview'], queryFn: () => api.get<OverviewData>('/overview') });
  const data = query.data || emptyData;
  const max = Math.max(1, ...data.trend.map((item) => item.value));
  return (
    <div className="page-stack">
      <PageHeading title="运营总览" description="从自营经营、竞品证据、Agent 建议和执行链路查看今天的运营状态。" actions={
        <Space><Tag color="success">系统运行正常</Tag><Button icon={<ReloadOutlined />} loading={query.isFetching} onClick={() => query.refetch()}>刷新</Button></Space>
      } />

      <div className="metric-grid">
        <SummaryCard title="自营商品" value={data.metrics.owned_products ?? 0} foot="v1.0 数据合同" icon={<ProductOutlined />} />
        <SummaryCard title="竞品池" value={data.metrics.competitors ?? 0} foot="公开证据对象" icon={<RadarChartOutlined />} color="#1677FF" soft="#EAF3FF" />
        <SummaryCard title="待审建议" value={data.metrics.pending_recommendations ?? 0} trend={data.metrics.high_risk_recommendations ? `${data.metrics.high_risk_recommendations} 条高风险` : undefined} foot="不会自动执行" icon={<BulbOutlined />} color="#8B5CF6" soft="#F2EDFF" />
        <SummaryCard title="有效采集源" value={data.metrics.connections} trend={data.metrics.sync_rate} foot="来源健康率" icon={<GlobalOutlined />} color="#16A34A" soft="#EAF8EE" />
      </div>

      <div className="overview-grid">
        <Card className="surface-card" title={<span className="section-label">近 7 日运营任务</span>} extra={<Link to="/tasks">查看任务 <ArrowRightOutlined /></Link>}>
          {query.isLoading ? <Skeleton active paragraph={{ rows: 5 }} /> : data.trend.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无趋势数据" /> : (
            <div className="mini-bars">{data.trend.map((item) => <div className="mini-bars__item" key={item.label}><b>{item.value}</b><div className="mini-bars__bar" style={{ height: `${Math.max(12, item.value / max * 125)}px` }} /><span>{item.label}</span></div>)}</div>
          )}
        </Card>
        <Card className="surface-card" title={<span className="section-label">采集源健康度</span>} extra={<Link to="/connections">管理</Link>}>
          {data.channels.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚未配置采集源" /> : data.channels.map((channel) => <div className="channel-row" key={channel.name}>
            <span className="channel-icon"><ShopOutlined /></span><div><div className="channel-name">{channel.name}</div><div className="channel-meta">{channel.detail}</div></div><Progress type="circle" percent={channel.progress} size={36} strokeColor="#FF6A00" />
          </div>)}
        </Card>
      </div>

      <Card className="surface-card" title={<span className="section-label">快捷入口</span>}>
        <div className="quick-grid">{quickLinks.map((item) => <Link className="quick-link" to={item.to} key={item.to}><span className="quick-link__icon">{item.icon}</span><span><div className="quick-link__title">{item.title}</div><div className="quick-link__desc">{item.desc}</div></span></Link>)}</div>
      </Card>
    </div>
  );
}
