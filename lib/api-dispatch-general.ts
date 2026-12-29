import type { ApiRouteSpec } from './api-dispatch-core';

export const generalApiRoutes: readonly ApiRouteSpec[] = [
  { pattern:["relay","worker"],handlers:{POST:async request=>(await import('@/app/api/relay/handler')).POST(request)} },
  { pattern:["relay","gateway","v1","chat","completions"],handlers:{POST:async request=>(await import('@/app/api/relay/handler')).POST(request)} },
  { pattern:["relay","gateway","v1","images","generations"],handlers:{POST:async request=>(await import('@/app/api/relay/handler')).POST(request)} },
  { pattern:["relay","gateway","v1","audio","speech"],handlers:{POST:async request=>(await import('@/app/api/relay/handler')).POST(request)} },
  { pattern:["relay","gateway","v1","audio","transcriptions"],handlers:{POST:async request=>(await import('@/app/api/relay/handler')).POST(request)} },
  { pattern: ["agent"], handlers: {
    POST: async (request) => (await import('@/app/api/agent/handler')).POST(request),
  } },
  { pattern: ["artifacts"], handlers: {
    POST: async (request) => (await import('@/app/api/artifacts/handler')).POST(request),
  } },
  { pattern: ["automations"], handlers: {
    POST: async (request) => (await import('@/app/api/automations/handler')).POST(request),
  } },
  { pattern: ["browse"], handlers: {
    GET: async (request) => (await import('@/app/api/browse/handler')).GET(request),
  } },
  { pattern: ["edit-image"], handlers: {
    POST: async (request) => (await import('@/app/api/edit-image/handler')).POST(request),
  } },
  { pattern: ["generate-audio"], handlers: {
    POST: async (request) => (await import('@/app/api/generate-audio/handler')).POST(request),
  } },
  { pattern: ["generate-image"], handlers: {
    POST: async (request) => (await import('@/app/api/generate-image/handler')).POST(request),
  } },
  { pattern: ["generate-image-fal"], handlers: {
    POST: async (request) => (await import('@/app/api/generate-image-fal/handler')).POST(request),
  } },
  { pattern: ["generate-image-hf"], handlers: {
    POST: async (request) => (await import('@/app/api/generate-image-hf/handler')).POST(request),
  } },
  { pattern: ["github", "commit"], handlers: {
    POST: async (request) => (await import('@/app/api/github/commit/handler')).POST(request),
  } },
  { pattern: ["github", "import"], handlers: {
    POST: async (request) => (await import('@/app/api/github/import/handler')).POST(request),
  } },
  { pattern: ["health", "connectors"], handlers: {
    GET: async (request) => (await import('@/app/api/health/connectors/handler')).GET(request),
  } },
  { pattern: ["media-proxy"], handlers: {
    GET: async (request) => (await import('@/app/api/media-proxy/handler')).GET(request),
  } },
  { pattern: ["models"], handlers: {
    GET: async (request) => (await import('@/app/api/models/handler')).GET(request),
  } },
  { pattern: ["preview"], handlers: {
    POST: async (request) => (await import('@/app/api/preview/handler')).POST(request),
  } },
  { pattern: ["puter-image"], handlers: {
    POST: async (request) => (await import('@/app/api/puter-image/handler')).POST(request),
  } },
  { pattern: ["search"], handlers: {
    GET: async (request) => (await import('@/app/api/search/handler')).GET(request),
  } },
  { pattern: ["security", "csp-report"], handlers: {
    POST: async (request) => (await import('@/app/api/security/csp-report/handler')).POST(request),
    PUT: async (request) => (await import('@/app/api/security/csp-report/handler')).PUT(request),
  } },
  { pattern: ["stt"], handlers: {
    POST: async (request) => (await import('@/app/api/stt/handler')).POST(request),
  } },
  { pattern: ["test-env"], handlers: {
    GET: async () => (await import('@/app/api/test-env/handler')).GET(),
  } },
  { pattern: ["tools", "job-radar"], handlers: {
    POST: async (request) => (await import('@/app/api/tools/job-radar/handler')).POST(request),
  } },
  { pattern: ["tools", "live-vision"], handlers: {
    GET: async () => (await import('@/app/api/tools/live-vision/handler')).GET(),
    POST: async (request) => (await import('@/app/api/tools/live-vision/handler')).POST(request),
  } },
  { pattern: ["transform-image"], handlers: {
    POST: async (request) => (await import('@/app/api/transform-image/handler')).POST(request),
  } },
  { pattern: ["tts"], handlers: {
    POST: async (request) => (await import('@/app/api/tts/handler')).POST(request),
  } },
  { pattern: ["workspace", "collaborate", "create"], handlers: {
    POST: async (request) => (await import('@/app/api/workspace/collaborate/create/handler')).POST(request),
  } },
  { pattern: ["workspace", "collaborate", "join"], handlers: {
    POST: async (request) => (await import('@/app/api/workspace/collaborate/join/handler')).POST(request),
  } },
  { pattern: ["workspace", "collaborate", "update"], handlers: {
    POST: async (request) => (await import('@/app/api/workspace/collaborate/update/handler')).POST(request),
  } },
  { pattern: ["workspace", "share"], handlers: {
    POST: async (request) => (await import('@/app/api/workspace/share/handler')).POST(request),
  } },
];
