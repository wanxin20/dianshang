import type { ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { App, Button, Modal, Tooltip } from 'antd';
import { CheckOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { skillsApi } from '../../api/client';
import type { SkillExecutionResult } from '../../api/types';

export function SkillTriggerButton({ skillId, actionName, params = {}, label, icon, confirmText, type = 'primary', disabled, onSuccess }: {
  skillId: string;
  actionName: string;
  params?: Record<string, unknown>;
  label: string;
  icon?: ReactNode;
  confirmText?: string;
  type?: 'primary' | 'default' | 'text' | 'link';
  disabled?: boolean;
  onSuccess?: (result: SkillExecutionResult) => void;
}) {
  const { message } = App.useApp();
  const mutation = useMutation({
    mutationFn: () => skillsApi.execute(skillId, { action: actionName, params }),
    onSuccess: (result) => {
      if (!result.success) throw new Error(result.error || 'Skill 执行失败');
      message.success(`${label}已完成 · ${result.duration_ms ?? 0}ms`);
      onSuccess?.(result);
    },
    onError: (error: Error) => message.error(error.message),
  });

  const execute = () => {
    if (!confirmText) return mutation.mutate();
    Modal.confirm({ title: '确认执行', content: confirmText, okText: '开始执行', cancelText: '取消', onOk: () => mutation.mutate() });
  };

  return (
    <Tooltip title={`${skillId} / ${actionName}`}>
      <Button
        type={type}
        icon={mutation.isSuccess ? <CheckOutlined /> : icon || <ThunderboltOutlined />}
        loading={mutation.isPending}
        disabled={disabled}
        onClick={execute}
      >
        {label}
      </Button>
    </Tooltip>
  );
}
