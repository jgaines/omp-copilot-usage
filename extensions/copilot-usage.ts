import type { UsageReport } from "@oh-my-pi/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";

const PROVIDER = "github-copilot";
const STATUS = "copilot-usage";
const REFRESH_MS = 5 * 60_000;
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

type Account = { credentialId?: number; accountId?: string; email?: string };

function monthlyStatus(reports: UsageReport[] | null, account: Account): string | undefined {
    const copilot = reports?.filter(report => report.provider === PROVIDER);
    if (!copilot) return;
    const matches = copilot.filter(({ metadata }) => {
        if (account.credentialId !== undefined) {
            return metadata?.credentialId === account.credentialId ||
                (Array.isArray(metadata?.credentialIds) && metadata.credentialIds.includes(account.credentialId));
        }
        if (!account.accountId && !account.email) return copilot.length === 1;
        let matched = false;
        for (const field of ["accountId", "email"] as const) {
            const actual = metadata?.[field];
            const expected = account[field];
            if (!expected || typeof actual !== "string" || !actual.trim()) continue;
            if (actual.trim().toLowerCase() !== expected.trim().toLowerCase()) return false;
            matched = true;
        }
        return matched;
    });
    if (matches.length !== 1) return;
    const amount = matches[0].limits.find(limit =>
        limit.id === "copilot:premium" && limit.scope.windowId === "monthly",
    )?.amount;
    if (!amount || (amount.unit !== "credits" && amount.unit !== "requests")) return;
    const { used, limit } = amount;
    if (used === undefined || !Number.isFinite(used) || used < 0) return;
    const total = limit !== undefined && Number.isFinite(limit) && limit > 0 ? `/${number.format(limit)}` : "";
    return `Copilot mo ${number.format(used)}${total} ${amount.unit}`;
}

export default function copilotUsage(pi: ExtensionAPI): void {
    let stop: (() => void) | undefined;
    const start = (_event: unknown, ctx: ExtensionContext) => {
        stop?.();
        if (ctx.mode !== "tui" || ctx.agent.kind !== "main") return;

        const auth = ctx.modelRegistry.authStorage;
        const lifetime = new AbortController();
        let currentKey: string | undefined;
        let refreshAt = 0;
        let pending = false;
        let displayed: string | undefined;
        const display = (text: string | undefined) => {
            if (displayed === text) return;
            displayed = text;
            ctx.ui.setStatus(STATUS, text);
        };
        const target = () => {
            if (ctx.models.current()?.provider !== PROVIDER) return;
            const session = ctx.sessionManager.getSessionId();
            const credentialId = auth.sessions.sticky?.(PROVIDER, session)?.credentialId;
            const identity = credentialId === undefined ? auth.oauth.identity(PROVIDER, session) : undefined;
            const account = { credentialId, accountId: identity?.accountId, email: identity?.email };
            return { account, key: JSON.stringify([session, account]) };
        };
        const refresh = async () => {
            const active = target();
            if (active?.key !== currentKey) {
                currentKey = active?.key;
                refreshAt = 0;
                display(undefined);
            }
            if (!active || pending || Date.now() < refreshAt) return;
            pending = true;
            refreshAt = Date.now() + REFRESH_MS;
            try {
                const reports = await auth.usage.reports({
                    provider: PROVIDER,
                    baseUrlResolver: provider => ctx.modelRegistry.getProviderBaseUrl(provider),
                    signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(10_000)]),
                });
                if (!lifetime.signal.aborted && target()?.key === active.key) {
                    display(monthlyStatus(reports, active.account));
                }
            } catch {
                // A failed refresh leaves the last report for this account visible until the next poll.
            } finally {
                pending = false;
            }
        };
        // shortcut: OMP 19.4 has no extension model-change event; replace this check when one ships.
        const timer = ctx.setInterval(refresh, 2_000);
        stop = () => {
            lifetime.abort();
            ctx.clearTimer(timer);
            display(undefined);
            stop = undefined;
        };
        void refresh();
    };
    pi.on("session_start", start);
    pi.on("session_switch", start);
    pi.on("session_shutdown", () => stop?.());
}
