const ALARM = "web-tracking-usage";
const HOST_CAPTURE = "^https?://([a-z0-9.-]+)(?::[0-9]+)?(?:[/?#].*)?$";
const MAX_SAMPLE_MS = 35_000;
const USAGE_BATCH_MS = 3_000;
const BROWSER_USAGE = "browser";
const WEB_TOKEN = /^[0-9a-f-]{36}\.([0-9]{1,12})\.[0-9a-f]{64}$/;
const CURFEW_RULE_ID = 1001;
const DAILY_RULE_ID = 1002;
let work = Promise.resolve();
let adultRules;
let serverClock;
let provisionedOrigin;

function enqueue(task) {
    work = work.then(task).catch(error => console.warn("Lỗi xử lý chính sách web", error));
    return work;
}

function hostname(value) {
    try {
        const url = new URL(value);
        if (!["http:", "https:"].includes(url.protocol)) return "";
        const host = url.hostname.replace(/\.$/, "").replace(/^www\.(?=[^.]+\.)/, "");
        return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : "";
    } catch {
        return "";
    }
}

function domains(values) {
    return [...new Set(Array.isArray(values) ? values : [])].filter(
        value => typeof value === "string" && hostname("https://" + value) === value
    ).sort();
}

function trustedServerOrigin(value) {
    try {
        const address = new URL(value);
        if (["http:", "https:"].includes(address.protocol) && address.pathname === "/"
            && !address.username && !address.password && !address.search && !address.hash) {
            return address.origin;
        }
    } catch {
        return null;
    }
    return null;
}

async function readProvisionedOrigin() {
    try {
        const response = await fetch(chrome.runtime.getURL("backend-config.json"), { cache: "no-store" });
        if (response.ok) return trustedServerOrigin((await response.json())?.origin);
    } catch {
        // A separately installed extension can use the address saved in its options.
    }
    return null;
}

async function serverSettings(reload = false) {
    if (reload || !provisionedOrigin) provisionedOrigin = readProvisionedOrigin();
    const origin = await provisionedOrigin;
    if (origin) return { origin, preconfigured: true };
    const { trustedOrigin } = await chrome.storage.local.get("trustedOrigin");
    return { origin: trustedOrigin ?? null, preconfigured: false };
}

async function packagedAdultRules() {
    adultRules ??= await (await fetch(chrome.runtime.getURL("adult-rules.json"))).json();
    return adultRules;
}

function redirectRule(id, priority, kind, condition) {
    return {
        id, priority, condition: { ...condition, resourceTypes: ["main_frame"] },
        action: {
            type: "redirect",
            redirect: { regexSubstitution: chrome.runtime.getURL("blocked.html") + "?kind=" + kind + "&host=\\1" }
        }
    };
}

function policyTime(tick = performance.now(), wall = Date.now()) {
    return serverClock ? serverClock.time + tick - serverClock.tick : wall;
}

function beforeDeadline(deadline) {
    return !Number.isFinite(deadline) || policyTime() < deadline;
}

function curfewActive(policy) {
    return policy.restriction === "curfew" && beforeDeadline(policy.curfew_end_ms);
}

function dailyLimitReached(policy) {
    return (policy.restriction === "daily" || policy.daily_remaining === 0)
        && beforeDeadline(policy.usage_day_end_ms);
}

