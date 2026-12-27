"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = __importDefault(require("node:test"));
const strict_1 = __importDefault(require("node:assert/strict"));
const node_crypto_1 = require("node:crypto");
const { authorizeBridgeUser, localBridgeConfig, normalizeBridgeInput, signEnvelope, handleAutomationRequest } = require('./load-fixture.cjs')('lib/automation-bridge.ts', { 'node:crypto': require('node:crypto') });
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333', D = '44444444-4444-4444-8444-444444444444';
const hmac = Buffer.alloc(32, 1).toString('base64url'), transport = Buffer.alloc(32, 2).toString('base64url');
const env = {
    YOSSELING_AUTOMATION_BRIDGE_MODE: 'local',
    YOSSELING_AUTOMATION_ALLOWED_USER_IDS: A + ',' + B,
    YOSSELING_AUTOMATION_USER_ROLES: JSON.stringify({ [A]: 'owner', [B]: 'member' }),
    YOSSELING_AUTOMATION_HMAC_KEY: hmac,
    YOSSELING_AUTOMATION_TRANSPORT_KEY: transport,
};
const now = Date.parse('2026-12-27T20:00:00Z');
const req = (body, headers = {}) => new Request('http://localhost:3000/api/automations', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3000', ...headers }, body: JSON.stringify(body) });
const verifyA = async () => ({ id: A, is_anonymous: false });
const draft = (user = A) => ({ user_id: user, draft_id: D, template_id: 'checklist_draft', title: 'Test only', config: { items: ['synthetic step'] }, status: 'draft', created_at: '2026-12-27T20:00:00+00:00' });
const templateResp = () => Response.json({ ok: true, data: { templates: [{ id: 'reminder_draft', title: 'Recordatorio', description: 'Borrador privado' }] } });
const deps = (fetchImpl, extra = {}) => ({ env: { ...env, ...extra }, verifyUser: verifyA, fetchImpl, now: () => now });
(0, node_test_1.default)('explicit allowlist and verified role, no anonymous/admin fallback', () => {
    strict_1.default.deepEqual(authorizeBridgeUser({ id: A, is_anonymous: false }, env), { id: A, role: 'owner' });
    strict_1.default.equal(authorizeBridgeUser({ id: A, is_anonymous: true }, env), null);
    strict_1.default.equal(authorizeBridgeUser({ id: A, is_anonymous: false }, { ...env, YOSSELING_AUTOMATION_ALLOWED_USER_IDS: '' }), null);
    strict_1.default.equal(authorizeBridgeUser({ id: C, is_anonymous: false }, env), null);
    strict_1.default.equal(authorizeBridgeUser({ id: A, is_anonymous: false }, { ...env, YOSSELING_AUTOMATION_USER_ROLES: JSON.stringify({ [A]: 'admin' }) }), null);
});
(0, node_test_1.default)('local fixed loopback only; hosted or arbitrary URLs fail closed', () => {
    strict_1.default.equal(localBridgeConfig(env)?.url, 'http://127.0.0.1:5678/webhook/yosseling-automation-v1');
    strict_1.default.equal(localBridgeConfig({ ...env, VERCEL: '1' }), null);
    strict_1.default.equal(localBridgeConfig({ ...env, YOSSELING_AUTOMATION_WEBHOOK_URL: 'https://evil.example.test' }), null);
    strict_1.default.equal(localBridgeConfig({ ...env, YOSSELING_AUTOMATION_HMAC_KEY: 'weak' }), null);
});
(0, node_test_1.default)('explicit catalog rejects arbitrary workflows, code, caller user identity', () => {
    strict_1.default.throws(() => normalizeBridgeInput({ action: 'execute_workflow', params: { workflow_id: 'admin' } }, now));
    strict_1.default.throws(() => normalizeBridgeInput({ action: 'list_templates', params: {}, user_id: B }, now));
    strict_1.default.throws(() => normalizeBridgeInput({ action: 'create_draft', params: { template_id: 'checklist_draft', title: 'x', config: { items: ['x'], url: 'https://evil.test' } } }, now));
    strict_1.default.throws(() => normalizeBridgeInput({ action: 'schedule_reminder', params: {} }, now));
    const input = normalizeBridgeInput({ action: 'create_draft', params: { template_id: 'reminder_draft', title: 'test', config: { message: 'test', due_at: '2026-12-28T12:00:00Z', timezone: 'America/Panama' } }, request_id: C }, now);
    strict_1.default.equal(input.action, 'create_draft');
    strict_1.default.equal(input.params.template_id, 'reminder_draft');
});
(0, node_test_1.default)('signed envelope exact HMAC and server-derived principal', () => {
    const input = normalizeBridgeInput({ action: 'list_templates', params: {}, request_id: C }, now);
    const key = Buffer.from(hmac, 'base64url'), nonce = Buffer.alloc(18, 3).toString('base64url');
    const e = signEnvelope({ id: A, role: 'owner' }, input, key, now, nonce);
    strict_1.default.equal(e.sig, (0, node_crypto_1.createHmac)('sha256', key).update('YOSSELING_AUTOMATION_V1\n' + now + '\n' + nonce + '\n' + e.payload).digest('hex'));
    strict_1.default.equal(JSON.parse(Buffer.from(e.payload, 'base64url').toString()).user_id, A);
});
(0, node_test_1.default)('handler sends only fixed HMAC envelope, not bearer token, and no redirect', async () => {
    let calls = 0;
    const r = await handleAutomationRequest(req({ action: 'list_templates', params: {} }, { Authorization: 'Bearer synthetic-user-token' }), deps(async (url, init) => {
        calls++;
        strict_1.default.equal(url, 'http://127.0.0.1:5678/webhook/yosseling-automation-v1');
        strict_1.default.equal(init.redirect, 'error');
        strict_1.default.equal(init.headers['X-Yosseling-App-Transport-Key'], transport);
        strict_1.default.equal(init.headers.Authorization, undefined);
        const e = JSON.parse(init.body), p = JSON.parse(Buffer.from(e.payload, 'base64url').toString());
        strict_1.default.equal(p.user_id, A);
        strict_1.default.equal(p.role, 'owner');
        return templateResp();
    }));
    strict_1.default.equal(r.status, 200);
    strict_1.default.equal(calls, 1);
    strict_1.default.equal((await r.json()).data.templates[0].mode, 'draft_only');
});
(0, node_test_1.default)('cross-origin and unauthenticated fail before network', async () => {
    let calls = 0;
    const f = async () => { calls++; return templateResp(); };
    strict_1.default.equal((await handleAutomationRequest(req({ action: 'list_templates', params: {} }, { Origin: 'https://evil.test' }), deps(f))).status, 403);
    strict_1.default.equal((await handleAutomationRequest(req({ action: 'list_templates', params: {} }), { ...deps(f), verifyUser: async () => null })).status, 403);
    strict_1.default.equal((await handleAutomationRequest(req({ action: 'list_templates', params: {} }), deps(f, { VERCEL: '1' }))).status, 503);
    strict_1.default.equal(calls, 0);
});
(0, node_test_1.default)('body limit and arbitrary action denied before network', async () => {
    let calls = 0;
    const f = async () => { calls++; return templateResp(); };
    strict_1.default.equal((await handleAutomationRequest(req({ action: 'execute_workflow', params: {} }), deps(f))).status, 400);
    strict_1.default.equal((await handleAutomationRequest(req({ action: 'create_draft', params: { title: 'x'.repeat(9000) } }), deps(f))).status, 413);
    strict_1.default.equal(calls, 0);
});
(0, node_test_1.default)('response sanitization rejects cross-user draft; own draft stays draft only', async () => {
    const body = { action: 'get_draft', params: { draft_id: D } };
    const bad = await handleAutomationRequest(req(body), deps(async () => Response.json({ ok: true, data: { draft: draft(B) } })));
    strict_1.default.equal(bad.status, 502);
    const good = await handleAutomationRequest(req(body), deps(async () => Response.json({ ok: true, data: { draft: draft(A) } })));
    strict_1.default.equal(good.status, 200);
    const d = (await good.json()).data.draft;
    strict_1.default.equal(d.status, 'draft');
    strict_1.default.equal(d.user_id, undefined);
});
(0, node_test_1.default)('failed bridge returns generic error, never raw details', async () => {
    const r = await handleAutomationRequest(req({ action: 'list_templates', params: {} }), deps(async () => { throw new Error('synthetic sensitive error'); }));
    strict_1.default.equal(r.status, 503);
    strict_1.default.equal((await r.json()).error, 'bridge_unavailable');
});
(0, node_test_1.default)('explicit hosted mode also rejects local bridge', () => { strict_1.default.equal(localBridgeConfig({ ...env, YOSSELING_REQUIRE_ALLOWLIST: '1' }), null); });
