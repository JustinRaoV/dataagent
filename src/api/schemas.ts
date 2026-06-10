import { z } from 'zod';

export const QueryRequestSchema = z.object({
  query: z.string().min(1, 'query is required').max(2000, 'query too long'),
  session_id: z.string().optional(),
  user_role: z.string().optional(),
});

export const ExperienceAddSchema = z.object({
  query: z.string().min(1, 'query is required'),
  sql: z.string().min(1, 'sql is required'),
  verified: z.boolean().optional(),
});

export type QueryRequest = z.infer<typeof QueryRequestSchema>;
export type ExperienceAddRequest = z.infer<typeof ExperienceAddSchema>;