async function browserRules(policy, origin) {
    const result = [];
    for (const [index, rule] of (await packagedAdultRules()).entries()) {
        const { requestDomains, regexFilter } = rule.condition;
        // The first group contains just the domain, and the rest of the URL is discarded.
        const capture = regexFilter
            ? "^https?://(" + regexFilter.slice("^https?://".length, -"[:/]".length) + ")(?::[0-9]+)?(?:[/?#].*)?$"
            : HOST_CAPTURE;
        result.push(redirectRule(100 + index, 6, "adult", requestDomains
            ? { regexFilter: capture, requestDomains }
            : { regexFilter: capture }));
    }
    const adult = domains(policy.adult);
    for (let start = 0; start < adult.length; start += 350) {
        result.push(redirectRule(200 + start / 350, 6, "adult", {
            regexFilter: HOST_CAPTURE, requestDomains: adult.slice(start, start + 350)
        }));
    }

    if (!origin) return result;
    const serverHost = new URL(origin).hostname;
    const exclusions = serverHost.startsWith("[") ? {} : { excludedRequestDomains: [serverHost] };
    const blocked = domains(policy.blocked);
    if (blocked.length) result.push(redirectRule(1000, 5, "blocked", {
        regexFilter: HOST_CAPTURE, requestDomains: blocked, ...exclusions
    }));
    if (curfewActive(policy)) {
        result.push(redirectRule(CURFEW_RULE_ID, 4, "curfew", { regexFilter: HOST_CAPTURE, ...exclusions }));
    }
    if (dailyLimitReached(policy)) {
        result.push(redirectRule(DAILY_RULE_ID, 3, "daily", { regexFilter: HOST_CAPTURE, ...exclusions }));
    }
    for (const [kind, id] of [["ask", 2000], ["expired", 3000]]) {
        if (kind === "expired" && !beforeDeadline(policy.usage_day_end_ms)) continue;
        const hosts = domains(policy[kind]);
        for (let start = 0; start < hosts.length; start += 5) {
            const alternatives = hosts.slice(start, start + 5).map(host => host.replaceAll(".", "\\."));
            const regexFilter = "^https?://((?:www\\.)?(?:" + alternatives.join("|") +
                ")\\.?)(?::[0-9]+)?(?:[/?#].*)?$";
            result.push(redirectRule(id + start / 5, 2, kind, { regexFilter, ...exclusions }));
        }
    }
    return result;
}

async function installPolicy(policy, origin, { replaceAll = Boolean(origin) } = {}) {
    const rules = await browserRules(policy, origin);
    // Startup updates only the packaged rules. A connected policy must reconcile all rules.
    const desired = JSON.stringify({ origin, replaceAll, rules });
    const { installedRules } = await chrome.storage.session.get("installedRules");
    if (desired === installedRules) return;
    const previous = await chrome.declarativeNetRequest.getDynamicRules();
    const owned = previous.filter(rule => rule.id >= 100 && rule.id < 4000 || rule.id === 10001);
    // On browser restart retain the last downloaded restrictions until a fresh PIN session connects.
    const removeRuleIds = owned.filter(rule => replaceAll || rule.id < 200).map(rule => rule.id);
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules: rules });
    await chrome.storage.session.set({ installedRules: desired });
}

async function installTrackingPolicy(tracking) {
    await installPolicy(tracking.policy, tracking.origin);
    const ruleDeadlines = {
        curfew: tracking.policy.curfew_end_ms ?? null,
        usageDay: tracking.policy.usage_day_end_ms ?? null,
    };
    const { ruleDeadlines: saved } = await chrome.storage.local.get("ruleDeadlines");
    if (saved?.curfew !== ruleDeadlines.curfew || saved?.usageDay !== ruleDeadlines.usageDay) {
        await chrome.storage.local.set({ ruleDeadlines });
    }
}

async function removeExpiredRules({ discardUnknown = false } = {}) {
    const { ruleDeadlines = {} } = await chrome.storage.local.get("ruleDeadlines");
    const now = policyTime();
    const ended = deadline => Number.isFinite(deadline) ? now >= deadline : discardUnknown;
    const curfewEnded = ended(ruleDeadlines.curfew);
    const dayEnded = ended(ruleDeadlines.usageDay);
    if (!curfewEnded && !dayEnded) return;
    const previous = await chrome.declarativeNetRequest.getDynamicRules();
    const removeRuleIds = previous.filter(({ id }) => (
        (curfewEnded && id === CURFEW_RULE_ID)
        || (dayEnded && (id === DAILY_RULE_ID || id >= 3000 && id < 4000))
    )).map(({ id }) => id);
    if (removeRuleIds.length) {
        await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds });
        await chrome.storage.session.remove("installedRules");
    }
    if (curfewEnded) delete ruleDeadlines.curfew;
    if (dayEnded) delete ruleDeadlines.usageDay;
    await chrome.storage.local.set({ ruleDeadlines });
}

async function endTracking() {
    await chrome.storage.session.remove("tracking");
    await removeExpiredRules({ discardUnknown: true });
}

