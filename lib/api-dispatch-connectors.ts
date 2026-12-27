import type { ApiRouteSpec } from './api-dispatch-core';

export const connectorsApiRoutes: readonly ApiRouteSpec[] = [
  { pattern: ["connectors"], handlers: {
    GET: async (request) => (await import('@/app/api/connectors/handler')).GET(request),
    POST: async (request) => (await import('@/app/api/connectors/handler')).POST(request),
    PATCH: async (request) => (await import('@/app/api/connectors/handler')).PATCH(request),
    DELETE: async (request) => (await import('@/app/api/connectors/handler')).DELETE(request),
  } },
  { pattern: ["connectors", "callback", ":provider"], handlers: {
    GET: async (request, params) => (await import('@/app/api/connectors/callback/[provider]/handler')).GET(request, { params: Promise.resolve({ provider: params.provider }) }),
    POST: async (request, params) => (await import('@/app/api/connectors/callback/[provider]/handler')).POST(request, { params: Promise.resolve({ provider: params.provider }) }),
  } },
  { pattern: ["connectors", "execute"], handlers: {
    POST: async (request) => (await import('@/app/api/connectors/execute/handler')).POST(request),
  } },
  { pattern: ["connectors", ":id", "activate"], handlers: {
    POST: async (request, params) => (await import('@/app/api/connectors/[id]/activate/handler')).POST(request, { params: Promise.resolve({ id: params.id }) }),
  } },
  { pattern: ["connectors", ":id", "oauth", "callback"], handlers: {
    GET: async (request, params) => (await import('@/app/api/connectors/[id]/oauth/callback/handler')).GET(request, { params: Promise.resolve({ id: params.id }) }),
  } },
  { pattern: ["connectors", ":id", "oauth", "start"], handlers: {
    GET: async (request, params) => (await import('@/app/api/connectors/[id]/oauth/start/handler')).GET(request, { params: Promise.resolve({ id: params.id }) }),
  } },
];
