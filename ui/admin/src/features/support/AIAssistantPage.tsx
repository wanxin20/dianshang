import { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { App, Avatar, Button, Card, Input, Space, Tag, Typography } from 'antd';
import { BookOutlined, CustomerServiceOutlined, RobotOutlined, SendOutlined, UserOutlined } from '@ant-design/icons';
import { dataApi, skillsApi } from '../../api/client';
import { PageHeading } from '../../components/PageHeading';

interface ChatMessage { id: string; role: 'user' | 'assistant'; content: string; }
type KnowledgeRow = Record<string, unknown> & { id: string; title: string; status?: string; updated_at?: string };

const suggestions = ['客户问杯子能否放洗碗机，应该怎么回答？', '总结最近的客服会话并标记需要转人工的内容', '如何根据知识库回答退换货时效？'];

export function AIAssistantPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [value, setValue] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const { message } = App.useApp();
  const knowledge = useQuery({ queryKey: ['knowledge'], queryFn: () => dataApi.list<KnowledgeRow>('knowledge_documents', { page: 1, page_size: 8 }) });
  const mutation = useMutation({
    mutationFn: (question: string) => skillsApi.execute('support-assistant', { action: 'answer', params: { tenant_id: 'demo', question, channel: 'web', dry_run: false } }),
    onSuccess: (result) => {
      const data = result.data && typeof result.data === 'object' ? result.data as Record<string, unknown> : {};
      const nested = data.result && typeof data.result === 'object' ? data.result as Record<string, unknown> : data;
      const answer = String(nested.answer || nested.response || result.error || '已完成分析，但没有生成可显示的回答。');
      setMessages((current) => [...current, { id: crypto.randomUUID(), role: 'assistant', content: answer }]);
      requestAnimationFrame(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }));
    },
    onError: (error: Error) => message.error(error.message),
  });
  const send = (text = value) => {
    const question = text.trim(); if (!question || mutation.isPending) return;
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: 'user', content: question }]); setValue(''); mutation.mutate(question);
  };
  return <div className="page-stack">
    <PageHeading title="智能客服" description="基于租户知识库生成可审计的建议回复；低置信度或敏感问题自动建议转人工。" actions={<Space><Tag color="success">知识库在线</Tag><Button icon={<BookOutlined />}>导入知识</Button></Space>} />
    <div className="assistant-shell">
      <Card className="surface-card chat-card" title={<span className="section-label"><RobotOutlined /> AI 客服工作台</span>} extra={<Tag>support-assistant</Tag>}>
        <div className="chat-messages" ref={listRef}>
          {messages.length === 0 ? <div className="chat-empty"><div><Avatar size={52} icon={<CustomerServiceOutlined />} style={{ background: '#FFF3E8', color: '#FF6A00' }} /><Typography.Title level={4} style={{ margin: '14px 0 6px' }}>有什么客户问题需要处理？</Typography.Title><Typography.Text type="secondary">回答会优先引用知识库；你也可以输入 @support-assistant。</Typography.Text><div className="suggestion-list">{suggestions.map((item) => <Button key={item} onClick={() => send(item)}>{item}</Button>)}</div></div></div> : messages.map((item) => <div className={`chat-bubble chat-bubble--${item.role}`} key={item.id}><span className="chat-bubble__avatar">{item.role === 'user' ? <UserOutlined /> : <RobotOutlined />}</span><div className="chat-bubble__content">{item.content}</div></div>)}
          {mutation.isPending ? <div className="chat-bubble"><span className="chat-bubble__avatar"><RobotOutlined /></span><div className="chat-bubble__content">正在查询知识库并组织回复…</div></div> : null}
        </div>
        <div className="chat-composer"><Space.Compact style={{ width: '100%' }}><Input.TextArea value={value} onChange={(event) => setValue(event.target.value)} onPressEnter={(event) => { if (!event.shiftKey) { event.preventDefault(); send(); } }} autoSize={{ minRows: 2, maxRows: 5 }} placeholder="输入客户问题，Enter 发送，Shift+Enter 换行" /><Button type="primary" icon={<SendOutlined />} loading={mutation.isPending} onClick={() => send()}>发送</Button></Space.Compact></div>
      </Card>
      <div className="assistant-side page-stack">
        <Card className="surface-card" title="知识库"><Space direction="vertical" style={{ width: '100%' }}>{knowledge.data?.data.map((item) => <div className="channel-row" key={item.id}><span className="channel-icon"><BookOutlined /></span><div><div className="channel-name">{item.title}</div><div className="channel-meta">{item.updated_at || '已启用'}</div></div><Tag color="success">有效</Tag></div>) || <Typography.Text type="secondary">暂无文档</Typography.Text>}</Space></Card>
        <Card className="surface-card" title="处理原则"><Typography.Paragraph type="secondary">优先引用知识库，不确定时明确说明；退款、投诉、隐私与安全事件默认建议转人工。</Typography.Paragraph><Button block>查看全部会话</Button></Card>
      </div>
    </div>
  </div>;
}