async function activeTracking() {
    const { tracking } = await chrome.storage.session.get("tracking");
    if (!tracking) return null;
    const { origin } = await serverSettings();
    const expiration = WEB_TOKEN.exec(tracking.token)?.[1];
    if (tracking.origin !== origin || !expiration || (serverClock && !beforeDeadline(Number(expiration) * 1000))) {
        await endTracking();
        return null;
    }
    return tracking;
}

async function ensureUsageAlarm() {
    if (!(await chrome.alarms.get(ALARM))) await chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
}

async function initializeRules() {
    const { origin } = await serverSettings(true);
    await installPolicy({}, null, { replaceAll: !origin });
    await removeExpiredRules({ discardUnknown: true });
    await ensureUsageAlarm();
}

async function setTrustedServer(value) {
    const origin = trustedServerOrigin(value);
    if (!origin) return { error: "Nhập địa chỉ HTTP hoặc HTTPS của máy chủ, gồm cổng nếu có." };
    const settings = await serverSettings(true);
    if (settings.preconfigured) return { error: "Địa chỉ máy chủ đã được cấu hình sẵn." };
    if (origin !== settings.origin) {
        await installPolicy({}, null, { replaceAll: true });
        await chrome.storage.session.remove("tracking");
        await chrome.storage.local.set({ trustedOrigin: origin, ruleDeadlines: {} });
        serverClock = undefined;
    }
    return { origin };
}

async function activePage({ windowId, idleState, inputTab } = {}) {
    if (windowId === chrome.windows.WINDOW_ID_NONE || idleState === "locked") return null;
    const [activity, window, [tab]] = await Promise.all([
        idleState ?? chrome.idle.queryState(60),
        windowId === undefined ? chrome.windows.getLastFocused() : { focused: true, id: windowId },
        chrome.tabs.query(windowId === undefined
            ? { active: true, lastFocusedWindow: true }
            : { active: true, windowId }),
    ]);
    if (activity === "locked" || !window.focused || tab?.windowId !== window.id) return null;
    if (!tab.url) return null;
    return {
        id: tab.id, host: hostname(tab.url), url: tab.url,
        used: activity !== "idle" || tab.id === inputTab || (tab.audible && !tab.mutedInfo?.muted)
    };
}

function observePage(options) {
    // Read the foreground state before earlier policy requests can delay this event.
    return { at: Date.now(), tick: performance.now(), page: activePage(options).catch(() => null) };
}

function enqueueTracking(options) {
    const observation = observePage(options);
    return enqueue(() => track(observation, options));
}

function backendRequest(tracking, path, options = {}) {
    return fetch(tracking.origin + path, {
        credentials: "omit", redirect: "error", signal: AbortSignal.timeout(5000), ...options,
        headers: { ...options.headers, Authorization: "Bearer " + tracking.token }
    });
}

function accessKind(host, policy) {
    if ((policy.blocked || []).some(domain => host === domain || host.endsWith("." + domain))) return "blocked";
    if (curfewActive(policy)) return "curfew";
    if (dailyLimitReached(policy)) return "daily";
    if (policy.ask?.includes(host)) return "ask";
    if (beforeDeadline(policy.usage_day_end_ms) && policy.expired?.includes(host)) return "expired";
    return "";
}

function usageTarget(page, address, { origin, policy }) {
    if (!page?.used || policy.manual_locked || curfewActive(policy) || dailyLimitReached(policy)) return "";
    if (address.origin === origin || !page.host) {
        if (policy.dashboard_reports_usage && address.origin === origin && isChildDashboard(address)) return "";
        const browserPage = ["http:", "https:", "chrome:", "edge:", "file:"].includes(address.protocol);
        return (policy.track_browser_pages || policy.track_browser_ui) && browserPage ? BROWSER_USAGE : "";
    }
    if (accessKind(page.host, policy)) return "";
    return policy.track_unrestricted || policy.targets?.includes(page.host) ? page.host : "";
}

