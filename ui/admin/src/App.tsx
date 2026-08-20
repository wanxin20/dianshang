import { lazy, Suspense, useMemo, useState } from 'react';
import { ProLayout } from '@ant-design/pro-components';
import { Avatar, Badge, Button, Dropdown, Space, Typography } from 'antd';
import {
  AppstoreOutlined, AuditOutlined, BellOutlined, CloudDownloadOutlined, CustomerServiceOutlined,
  BulbOutlined, GlobalOutlined, InboxOutlined, MenuFoldOutlined, MenuUnfoldOutlined, ProductOutlined,
  RadarChartOutlined, RocketOutlined, SettingOutlined, ShopOutlined, ThunderboltOutlined, UserOutlined,
} from '@ant-design/icons';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoadingSpinner } from './components/LoadingSpinner';

const OverviewPage = lazy(() => import('./features/overview/OverviewPage').then((module) => ({ default: module.OverviewPage })));
const ProductsPage = lazy(() => import('./features/products/ProductsPage').then((module) => ({ default: module.ProductsPage })));
const CompetitorsPage = lazy(() => import('./features/competitors/CompetitorsPage').then((module) => ({ default: module.CompetitorsPage })));
const AnalysisPage = lazy(() => import('./features/analysis/AnalysisPage').then((module) => ({ default: module.AnalysisPage })));
const AutomationPage = lazy(() => import('./features/automation/AutomationPage').then((module) => ({ default: module.AutomationPage })));
const SyncPage = lazy(() => import('./features/sync/SyncPage').then((module) => ({ default: module.SyncPage })));
const AIAssistantPage = lazy(() => import('./features/support/AIAssistantPage').then((module) => ({ default: module.AIAssistantPage })));
const ConnectionsPage = lazy(() => import('./features/connections/ConnectionsPage').then((module) => ({ default: module.ConnectionsPage })));
const TasksPage = lazy(() => import('./features/tasks/TasksPage').then((module) => ({ default: module.TasksPage })));
const SkillCatalogPage = lazy(() => import('./features/skills/SkillCatalogPage').then((module) => ({ default: module.SkillCatalogPage })));
const ExecutionLogPage = lazy(() => import('./features/audit/ExecutionLogPage').then((module) => ({ default: module.ExecutionLogPage })));

const route = {
  path: '/',
  routes: [
    { path: '/overview', name: '运营总览', icon: <AppstoreOutlined /> },
    { path: '/products', name: '自营商品', icon: <ProductOutlined /> },
    { path: '/competitors', name: '竞品监控', icon: <RadarChartOutlined /> },
    { path: '/analysis', name: 'Agent 洞察', icon: <BulbOutlined /> },
    { path: '/automation', name: '内容自动化', icon: <RocketOutlined /> },
    { path: '/sync', name: '网页采集任务', icon: <CloudDownloadOutlined /> },
    { path: '/support', name: '智能客服', icon: <CustomerServiceOutlined /> },
    { path: '/connections', name: '公开采集源', icon: <GlobalOutlined /> },
    { path: '/tasks', name: '任务中心', icon: <InboxOutlined /> },
    { path: '/skills', name: 'Skills 能力', icon: <ThunderboltOutlined /> },
    { path: '/audit', name: '执行审计', icon: <AuditOutlined /> },
  ],
};

const Page = ({ children }: { children: React.ReactNode }) => (
  <div className="page-frame">
    <ErrorBoundary><Suspense fallback={<LoadingSpinner />}>{children}</Suspense></ErrorBoundary>
  </div>
);

export default function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(false);
  const currentName = useMemo(() => route.routes.find((item) => item.path === location.pathname)?.name || 'CommercePilot', [location.pathname]);
  return (
    <div className="app-shell">
      <ProLayout
        title={false}
        logo={false}
        route={route}
        location={{ pathname: location.pathname }}
        collapsed={collapsed}
        onCollapse={setCollapsed}
        collapsedButtonRender={false}
        navTheme="light"
        layout="side"
        splitMenus={false}
        fixedHeader
        fixSiderbar
        siderWidth={226}
        contentWidth="Fluid"
        token={{ sider: { colorMenuBackground: '#FFFFFF', colorTextMenu: '#525866', colorTextMenuSelected: '#E85D00' }, header: { colorBgHeader: '#FFFFFF', colorHeaderTitle: '#1F2329' }, pageContainer: { paddingBlockPageContainerContent: 0, paddingInlinePageContainerContent: 0 } }}
        menuItemRender={(item, dom) => <Link to={item.path || '/overview'}>{dom}</Link>}
        menuHeaderRender={() => <Link to="/overview" className="brand-lockup"><span className="brand-mark"><ShopOutlined /></span>{collapsed ? null : <span><div className="brand-name">CommercePilot</div><div className="brand-subtitle">电商智能运营中心</div></span>}</Link>}
        headerContentRender={() => <Space size={12}><Button type="text" icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />} onClick={() => setCollapsed(!collapsed)} /><Typography.Text strong>{currentName}</Typography.Text></Space>}
        actionsRender={() => [<Badge dot key="bell"><Button type="text" icon={<BellOutlined />} /></Badge>, <Dropdown key="user" menu={{ items: [{ key: 'profile', label: '账号设置', icon: <SettingOutlined /> }, { key: 'logout', label: '退出登录' }] }}><Space style={{ cursor: 'pointer' }}><Avatar size="small" icon={<UserOutlined />} style={{ background: '#35383F' }} /><span>运营管理员</span></Space></Dropdown>]}
        avatarProps={false}
        pageTitleRender={false}
        footerRender={() => <div style={{ padding: '16px 24px', color: '#9BA0A9', fontSize: 12 }}>CommercePilot · AI Native Commerce Operations</div>}
      >
        <Routes>
          <Route path="/" element={<Navigate to="/overview" replace />} />
          <Route path="/overview" element={<Page><OverviewPage /></Page>} />
          <Route path="/products" element={<Page><ProductsPage /></Page>} />
          <Route path="/competitors" element={<Page><CompetitorsPage /></Page>} />
          <Route path="/analysis" element={<Page><AnalysisPage /></Page>} />
          <Route path="/automation" element={<Page><AutomationPage /></Page>} />
          <Route path="/sync" element={<Page><SyncPage /></Page>} />
          <Route path="/support" element={<Page><AIAssistantPage /></Page>} />
          <Route path="/connections" element={<Page><ConnectionsPage /></Page>} />
          <Route path="/tasks" element={<Page><TasksPage /></Page>} />
          <Route path="/skills" element={<Page><SkillCatalogPage /></Page>} />
          <Route path="/audit" element={<Page><ExecutionLogPage /></Page>} />
          <Route path="*" element={<Navigate to="/overview" replace />} />
        </Routes>
      </ProLayout>
    </div>
  );
}
