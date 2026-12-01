import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import test, { after, before } from "node:test";
import type { UsageReport } from "@oh-my-pi/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import copilotUsage from "../extensions/copilot-usage.ts";

const configRoot = mkdtempSync(join(tmpdir(), "copilot-usage-"));
const xdg = join(configRoot, "xdg");
const home = join(configRoot, "home");
const savedEnv = { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, HOME: process.env.HOME };
before(() => {
    process.env.XDG_CONFIG_HOME = xdg;
    process.env.HOME = home;
});
after(() => {
    for (const [name, value] of Object.entries(savedEnv)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
    }
    rmSync(configRoot, { recursive: true, force: true });
});
function configPath(root: string, text: string) {
    const dir = join(root, "copilot-usage");
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "config.json");
    writeFileSync(path, text);
    return path;
}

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
        belowInput: undefined as string | undefined,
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
        ui: {
            setStatus: (_key: string, value: string | undefined) => { state.status = value; },
            setWidget: (_key: string, lines: string[] | undefined, options: { placement: string }) => {
                if (options.placement === "belowEditor") state.belowInput = lines?.join("\n");
            },
        },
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
    assert.equal(state.status, "Copilot mo 9,697.75/10,000 credits");
    assert.equal(state.belowInput, undefined);
    state.credentialId = 1;
    await tick();
    assert.equal(state.status, "Copilot mo 9,001/10,000 credits");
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
    assert.equal(state.status, "Copilot mo 9,698/10,000 credits");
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

test("uses XDG config over home config and renders all tokens on both surfaces", async t => {
    const homeConfig = configPath(join(home, ".config"), '{"showStatusBar":false}');
    const xdgConfig = configPath(xdg, '\ufeff' + JSON.stringify({
        showBelowInput: true,
        segments: ["credits_left", "/", "credits_total", " credit(s); used ", "credits_used", "; ",
            "percent_left", " left, ", "percent_used", " used; ", "dollars_left", "/", "dollars_total",
            " left; ", "dollars_used", " used"],
    }));
    t.after(() => { rmSync(homeConfig); rmSync(xdgConfig); });
    const allowance = report(1, 303.25);
    allowance.limits[0].amount.limit = 10_099;
    const { state, shutdown } = session(async () => [allowance]);
    await setImmediate();
    const expected = "9,795.75/10,099 credit(s); used 304; 96.9% left, 3.1% used; $97/$100.99 left; $4 used";
    assert.equal(state.status, expected);
    assert.equal(state.belowInput, expected);
    shutdown();
    assert.equal(state.status, undefined);
    assert.equal(state.belowInput, undefined);
});

test("uses home config when XDG is unset and can show only below the input", async t => {
    delete process.env.XDG_CONFIG_HOME;
    const path = configPath(join(home, ".config"), '{"showStatusBar":false,"showBelowInput":true,"segments":["Left: ","percent_left"]}');
    t.after(() => { process.env.XDG_CONFIG_HOME = xdg; rmSync(path); });
    const { state, tick } = session(async () => [report(1, 300)]);
    await setImmediate();
    assert.equal(state.status, undefined);
    assert.equal(state.belowInput, "Left: 97.0%");
    state.provider = "openai";
    await tick();
    assert.equal(state.belowInput, undefined);
});

test("does not fetch when both outputs are disabled", async t => {
    const path = configPath(xdg, '{"showStatusBar":false,"showBelowInput":false}');
    t.after(() => rmSync(path));
    const { state } = session(async () => [report(1, 300)]);
    await setImmediate();
    assert.equal(state.calls, 0);
});

test("invalid config and invalid fields use defaults", async t => {
    for (const text of ['{"segments":', '{"segments":["ignored",1],"showStatusBar":0,"showBelowInput":"true"}']) {
        await t.test(text, async t => {
            const path = configPath(xdg, text);
            t.after(() => rmSync(path));
            const { state } = session(async () => [report(1, 300)]);
            await setImmediate();
            assert.equal(state.status, "Copilot mo 9,700/10,000 credits");
            assert.equal(state.belowInput, undefined);
        });
    }
});

test("keeps balances nonnegative and marks unavailable amounts without pricing requests as credits", async t => {
    const path = configPath(xdg, JSON.stringify({
        segments: ["credits_left", " | ", "percent_left", " | ", "percent_used", " | ",
            "dollars_used", " | ", "dollars_left", " | ", "dollars_total"],
    }));
    t.after(() => rmSync(path));
    const unknownTotal = report(2, 302.25, "requests");
    delete unknownTotal.limits[0].amount.limit;
    const { state, tick } = session(async () => [report(1, 10_001), unknownTotal]);
    await setImmediate();
    state.credentialId = 1;
    await tick();
    assert.equal(state.status, "0 | 0.0% | 100.1% | $101 | $0 | $100");
    state.credentialId = 2;
    await tick();
    assert.equal(state.status, "— | — | — | — | — | —");
});
