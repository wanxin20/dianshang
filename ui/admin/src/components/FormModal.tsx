import type { ReactNode } from 'react';
import { ModalForm } from '@ant-design/pro-components';

export function FormModal({ title, trigger, children, onFinish, open, onOpenChange, initialValues }: {
  title: string; trigger?: ReactNode; children?: ReactNode; onFinish: (values: Record<string, unknown>) => Promise<boolean>;
  open?: boolean; onOpenChange?: (open: boolean) => void; initialValues?: Record<string, unknown>;
}) {
  return (
    <ModalForm<Record<string, unknown>>
      title={title}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      initialValues={initialValues}
      modalProps={{ destroyOnClose: true, maskClosable: false }}
      width={620}
      onFinish={onFinish}
    >
      {children}
    </ModalForm>
  );
}
