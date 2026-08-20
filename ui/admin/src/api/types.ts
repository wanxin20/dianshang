export type JsonObject = Record<string, unknown>;

export interface Paginated<T> {
  data: T[];
  total: number;
  page?: number;
  page_size?: number;
}

export interface SkillAction {
  name: string;
  label?: string;
  description?: string;
  mode: 'realtime' | 'async' | 'scheduled' | 'chat';
  execution_engine?: 'native' | 'sqlite3' | 'cli';
  input_schema?: JsonObject;
  output_schema?: JsonObject;
}

export interface SkillInfo {
  id: string;
  skill_id?: string;
  name: string;
  description: string;
  version: string;
  status: string;
  tables: string[];
  execution_modes: string[];
  actions: SkillAction[];
  timeout_seconds?: number;
  usage_guide?: string;
}

export interface SkillExecutionResult {
  success: boolean;
  data?: unknown;
  error?: string;
  code?: string;
  execution_id: string;
  duration_ms: number;
  engine?: string;
  cost_usd?: number;
}

export interface TaskDetail {
  id: number;
  task_type: string;
  skill_id: string;
  title: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  priority: number;
  params?: JsonObject;
  result?: JsonObject;
  error_message?: string;
  retry_count: number;
  max_retries?: number;
  scheduled_at?: string | null;
  created_at: string;
  started_at?: string;
  completed_at?: string;
}

export interface LogEntry {
  id: number;
  task_id?: number;
  skill_id: string;
  execution_id: string;
  trigger_source: string;
  params?: JsonObject | string;
  result?: JsonObject | string;
  status: 'started' | 'completed' | 'failed';
  started_at: string;
  completed_at?: string;
  duration_ms?: number;
  error?: string;
  cli_name?: string;
  cost_usd?: number;
}
