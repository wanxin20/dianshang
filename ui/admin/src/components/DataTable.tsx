import type { MutableRefObject, ReactNode } from 'react';
import { ProTable, type ActionType, type ProColumns } from '@ant-design/pro-components';

export interface DataTableProps<T extends object> {
  rowKey: string;
  columns: ProColumns<T>[];
  request: (params: Record<string, unknown>) => Promise<{ data: T[]; total: number; success: boolean }>;
  actionRef?: MutableRefObject<ActionType | undefined>;
  toolBarRender?: () => ReactNode[];
  search?: false | Record<string, unknown>;
}

export function DataTable<T extends object>({ rowKey, columns, request, actionRef, toolBarRender, search = {} }: DataTableProps<T>) {
  return (
    <ProTable<T>
      actionRef={actionRef}
      rowKey={rowKey}
      columns={columns}
      request={request}
      search={search === false ? false : { labelWidth: 'auto', defaultCollapsed: false, ...search }}
      toolBarRender={toolBarRender}
      options={{ density: true, fullScreen: true, reload: true, setting: true }}
      pagination={{ defaultPageSize: 10, showSizeChanger: true }}
      rowSelection={{ preserveSelectedRowKeys: true }}
      scroll={{ x: 1040 }}
      locale={{ emptyText: '暂无符合条件的数据' }}
    />
  );
}
