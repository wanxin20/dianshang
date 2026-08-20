import { Flex, Spin } from 'antd';

export function LoadingSpinner({ tip = '正在加载数据…' }: { tip?: string }) {
  return <Flex align="center" justify="center" style={{ minHeight: 240 }}><Spin tip={tip} size="large"><div style={{ width: 240, height: 120 }} /></Spin></Flex>;
}
