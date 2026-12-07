const ALARM = "mmt-web-usage";
const HOST_CAPTURE = "^https?://([a-z0-9.-]+)(?::[0-9]+)?(?:[/?#].*)?$";
const MAX_SAMPLE_MS = 35_000;
let work = Promise.resolve();
let adultRules;

function enqueue(task) {
    work = work.then(task).catch(error => console.warn("MMT web policy", error));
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

async function browserRules(policy, origin) {
    const result = [];
    for (const [index, rule] of (await packagedAdultRules()).entries()) {
        const { requestDomains, regexFilter } = rule.condition;
        // The first group contains just the domain, and the rest of the URL is discarded.
        const capture = regexFilter
            ? "^https?://(" + regexFilter.slice("^https?://".length, -"[:/]".length) + ")(?::[0-9]+)?(?:[/?#].*)?$"
            : HOST_CAPTURE;
        result.push(redirectRule(100 + index, 5, "adult", requestDomains
            ? { regexFilter: capture, requestDomains }
            : { regexFilter: capture }));
    }
    const adult = domains(policy.adult);
    for (let start = 0; start < adult.length; start += 350) {
        result.push(redirectRule(200 + start / 350, 5, "adult", {
            regexFilter: HOST_CAPTURE, requestDomains: adult.slice(start, start + 350)
        }));
    }

    if (!origin) return result;
    const serverHost = new URL(origin).hostname;
    const exclusions = serverHost.startsWith("[") ? {} : { excludedRequestDomains: [serverHost] };
    const blocked = domains(policy.blocked);
    if (blocked.length) result.push(redirectRule(1000, 4, "blocked", {
        regexFilter: HOST_CAPTURE, requestDomains: blocked, ...exclusions
    }));
    if (["curfew", "daily"].includes(policy.restriction)) {
        result.push(redirectRule(1001, 3, policy.restriction, { regexFilter: HOST_CAPTURE, ...exclusions }));
    }
    for (const [kind, id] of [["ask", 2000], ["expired", 3000]]) {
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

async function installPolicy(policy, origin) {
    const rules = await browserRules(policy, origin);
    // Startup updates only the packaged rules. A connected policy must reconcile all rules.
    const desired = JSON.stringify({ origin, rules });
    const { installedRules } = await chrome.storage.session.get("installedRules");
    if (desired === installedRules) return;
    const previous = await chrome.declarativeNetRequest.getDynamicRules();
    const owned = previous.filter(rule => rule.id >= 100 && rule.id < 4000 || rule.id === 10001);
    // On browser restart retain the last downloaded restrictions until a fresh PIN session connects.
    const removeRuleIds = owned.filter(rule => origin || (rule.id < 200)).map(rule => rule.id);
    await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules: rules });
    await chrome.storage.session.set({ installedRules: desired });
}

async function activePage({ windowId, idleState } = {}) {
    if (windowId === chrome.windows.WINDOW_ID_NONE || idleState === "locked") return null;
    const [activity, window, [tab]] = await Promise.all([
        idleState ?? chrome.idle.queryState(60),
        windowId === undefined ? chrome.windows.getLastFocused() : { focused: true, id: windowId },
        chrome.tabs.query(windowId === undefined
            ? { active: true, lastFocusedWindow: true }
            : { active: true, windowId }),
    ]);
    if (activity === "locked" || !window.focused || tab?.windowId !== window.id) return null;
    const host = hostname(tab.url);
    if (!host) return null;
    return {
        id: tab.id, host, url: tab.url,
        used: activity !== "idle" || (tab.audible && !tab.mutedInfo?.muted)
    };
}

function observePage(options) {
    // Read the foreground state before earlier policy requests can delay this event.
    const at = Date.now();
    return { at, page: activePage(options).catch(() => null) };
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
    if (policy.restriction) return policy.restriction;
    if (policy.ask?.includes(host)) return "ask";
    if (policy.expired?.includes(host)) return "expired";
    return "";
}

async function enforceActivePage(page, tracking) {
    if (!page || new URL(page.url).origin === tracking.origin) return;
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
        if (!response.ok) return false;
        const policy = await response.json();
        if (!Array.isArray(policy.targets)) return false;
        if (tracking.policy?.usage_day !== policy.usage_day) {
            tracking.pending = {};
            tracking.inflight = {};
        }
        tracking.policy = policy;
        await installPolicy(policy, tracking.origin);
        return true;
    } catch (error) {
        console.warn("MMT policy refresh", error);
        return false;
    }
}