async function enforceActivePage(page, tracking) {
    if (!page?.host || new URL(page.url).origin === tracking.origin) return;
    const kind = accessKind(page.host, tracking.policy);
    if (!kind) return;
    const tab = await chrome.tabs.get(page.id).catch(() => null);
    if (tab && hostname(tab.url) === page.host) {
        await chrome.tabs.update(tab.id, {
            url: chrome.runtime.getURL("blocked.html") + "?kind=" + kind + "&host=" + encodeURIComponent(page.host)
        });
    }
}

async function refreshPolicy(tracking) {
    try {
        const response = await backendRequest(tracking, "/web-tracking/policy");
        if (response.status === 401) return "session-expired";
        if (!response.ok) return "unavailable";
        const policy = await response.json();
        if (!Array.isArray(policy.targets)) return "unavailable";
        if (Number.isFinite(policy.server_time_ms)) {
            serverClock = { time: policy.server_time_ms, tick: performance.now() };
        }
        if (tracking.policy?.usage_day !== policy.usage_day
            || (tracking.policy?.usage_reset_at_ms ?? 0) !== (policy.usage_reset_at_ms ?? 0)) {
            tracking.pending = {};
            tracking.inflight = {};
            delete tracking.dashboardUsageChanged;
        }
        tracking.policy = policy;
        await installTrackingPolicy(tracking);
        return "connected";
    } catch (error) {
        console.warn("Lỗi cập nhật chính sách web", error);
        return "unavailable";
    }
}

async function refreshActivePolicy(tracking) {
    if (await refreshPolicy(tracking) !== "session-expired") return true;
    await endTracking();
    return false;
}

async function sendPendingUsage(tracking) {
    tracking.inflight ??= {};
    const usageDay = tracking.policy.usage_day;
    const resetAt = tracking.policy.usage_reset_at_ms ?? 0;
    for (const [host, ms] of Object.entries(tracking.pending)) {
        if (tracking.policy.usage_day !== usageDay || (tracking.policy.usage_reset_at_ms ?? 0) !== resetAt) break;
        const seconds = Math.min(120, Math.floor(ms / 1000));
        if (!seconds) continue;
        const batch = tracking.inflight[host] ??= {
            event_id: crypto.randomUUID(), duration_seconds: seconds,
            usage_day: usageDay, usage_reset_at_ms: resetAt,
        };
        batch.usage_reset_at_ms ??= resetAt;
        try {
            await chrome.storage.session.set({ tracking });
            const response = await backendRequest(tracking, "/web-tracking/usage", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ host: host === BROWSER_USAGE ? null : host, ...batch })
            });
            if (response.status === 401) {
                await endTracking();
                return false;
            }
            if (response.ok) {
                const result = await response.json();
                if (!result.stale && result.recorded_seconds > 0) tracking.dashboardUsageChanged = true;
                delete tracking.inflight[host];
                tracking.pending[host] = ms - batch.duration_seconds * 1000;
                if (tracking.pending[host] === 0) delete tracking.pending[host];
                if (result.paused) {
                    tracking.policy.manual_locked = true;
                    tracking.pending = {};
                    tracking.inflight = {};
                    return true;
                }
                if (result.replayed || result.stale) {
                    await chrome.storage.session.set({ tracking });
                    if (!await refreshActivePolicy(tracking)) return false;
                    continue;
                }
                if (result.remaining_seconds === 0 || result.daily_remaining === 0) {
                    delete tracking.pending[host];
                    if (result.remaining_seconds === 0) {
                        tracking.policy.expired = [...new Set([...(tracking.policy.expired || []), host])];
                        tracking.policy.expired_usage ??= {};
                        tracking.policy.expired_usage[host] = result.used_seconds;
                    }
                    if (result.daily_remaining === 0) {
                        tracking.policy.daily_remaining = 0;
                        tracking.policy.daily_used_seconds = result.daily_used_seconds;
                    }
                    await chrome.storage.session.set({ tracking });
                    await installTrackingPolicy(tracking);
                    if (!await refreshActivePolicy(tracking)) return false;
                } else {
                    if (Number.isFinite(result.remaining_seconds)) {
                        tracking.policy.remaining ??= {};
                        tracking.policy.remaining[host] = result.remaining_seconds;
                    }
                    if (Number.isFinite(result.daily_remaining)) tracking.policy.daily_remaining = result.daily_remaining;
                }
            } else if (response.status === 403 || response.status === 422) {
                delete tracking.inflight[host];
                delete tracking.pending[host];
                await chrome.storage.session.set({ tracking });
                if (!await refreshActivePolicy(tracking)) return false;
            }
        } catch {
            // Try again on the next event.
        }
    }
    return true;
}

