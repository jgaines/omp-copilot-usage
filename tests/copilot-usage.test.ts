import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import type { UsageReport } from "@oh-my-pi/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import copilotUsage from "../extensions/copilot-usage.ts";

const provider = "github-copilot";
const report = (credentialId: number, used: number, unit: "credits" | "requests" = "credits"): UsageReport => ({
    provider,
    fetchedAt: 0,
    metadata: { credentialId, accountId: `account-${credentialId}` },
    limits: [{
        id: "copilot:premium",
        label: "Monthly allowance",
        scope: { provider, windowId: "monthly" },
        amount: { used, limit: 10_000, unit },
    }],
});

function session(reports: () => Promise<UsageReport[] | null>) {
    const hooks = new Map<string, () => void>();
    const state = {
        provider,
        credentialId: undefined as number | undefined,
        accountId: undefined as string | undefined,
        status: undefined as string | undefined,
        calls: 0,
    };
    let tick: (() => Promise<void>) | undefined;
    const ctx = {
        mode: "tui",
        agent: { kind: "main" },
        models: { current: () => ({ provider: state.provider }) },
        sessionManager: { getSessionId: () => "test-session" },
        modelRegistry: {
            authStorage: {
                sessions: { sticky: () => ({ credentialId: state.credentialId }) },
                oauth: { identity: () => ({ accountId: state.accountId }) },
                usage: { reports: () => { state.calls++; return reports(); } },
            },
        },
        ui: { setStatus: (_key: string, value: string | undefined) => { state.status = value; } },
        setInterval: (refresh: () => Promise<void>) => { tick = refresh; return 1; },
        clearTimer: () => { tick = undefined; },
    } as unknown as ExtensionContext;
    copilotUsage({ on: (event: string, handler: (event: unknown, ctx: ExtensionContext) => void) => {
        hooks.set(event, () => handler({}, ctx));
    } } as ExtensionAPI);
    hooks.get("session_start")!();
    return { state, tick: () => tick!(), shutdown: () => hooks.get("session_shutdown")!() };
}

test("shows the routed account's monthly credits, not another account's", async () => {
    const { state, tick } = session(async () => [report(1, 999), report(2, 302.25)]);
    await setImmediate();
    assert.equal(state.status, undefined);
    state.accountId = "ACCOUNT-2";
    await tick();
    assert.equal(state.status, "Copilot mo 302.25/10,000 credits");
    state.credentialId = 1;
    await tick();
    assert.equal(state.status, "Copilot mo 999/10,000 credits");
    state.credentialId = 3;
    await tick();
    assert.equal(state.status, undefined);
});

test("shows zero premium requests and clears when switching away", async () => {
    const { state, tick } = session(async () => [report(1, 0, "requests")]);
    await setImmediate();
    assert.equal(state.status, "Copilot mo 0/10,000 requests");
    await tick();
    assert.equal(state.calls, 1);
    state.provider = "openai";
    await tick();
    assert.equal(state.status, undefined);
    assert.equal(state.calls, 1);
});

test("ignores a report that finishes after the account changes", async () => {
    const first = Promise.withResolvers<UsageReport[]>();
    let firstCall = true;
    const { state, tick } = session(() => {
        if (!firstCall) return Promise.resolve([report(2, 302)]);
        firstCall = false;
        return first.promise;
    });
    state.credentialId = 2;
    first.resolve([report(1, 999)]);
    await setImmediate();
    assert.equal(state.status, undefined);
    await tick();
    assert.equal(state.status, "Copilot mo 302/10,000 credits");
});

test("does not show model-only or non-monthly reports", async () => {
    const model = report(1, 100);
    model.limits[0].id = "copilot:model:gpt";
    const daily = report(1, 200);
    daily.limits[0].scope.windowId = "daily";
    model.limits.push(daily.limits[0]);
    const { state } = session(async () => [model]);
    await setImmediate();
    assert.equal(state.status, undefined);
});

test("does not publish a late report after shutdown", async () => {
    const result = Promise.withResolvers<UsageReport[]>();
    const { state, shutdown } = session(() => result.promise);
    shutdown();
    result.resolve([report(1, 302)]);
    await setImmediate();
    assert.equal(state.status, undefined);
});