async function sendPendingUsage(tracking) {
    tracking.inflight ??= {};
    const usageDay = tracking.policy.usage_day;
    for (const [host, ms] of Object.entries(tracking.pending)) {
        if (tracking.policy.usage_day !== usageDay) break;
        const seconds = Math.min(120, Math.floor(ms / 1000));
        if (!seconds) continue;
        const batch = tracking.inflight[host] ??= {
            event_id: crypto.randomUUID(), duration_seconds: seconds, usage_day: usageDay,
        };
        try {
            await chrome.storage.session.set({ tracking });
            const response = await backendRequest(tracking, "/web-tracking/usage", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ host, ...batch })
            });
            if (response.status === 401) {
                await chrome.storage.session.remove("tracking");
                return false;
            }
            if (response.ok) {
                const result = await response.json();
                delete tracking.inflight[host];
                tracking.pending[host] = ms - batch.duration_seconds * 1000;
                if (tracking.pending[host] === 0) delete tracking.pending[host];
                if (result.replayed || result.stale) {
                    await chrome.storage.session.set({ tracking });
                    await refreshPolicy(tracking);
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
                        tracking.policy.restriction = "daily";
                        tracking.policy.daily_used_seconds = result.daily_used_seconds;
                    }
                    await chrome.storage.session.set({ tracking });
                    await installPolicy(tracking.policy, tracking.origin);
                    await refreshPolicy(tracking);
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
                await refreshPolicy(tracking);
            }
        } catch {
            // Try again on the next event.
        }
    }
    return true;
}

async function track(observation, { flush = false, refresh = false } = {}) {
    const { tracking } = await chrome.storage.session.get("tracking");
    if (!tracking) return;
    const now = observation.at;
    const since = Math.max(tracking.since, now - MAX_SAMPLE_MS);
    tracking.since = now;
    const page = await observation.page;
    if (refresh || now >= (tracking.policy.usage_day_end_ms ?? Infinity)
        || page && tracking.observedHost !== page.host) {
        await refreshPolicy(tracking);
    }
    const policy = tracking.policy;
    const from = Math.max(since, policy.usage_day_start_ms ?? -Infinity);
    const to = Math.min(now, policy.usage_day_end_ms ?? Infinity);
    if (tracking.active && to > from) {
        tracking.pending[tracking.active] = (tracking.pending[tracking.active] || 0) + to - from;
    }
    const pendingTotal = Object.values(tracking.pending).reduce((total, ms) => total + ms, 0);
    const nowAtLimit = Object.entries(tracking.pending).some(([host, ms]) =>
        ms >= (policy.remaining?.[host] ?? Infinity) * 1000
    ) || pendingTotal >= (policy.daily_remaining ?? Infinity) * 1000;
    if ((flush || pendingTotal >= 30_000 || nowAtLimit) && !await sendPendingUsage(tracking)) return;
    const host = page?.host || "";
    const eligible = page?.used && new URL(page.url).origin !== tracking.origin && !accessKind(host, tracking.policy);
    tracking.active = eligible && (tracking.policy.track_unrestricted || tracking.policy.targets?.includes(host)) ? host : "";
    tracking.observedHost = host;
    await chrome.storage.session.set({ tracking });
    await enforceActivePage(page, tracking);
}

async function reportBlockedAdultHost(tracking, host) {
    try {
        await backendRequest(tracking, "/web-tracking/alert", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ host })
        });
    } catch (error) {
        console.warn("MMT alert delivery", error);
    }
}

async function connect(message, sender, observation) {
    const page = new URL(sender.url);
    if (page.origin !== message.origin || !["/child/", "/child/index.html"].includes(page.pathname)) return false;
    if (!/^[0-9a-f-]{36}\.[0-9]{1,12}\.[0-9a-f]{64}$/.test(message.token)) return false;
    const { tracking: old } = await chrome.storage.session.get("tracking");
    if (old && old.origin !== message.origin) return false;
    const sameProfile = old?.token.split(".")[0] === message.token.split(".")[0];
    const tracking = sameProfile
        ? { ...old, token: message.token }
        : { origin: message.origin, token: message.token, since: observation.at, pending: {} };
    if (!await refreshPolicy(tracking)) return false;
    await chrome.storage.session.set({ tracking });
    if (!(await chrome.alarms.get(ALARM))) await chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
    await track(observation);
    return true;
}

async function reportContentWarning(sender) {
    const { tracking } = await chrome.storage.session.get("tracking");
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
        return response.ok;
    } catch {
        return false;
    }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message.type === "suspected-adult-content" && sender.frameId === 0 && sender.tab?.active && sender.url) {
        enqueue(() => reportContentWarning(sender)).then(handled => respond({ handled: handled === true }));
        return true;
    }
    if (message.type === "pulse" && sender.tab?.active) {
        enqueueTracking();
        return;
    }
    if (message.type === "connect" && sender.url) {
        const observation = observePage();
        enqueue(() => connect(message, sender, observation)).then(connected => respond({ connected: connected === true }));
        return true;
    }
    if (message.type === "blocked-page" && sender.url?.startsWith(chrome.runtime.getURL("blocked.html") + "?")) {
        enqueue(async () => {
            const { tracking } = await chrome.storage.session.get("tracking");
            const host = hostname("https://" + message.host);
            if (tracking && message.kind === "adult" && host) await reportBlockedAdultHost(tracking, host);
            if (!tracking) return null;
            return {
                origin: tracking.origin,
                used_seconds: message.kind === "daily"
                    ? tracking.policy.daily_used_seconds : tracking.policy.expired_usage?.[host]
            };
        }).then(respond);
        return true;
    }
});

chrome.runtime.onInstalled.addListener(() => enqueue(() => installPolicy({}, null)));
chrome.runtime.onStartup.addListener(() => enqueue(() => installPolicy({}, null)));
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