async function track(observation, { flush = false, refresh = false } = {}) {
    await removeExpiredRules();
    const tracking = await activeTracking();
    if (!tracking) return;
    const elapsed = tracking.clockOrigin === performance.timeOrigin
        ? observation.tick - tracking.tick : observation.at - tracking.since;
    tracking.since = observation.at;
    tracking.tick = observation.tick;
    tracking.clockOrigin = performance.timeOrigin;
    const page = await observation.page;
    if (refresh || tracking.policy.manual_locked && page?.used
        || policyTime(observation.tick, observation.at) >= (tracking.policy.usage_day_end_ms ?? Infinity)
        || page && tracking.observedHost !== page.host) {
        if (!await refreshActivePolicy(tracking)) return;
    }
    const policy = tracking.policy;
    const now = policyTime(observation.tick, observation.at);
    // A late alarm can fire after resume. Start a fresh sample instead of charging the gap.
    const duration = elapsed > 0 && elapsed <= MAX_SAMPLE_MS ? elapsed : 0;
    const from = Math.max(now - duration, policy.usage_day_start_ms ?? -Infinity, policy.usage_reset_at_ms ?? -Infinity);
    const to = Math.min(now, policy.usage_day_end_ms ?? Infinity);
    if (tracking.active && !policy.manual_locked && !curfewActive(policy) && to > from) {
        tracking.pending[tracking.active] = (tracking.pending[tracking.active] || 0) + to - from;
    }
    const pendingTotal = Object.values(tracking.pending).reduce((total, ms) => total + ms, 0);
    const nowAtLimit = Object.entries(tracking.pending).some(([host, ms]) =>
        ms >= (policy.remaining?.[host] ?? Infinity) * 1000
    ) || pendingTotal >= (policy.daily_remaining ?? Infinity) * 1000;
    if ((flush || pendingTotal >= USAGE_BATCH_MS || nowAtLimit) && !await sendPendingUsage(tracking)) return;
    const address = page && new URL(page.url);
    tracking.active = usageTarget(page, address, tracking);
    tracking.observedHost = page?.host || "";
    await chrome.storage.session.set({ tracking });
    await enforceActivePage(page, tracking);
    // Keep acknowledgments from earlier tab events until the dashboard can read the updated total.
    if (tracking.dashboardUsageChanged && address?.origin === tracking.origin && isChildDashboard(address)
        && !Object.values(tracking.pending).some(ms => ms >= 1000)) {
        const delivered = await chrome.tabs.sendMessage(page.id, { type: "web-usage-synced" }, { frameId: 0 })
            .catch(() => false);
        if (delivered === true) {
            delete tracking.dashboardUsageChanged;
            await chrome.storage.session.set({ tracking });
        }
    }
}

async function reportBlockedAdultHost(tracking, host) {
    try {
        const response = await backendRequest(tracking, "/web-tracking/alert", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ host })
        });
        if (response.status === 401) await endTracking();
    } catch (error) {
        console.warn("Lỗi gửi cảnh báo web", error);
    }
}

function isChildDashboard(address) {
    return ["/child/", "/child/index.html"].includes(address.pathname);
}

async function connect(message, sender, observation) {
    const page = new URL(sender.url);
    if (sender.frameId !== 0 || !isChildDashboard(page)) return "unavailable";
    const { origin } = await serverSettings(true);
    if (!origin) return "unconfigured";
    if (page.origin !== origin) return "origin-mismatch";
    const expiration = WEB_TOKEN.exec(message.token)?.[1];
    if (!expiration) return "session-expired";
    const old = await activeTracking();
    const sameProfile = old?.token.split(".")[0] === message.token.split(".")[0];
    const tracking = sameProfile
        ? { ...old, token: message.token }
        : { origin, token: message.token, since: observation.at, pending: {} };
    const status = await refreshPolicy(tracking);
    if (status !== "connected") return status;
    await chrome.storage.session.set({ tracking });
    await ensureUsageAlarm();
    await track(observation);
    return "connected";
}

