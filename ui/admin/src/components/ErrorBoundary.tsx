import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button, Result } from 'antd';

export class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError() { return { hasError: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('Page error', error, info); }
  render() {
    if (this.state.hasError) {
      return <Result status="error" title="页面暂时无法显示" subTitle="请刷新后重试，问题仍存在时可前往审计日志查看详情。" extra={<Button type="primary" onClick={() => location.reload()}>刷新页面</Button>} />;
    }
    return this.props.children;
  }
}
