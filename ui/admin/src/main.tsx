import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider, App as AntApp, theme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import './styles/index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 15_000, retry: 1, refetchOnWindowFocus: false },
    mutations: { retry: 0 },
  },
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: theme.compactAlgorithm,
        token: {
          colorPrimary: '#FF6A00',
          colorLink: '#E85D00',
          colorInfo: '#1677FF',
          colorSuccess: '#16A34A',
          colorWarning: '#FFB020',
          colorError: '#DC2626',
          colorBgLayout: '#F6F7F9',
          colorBorderSecondary: '#ECEEF2',
          borderRadius: 8,
          borderRadiusLG: 12,
          fontFamily: "Inter, 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif",
        },
        components: {
          Button: { controlHeight: 34, fontWeight: 600 },
          Card: { headerHeight: 48, paddingLG: 20 },
          Table: { headerBg: '#FAFAFB', headerColor: '#60646C', rowHoverBg: '#FFF8F2' },
          Layout: { bodyBg: '#F6F7F9', siderBg: '#FFFFFF', headerBg: '#FFFFFF' },
          Menu: { itemSelectedBg: '#FFF3E8', itemSelectedColor: '#E85D00', itemBorderRadius: 8 },
        },
      }}
    >
      <AntApp>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </QueryClientProvider>
      </AntApp>
    </ConfigProvider>
  </React.StrictMode>,
);