async function reportContentWarning(sender) {
    const tracking = await activeTracking();
    if (!tracking) return false;
    const page = await activePage();
    const host = hostname(sender.url);
    if (!page?.used || page.id !== sender.tab.id || !host || page.host !== host
        || new URL(page.url).origin === tracking.origin) return false;
    const platform = host === "youtube.com" || host.endsWith(".youtube.com");
    if (platform) {
        const url = new URL(page.url);
        const video = (url.pathname === "/watch" && url.searchParams.get("v"))
            || /^\/(?:shorts|live)\/[^/]+\/?$/.test(url.pathname);
        if (!video) return true;
    }
    const classified = tracking.policy.classified || [];
    if (accessKind(host, tracking.policy) || (!platform && (
        host.endsWith(".edu") || host.endsWith(".edu.vn")
        || classified.some(domain => host === domain || host.endsWith("." + domain))
    ))) return true;

    try {
        const response = await backendRequest(tracking, "/web-tracking/content-warning", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ host })
        });
        if (response.status === 401) await endTracking();
        return response.ok;
    } catch {
        return false;
    }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type === "get-server" && sender.url === chrome.runtime.getURL("options.html")) {
        enqueue(() => serverSettings(true)).then(respond);
        return true;
    }
    if (message.type === "set-server" && sender.url === chrome.runtime.getURL("options.html")) {
        enqueue(() => setTrustedServer(message.origin)).then(respond);
        return true;
    }
    if (message.type === "suspected-adult-content" && sender.frameId === 0 && sender.tab?.active && sender.url) {
        enqueue(() => reportContentWarning(sender)).then(handled => respond({ handled: handled === true }));
        return true;
    }
    if (message.type === "pulse" && sender.tab?.active) {
        enqueueTracking({ inputTab: message.input && sender.frameId === 0 ? sender.tab.id : undefined });
        return;
    }
    if (message.type === "dashboard-system-state" && sender.frameId === 0 && sender.url) {
        const address = new URL(sender.url);
        if (!isChildDashboard(address)) return;
        serverSettings().then(async ({ origin }) => {
            respond(origin === address.origin ? await chrome.idle.queryState(60) : null);
        }).catch(() => respond(null));
        return true;
    }
    if (message.type === "connect" && sender.url) {
        const observation = observePage();
        enqueue(() => connect(message, sender, observation)).then(status => respond({
            status: status || "unavailable",
        }));
        return true;
    }
    if (message.type === "blocked-page" && sender.url?.startsWith(chrome.runtime.getURL("blocked.html") + "?")) {
        enqueue(async () => {
            const { origin } = await serverSettings();
            if (!origin) return null;
            await removeExpiredRules();
            const tracking = await activeTracking();
            const params = new URL(sender.url).searchParams;
            const kind = params.get("kind");
            const host = hostname("https://" + params.get("host"));
            if (tracking && kind === "adult" && host) await reportBlockedAdultHost(tracking, host);
            return {
                origin,
                used_seconds: kind === "daily"
                    ? tracking?.policy.daily_used_seconds : tracking?.policy.expired_usage?.[host]
            };
        }).then(respond);
        return true;
    }
});

chrome.runtime.onInstalled.addListener(() => enqueue(async () => {
    // Replace the extension's previous usage alarm when updating.
    await chrome.alarms.clearAll();
    await initializeRules();
}));
chrome.runtime.onStartup.addListener(() => enqueue(initializeRules));
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
chrome.tabs.onActivated.addListener(() => enqueueTracking({ flush: true }));
chrome.tabs.onUpdated.addListener((_tab, changes) => {
    if (changes.url || changes.audible !== undefined) enqueueTracking({ flush: true });
});
chrome.tabs.onRemoved.addListener(() => enqueueTracking({ flush: true }));
chrome.windows.onFocusChanged.addListener(windowId => enqueueTracking({ flush: true, windowId }));
chrome.idle.onStateChanged.addListener(idleState => enqueueTracking({ flush: true, idleState }));
chrome.idle.setDetectionInterval(60);
chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === ALARM) enqueueTracking({ flush: true, refresh: true });
});
