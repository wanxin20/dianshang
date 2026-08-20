import type { LogEntry, Paginated, SkillExecutionResult, SkillInfo, TaskDetail } from './types';

const BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined) || '/api/v1';

export class ApiError extends Error {
  constructor(message: string, public status: number, public detail?: unknown) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...init?.headers },
  });
  const body = response.status === 204 ? undefined : await response.json().catch(() => undefined);
  if (!response.ok) {
    const detail = body && typeof body === 'object' && 'detail' in body ? body.detail : body;
    const message = typeof detail === 'string' ? detail : `请求失败（${response.status}）`;
    throw new ApiError(message, response.status, detail);
  }
  return body as T;
}

function query(params?: Record<string, unknown>) {
  const search = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  });
  const suffix = search.toString();
  return suffix ? `?${suffix}` : '';
}

export const api = {
  get: <T>(path: string, params?: Record<string, unknown>) => request<T>(`${path}${query(params)}`),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body: JSON.stringify(body ?? {}) }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};

export const skillsApi = {
  list: async () => {
    const result = await api.get<{ skills: SkillInfo[] } | SkillInfo[]>('/skills/');
    return Array.isArray(result) ? result : result.skills;
  },
  get: (id: string) => api.get<SkillInfo>(`/skills/${id}`),
  execute: (id: string, payload: { action: string; params?: Record<string, unknown> }) =>
    api.post<SkillExecutionResult>(`/skills/${id}/execute`, payload),
};

export const tasksApi = {
  list: (params?: Record<string, unknown>) => api.get<Paginated<TaskDetail>>('/tasks/', params),
  get: (id: number) => api.get<TaskDetail>(`/tasks/${id}`),
  create: (payload: Record<string, unknown>) => api.post<TaskDetail>('/tasks/', payload),
  cancel: (id: number) => api.post<TaskDetail>(`/tasks/${id}/cancel`),
  retry: (id: number) => api.post<TaskDetail>(`/tasks/${id}/retry`),
  stats: () => api.get<Record<string, number>>('/tasks/stats'),
};

export const logsApi = {
  list: (params?: Record<string, unknown>) => api.get<Paginated<LogEntry>>('/logs/', params),
  stats: () => api.get<Record<string, number>>('/logs/stats'),
};

export const dataApi = {
  list: <T>(table: string, params?: Record<string, unknown>) => api.get<Paginated<T>>(`/data/${table}`, params),
  get: <T>(table: string, id: string | number) => api.get<T>(`/data/${table}/${id}`),
  create: <T>(table: string, payload: Record<string, unknown>) => api.post<T>(`/data/${table}`, payload),
  update: <T>(table: string, id: string | number, payload: Record<string, unknown>) => api.put<T>(`/data/${table}/${id}`, payload),
  remove: (table: string, id: string | number) => api.delete<void>(`/data/${table}/${id}`),
};

export const intelligenceApi = {
  summary: () => api.get<Record<string, unknown>>('/intelligence/summary'),
  products: {
    list: <T>(params?: Record<string, unknown>) => api.get<Paginated<T>>('/intelligence/products', params),
    save: <T>(payload: Record<string, unknown>) => api.post<T>('/intelligence/products', payload),
    remove: (recordId: string) => api.delete<void>(`/intelligence/products/${recordId}`),
  },
  snapshots: {
    list: <T>(params?: Record<string, unknown>) => api.get<Paginated<T>>('/intelligence/snapshots', params),
    create: <T>(payload: Record<string, unknown>) => api.post<T>('/intelligence/snapshots', payload),
  },
  reports: {
    list: <T>(params?: Record<string, unknown>) => api.get<Paginated<T>>('/intelligence/reports', params),
    get: <T>(reportId: string) => api.get<T>(`/intelligence/reports/${reportId}`),
    create: <T>(report: Record<string, unknown>) => api.post<T>('/intelligence/reports', report),
  },
  recommendations: <T>(params?: Record<string, unknown>) => api.get<Paginated<T>>('/intelligence/recommendations', params),
};

export const crawlerApi = {
  channels: <T>() => api.get<{ data: T[]; total: number }>('/crawler/channels'),
  browser: () => api.get<{ connected: boolean; cdp_url: string; browser?: string; hint?: string; reuse_login?: boolean }>('/crawler/browser'),
  sources: {
    list: <T>(params?: Record<string, unknown>) => api.get<Paginated<T>>('/crawler/sources', params),
    save: <T>(payload: Record<string, unknown>) => api.post<T>('/crawler/sources', payload),
    remove: (sourceId: string) => api.delete<void>(`/crawler/sources/${sourceId}`),
  },
  runs: {
    list: <T>(params?: Record<string, unknown>) => api.get<Paginated<T>>('/crawler/runs', params),
  },
  batches: {
    list: <T>(params?: Record<string, unknown>) => api.get<Paginated<T>>('/crawler/batches', params),
    items: <T>(batchId: string, params?: Record<string, unknown>) => api.get<Paginated<T>>(`/crawler/batches/${batchId}/items`, params),
  },
  discover: <T>(payload: Record<string, unknown>) => api.post<T>('/crawler/discover', payload),
  batch: <T>(payload: Record<string, unknown>) => api.post<T>('/crawler/batch', payload),
  pipeline: <T>(payload: Record<string, unknown>) => api.post<T>('/crawler/pipeline', payload),
  collect: <T>(payload: Record<string, unknown>) => api.post<T>('/crawler/collect', payload),
};

export function subscribeToEvents(onMessage: (event: unknown) => void) {
  const source = new EventSource(`${BASE_URL}/events/stream`);
  source.onmessage = (event) => onMessage(JSON.parse(event.data));
  return () => source.close();
}
