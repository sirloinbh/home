// The API's operation table (project-standards #679). The document is built by the managed standard/openapi.ts
// from Zod schemas (z.toJSONSchema), so this file holds only what is specific to the app. `npm run openapi -w backend`
// writes docs/openapi.json; a test fails when it is out of date or when the table and the routes differ.
import { z } from 'zod/v4';

import {
  insightQuerySchema,
  insightSchema,
  notificationKinds,
  notificationSettingInputSchema,
  notificationSettingSchema,
  planAnswerSchema,
  planSchema,
  reportQuerySchema,
  reportSchema,
  ruleInputSchema,
  savedRuleSchema,
  scheduleRangeSchema,
  scheduleSchema,
} from './contract.js';
import { buildOpenApi, type Operation } from './standard/openapi.js';

// What the routes send. `response: [name, schema]` below puts it in the document, and a test checks the real answers
// with expectResponse (test/standard/response.ts), so the document and the API cannot drift apart.
export const healthSchema = z.object({ status: z.literal('ok'), commit: z.string().nullable() });
export const meSchema = z.object({
  user: z.object({
    id: z.string(),
    email: z.string().nullable(),
    name: z.string().nullable(),
    image: z.string().nullable(),
    role: z.string(),
    plan: z.string(),
    consentVersion: z.string().nullable(),
    locale: z.string(),
    timeZone: z.string(),
  }),
});

// Every registered route must appear here exactly once (checked in test/openapi.test.ts). Add a request schema with
// `body: ['CreateItem', createItemSchema]` or `query: querySchema`; guarded routes get 401, 413 and 429 by default.
export const operations: Record<string, Operation> = {
  'GET /api/health': {
    summary: 'Check the server and database connection',
    response: ['Health', healthSchema],
    status: [200, 500],
    public: true,
  },
  'GET /api/me': {
    summary: 'Show the signed-in user',
    response: ['Me', meSchema],
    status: [200, 401, 503],
  },
  'GET /api/rules': {
    summary: 'List the planning rules of the signed-in user',
    response: ['RuleList', z.array(savedRuleSchema)],
    status: [200],
  },
  'POST /api/rules': {
    summary: 'Add a planning rule (at most one of the kind `limits`)',
    body: ['RuleInput', ruleInputSchema],
    response: ['Rule', savedRuleSchema],
    status: [201, 400, 409],
  },
  'PUT /api/rules/:id': {
    summary: 'Change a planning rule',
    body: ['RuleInput', ruleInputSchema],
    response: ['Rule', savedRuleSchema],
    status: [200, 400, 404, 409],
  },
  'DELETE /api/rules/:id': {
    summary: 'Remove a planning rule',
    status: [204, 400, 404],
  },
  'GET /api/notification-settings': {
    summary: 'List the settings of every notification kind of the signed-in user',
    response: ['NotificationSettingList', z.array(notificationSettingSchema)],
    status: [200],
  },
  'PUT /api/notification-settings/:kind': {
    summary: 'Change where and when one notification kind is sent',
    params: { kind: z.enum(notificationKinds) },
    body: ['NotificationSettingInput', notificationSettingInputSchema],
    response: ['NotificationSetting', notificationSettingSchema],
    status: [200, 400, 404],
  },
  'GET /api/schedule': {
    summary: 'List the plans of every app between two dates (at most 62 days)',
    query: scheduleRangeSchema,
    response: ['Schedule', scheduleSchema],
    status: [200, 400],
  },
  'POST /api/plan': {
    summary:
      'Plan the next 7 days again and list the blocks from today on and the conflicts; the same plans and rules change nothing',
    response: ['Plan', planSchema],
    status: [200],
  },
  'POST /api/plan/answer': {
    summary: 'Confirm or decline blocks; answers how many were changed',
    body: ['PlanAnswer', planAnswerSchema],
    response: ['PlanAnswered', z.object({ changed: z.int() })],
    status: [200, 400],
  },
  'GET /api/reports': {
    summary: 'List the newest reports of a period (a day, a week or a month), at most 31',
    query: reportQuerySchema,
    response: ['ReportList', z.array(reportSchema)],
    status: [200, 400],
  },
  'GET /api/insights': {
    summary: 'List the newest AI insights, of one app if it is named, at most 50',
    query: insightQuerySchema,
    response: ['InsightList', z.array(insightSchema)],
    status: [200, 400],
  },
  'GET /api/insights/latest': {
    summary: 'List the newest AI insight of each app',
    response: ['LatestInsights', z.array(insightSchema)],
    status: [200],
  },
  'GET /api/push/config': {
    summary:
      'Tell whether Web Push is set up and give the VAPID public key the browser subscribes with',
    status: [200],
  },
  'PUT /api/push/subscription': {
    summary:
      'Save this browser as a Web Push device (a PushSubscription.toJSON() with an https endpoint)',
    status: [200, 400, 503],
  },
  'DELETE /api/push/subscription': {
    summary: 'Remove a Web Push device by its endpoint ({ endpoint })',
    status: [200, 400],
  },
  'DELETE /api/push/subscriptions': {
    summary: 'Remove every Web Push device of the signed-in user, or every one but `except`',
    status: [200, 400, 401],
  },
  'POST /api/push/test': {
    summary: 'Send a test notification to every subscribed device',
    status: [200, 503],
  },
  'GET /api/jobs/status': {
    summary: 'Get the background job queues, recent and failed jobs, and schedules',
    // 503 also when background jobs are off, still starting, or failed to start.
    status: [200, 503],
  },
};

export const document = buildOpenApi({
  title: 'Home API',
  description: 'Dates are YYYY-MM-DD (Asia/Seoul). Every error answer is { error: message }.',
  errorDescription: 'A short message for the user',
  operations,
  statusText: {
    200: 'OK',
    201: 'Created',
    400: 'Invalid input',
    404: 'Not found',
    409: 'Duplicate or conflict',
    401: 'Sign-in required',
    413: 'Request body too large',
    500: 'Server error',
    503: 'Sign-in service unavailable (on /api/jobs/status also: background jobs not running)',
    429: 'Too many requests',
  },
});
