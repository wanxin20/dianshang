import type { ReactNode } from 'react';
import {
  AmazonOutlined, FacebookOutlined, GoogleOutlined, InstagramOutlined, ShoppingCartOutlined,
  ShoppingOutlined, TagsOutlined, TikTokOutlined, YoutubeOutlined,
} from '@ant-design/icons';

const glyphs: Record<string, ReactNode> = {
  amazon: <AmazonOutlined />,
  facebook: <FacebookOutlined />,
  ebay: <TagsOutlined />,
  instagram: <InstagramOutlined />,
  walmart: <ShoppingCartOutlined />,
  tiktok: <TikTokOutlined />,
  aliexpress: <ShoppingOutlined />,
  google: <GoogleOutlined />,
  shopify: <ShoppingOutlined />,
  youtube: <YoutubeOutlined />,
};

const colors: Record<string, string> = {
  amazon: '#ff9900', facebook: '#1877f2', ebay: '#e53238', instagram: '#c13584', walmart: '#0071dc',
  tiktok: '#111111', aliexpress: '#e62e04', google: '#4285f4', shopify: '#78a948', youtube: '#ff0000',
};

export function ChannelGlyph({ channel, size = 38 }: { channel: string; size?: number }) {
  return <span className="channel-glyph" style={{ width: size, height: size, color: colors[channel] || '#ff6a00' }} aria-label={channel}>
    {glyphs[channel] || <ShoppingOutlined />}
  </span>;
}
