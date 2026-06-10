export type Verdict = 'pass' | 'retry' | 'abort';

export type ErrorType =
  | 'sql_error'
  | 'empty_result'
  | 'wrong_granularity'
  | 'missing_dimension'
  | 'metric_mismatch'
  | 'incomplete_answer';

export type RetryTarget = 'retry_sql_only' | 'retry_with_more_tables';

export interface ReflectFeedback {
  verdict: Verdict;
  error_type: ErrorType | null;
  missing_evidence: string[];
  suggested_fix: string;
  retry_targets: RetryTarget[];
}
