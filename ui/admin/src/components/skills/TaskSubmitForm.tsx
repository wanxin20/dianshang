import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { App, Button, DatePicker, Drawer, Form, Input, InputNumber, Select, Space } from 'antd';
import { CalendarOutlined, RocketOutlined } from '@ant-design/icons';
import { tasksApi } from '../../api/client';
import type { JsonObject, TaskDetail } from '../../api/types';

type SchemaProperty = { type?: string; title?: string; description?: string; enum?: unknown[]; default?: unknown };

export function TaskSubmitForm({ skillId, taskType, title, mode = 'async', schema = {}, triggerLabel = '提交任务', onSubmit }: {
  skillId: string;
  taskType: string;
  title: string;
  mode?: 'async' | 'scheduled';
  schema?: JsonObject;
  triggerLabel?: string;
  onSubmit?: (task: TaskDetail) => void;
}) {
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const mutation = useMutation({
    mutationFn: (values: Record<string, unknown>) => {
      const { priority = 0, scheduled_at, ...params } = values;
      return tasksApi.create({ skill_id: skillId, task_type: taskType, title, priority, scheduled_at: scheduled_at ? String(scheduled_at) : null, params });
    },
    onSuccess: (task) => {
      message.success(`任务 #${task.id} 已进入队列`);
      setOpen(false);
      form.resetFields();
      onSubmit?.(task);
    },
    onError: (error: Error) => message.error(error.message),
  });
  const properties = (schema.properties || {}) as Record<string, SchemaProperty>;
  const required = new Set((schema.required || []) as string[]);

  return (
    <>
      <Button icon={mode === 'scheduled' ? <CalendarOutlined /> : <RocketOutlined />} onClick={() => setOpen(true)}>{triggerLabel}</Button>
      <Drawer title={title} width={520} open={open} onClose={() => setOpen(false)} destroyOnClose extra={<span style={{ color: '#8b9099' }}>{skillId}</span>}>
        <Form form={form} layout="vertical" initialValues={{ priority: 0 }} onFinish={(values) => mutation.mutate(values)}>
          {Object.entries(properties).map(([name, prop]) => {
            let field;
            if (prop.enum) field = <Select options={prop.enum.map((item) => ({ label: String(item), value: item }))} />;
            else if (prop.type === 'integer' || prop.type === 'number') field = <InputNumber style={{ width: '100%' }} />;
            else if (name.includes('content') || name.includes('message')) field = <Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} />;
            else field = <Input />;
            return <Form.Item key={name} name={name} label={prop.title || name} tooltip={prop.description} rules={[{ required: required.has(name), message: `请填写${prop.title || name}` }]}>{field}</Form.Item>;
          })}
          <Form.Item name="priority" label="优先级"><Select options={[{ label: '普通', value: 0 }, { label: '高', value: 1 }, { label: '紧急', value: 2 }]} /></Form.Item>
          {mode === 'scheduled' ? <Form.Item name="scheduled_at" label="首次执行时间" rules={[{ required: true }]}><DatePicker showTime style={{ width: '100%' }} /></Form.Item> : null}
          <Space>
            <Button type="primary" htmlType="submit" loading={mutation.isPending}>提交</Button>
            <Button onClick={() => setOpen(false)}>取消</Button>
            <Button onClick={() => form.resetFields()}>重置</Button>
          </Space>
        </Form>
      </Drawer>
    </>
  );
}
