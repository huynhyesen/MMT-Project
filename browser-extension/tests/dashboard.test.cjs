const assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const repo = path.join(__dirname, "..", "..");
const origin = "http://127.0.0.1:8008";

class DashboardEvent extends Event {
    constructor(type, options) {
        super(type, options);
        this.detail = options.detail;
    }
}

function dashboard(name, fetch) {
    const elements = new Map();
    const sockets = [];
    const intervals = new Map();
    let now = 0;
    let focused = true;
    const window = new EventTarget();
    window.innerWidth = 1024;
    function getElementById(id) {
        if (!elements.has(id)) {
            const classes = new Set();
            elements.set(id, {
                textContent: "",
                classList: {
                    add: value => classes.add(value),
                    remove: value => classes.delete(value),
                    contains: value => classes.has(value),
                    toggle: (value, force) => force ? classes.add(value) : classes.delete(value),
                },
                style: {},
                addEventListener() {},
            });
        }
        return elements.get(id);
    }
    const context = vm.createContext({
        window, fetch, AbortSignal, Headers, URL, URLSearchParams, Event, CustomEvent: DashboardEvent, crypto: webcrypto,
        location: { origin, href: `${origin}/${name}/`, hash: "" },
        navigator: { userAgent: "Chrome/137.0" },
        document: Object.assign(new EventTarget(), {
            getElementById, hasFocus: () => focused, querySelectorAll: () => [], documentElement: { dataset: { dashboard: name } },
        }),
        localStorage: { getItem: () => null },
        performance: { now: () => now },
        setInterval: (callback, delay) => { intervals.set(delay, callback); },
        setTimeout() {},
        clearTimeout() {},
        WebSocket: class {
            constructor() { sockets.push(this); }
            close() { this.closed = true; }
        },
    });
    const run = code => vm.runInContext(code, context);
    run(readFileSync(path.join(repo, "backend", "app", "assets", "dashboard.js"), "utf8"));
    run(readFileSync(path.join(repo, `${name}-app`, "script.js"), "utf8"));
    return { context, run, getElementById, sockets, intervals,
        advance: ms => { now += ms; }, setFocus: value => { focused = value; } };
}

test("the parent dashboard reloads requests and alerts after reconnecting and opening their tabs", () => {
    const parent = dashboard("parent");
    const updates = [];
    parent.context.updates = updates;
    parent.run(`
        fetchRequests = () => updates.push("requests");
        fetchAlerts = () => updates.push("alerts");
        initWebSocket();
    `);
    parent.sockets[0].onopen();
    parent.run('switchParentTab("requests"); switchParentTab("alerts");');
    assert.deepEqual(updates, ["requests", "alerts", "requests", "alerts"]);
});

test("the parent rule list refreshes the selected child's approved limit and remaining time", async () => {
    const calls = [];
    const cards = [];
    let remaining = "Còn 29 phút 43 giây";
    const parent = dashboard("parent", async url => {
        calls.push(url);
        const applied = url.endsWith("?child_id=1");
        return { ok: true, json: async () => [{
            id: applied ? "daily:youtube.com" : "saved-youtube-rule",
            rule_type: "WEBSITE", target_value: "youtube.com", action: applied ? "ALLOW" : "ASK",
            time_limit_minutes: applied ? 30 : 60, remaining_formatted: remaining,
        }] };
    });
    parent.context.document.createElement = () => ({});
    parent.getElementById("rules-list").appendChild = card => cards.push(card.innerHTML);
    const scope = parent.getElementById("rules-scope");
    scope.value = "child";
    parent.run('selectedChildId = 1; switchParentTab("rules");');
    await new Promise(setImmediate);
    assert.equal(calls.at(-1), origin + "/rules/?child_id=1");
    assert.match(cards.at(-1), /Giới hạn: 30 phút · Còn 29 phút 43 giây/);
    assert.doesNotMatch(cards.at(-1), /deleteRule/);

    remaining = "Còn 29 phút 40 giây";
    parent.run("refreshVisibleUsage()");
    await new Promise(setImmediate);
    assert.match(cards.at(-1), /Còn 29 phút 40 giây/);

    scope.value = "configured";
    await parent.run("fetchRules()");
    assert.equal(calls.at(-1), origin + "/rules/");
    assert.match(cards.at(-1), /Tối đa khi duyệt: 60 phút/);
    assert.match(cards.at(-1), /deleteRule/);
});

test("an expired child session hides prior details, closes its socket and prompts for PIN", async () => {
    const child = dashboard("child", async () => ({ ok: false, status: 401 }));
    child.run(`
        currentChild = { id: 1, name: "Test" };
        testingPrompts = [];
        openChildLoginModal = expired => testingPrompts.push(expired);
        fetchChildRequests = () => {};
        initWebSocket();
    `);
    await child.run("fetchUsageStats()");
    assert.equal(child.run("currentChild"), null);
    assert.equal(child.getElementById("child-name").textContent, "Cần đăng nhập");
    assert(child.getElementById("child-dashboard-content").classList.contains("hidden"));
    assert(child.sockets[0].closed);
    assert.deepEqual(Array.from(child.run("testingPrompts")), [true]);
});

test("the child dashboard applies the latest manual lock state after reconnecting", () => {
    const child = dashboard("child");
    const overlay = child.getElementById("emergency-lock-overlay");
    const snapshot = (socket, locked, revision) => socket.onmessage({ data: JSON.stringify({
        type: "MACHINE_LOCK_STATE", locked, manual_lock_revision: revision,
    }) });
    child.run("currentChild = { id: 1 }; initWebSocket()");
    snapshot(child.sockets[0], true, 2);
    snapshot(child.sockets[0], false, 1);
    assert(!overlay.classList.contains("hidden"));

    child.run("initWebSocket()");
    snapshot(child.sockets[1], false, 3);
    snapshot(child.sockets[0], true, 4);
    assert(overlay.classList.contains("hidden"));
});

test("a website denial stays in the opened tab and only offers permitted requests", async () => {
    const reason = "<img src=x> Trang này cần xin phép.";
    const cases = [
        [{}, [], []],
        [{ requires_permission: true }, ["Xin phép"], ["?web_request=ask&host=lesson.example"]],
        [{ is_expired: true, time_limit_minutes: 15 }, ["Xin thêm giờ"], ["?web_request=expired&host=lesson.example"]],
        [{ is_expired: true }, ["Xin thêm giờ"], ["?web_request=daily"]],
        [{ requires_permission: true, target: "javascript:alert(1)" }, [], []],
    ];
    for (const [rules, labels, queries] of cases) {
        const child = dashboard("child", async (url, options) => {
            assert.equal(url, origin + "/check-permission/");
            assert.deepEqual(JSON.parse(options.body), { target: "lesson.example", rule_type: "WEBSITE" });
            return { ok: true, json: async () => ({ allowed: false, reason, target: "lesson.example", ...rules }) };
        });
        const element = name => ({
            name, children: [], append(...children) { this.children.push(...children); },
            replaceChildren(...children) { this.children = children; },
            set innerHTML(_) { assert.fail("The permission explanation must be rendered as text"); },
        });
        const page = { head: element("head"), body: element("body"), documentElement: {}, createElement: element };
        child.context.window.open = () => ({ document: page, close: assert.fail, location: { replace: assert.fail } });

        await child.run('openWebsite("https://lesson.example/path?private=1")');
        const [heading, host, explanation, actions] = page.body.children[0].children;
        assert.equal(heading.textContent, "Trang web đang bị chặn");
        assert.equal(host.textContent, "lesson.example");
        assert.equal(explanation.textContent, reason);
        assert.deepEqual(actions.children.map(link => link.textContent), [...labels, "Về Góc Của Con"]);
        assert.deepEqual(actions.children.map(link => link.href), [...queries, ""].map(query => origin + "/child/" + query));
    }
});

test("the child dashboard waits for a slow extension response without claiming it is missing", async () => {
    const child = dashboard("child", async () => ({ ok: true, json: async () => ({ token: "test-session" }) }));
    let finishConnect;
    child.context.chrome = {
        runtime: {
            onMessage: { addListener() {} },
            sendMessage(message) {
                assert.equal(message.type, "connect");
                assert.equal(message.token, "test-session");
                return new Promise(resolve => { finishConnect = resolve; });
            },
        },
    };
    child.run(readFileSync(path.join(repo, "browser-extension", "connect.js"), "utf8"));
    child.run("currentChild = { id: 1 };");
    await child.run("connectWebTracking()");
    const status = child.getElementById("web-tracking-status");
    assert.match(status.textContent, /Đang kết nối/);
    assert.equal(typeof finishConnect, "function");
    finishConnect({ status: "connected" });
    await new Promise(setImmediate);
    assert.match(status.textContent, /đang lọc web và đếm giờ/);
});

test("a visible child dashboard reconnects browser tracking immediately", async () => {
    const child = dashboard("child");
    const actions = [];
    child.context.actions = actions;
    child.run(`
        fetchActiveChild = async () => { currentChild = { id: 1 }; };
        connectWebTracking = () => actions.push("connect");
        fetchUsageStats = () => actions.push("usage");
        fetchAllowedRules = () => {};
        fetchChildRequests = () => {};
    `);
    child.context.window.dispatchEvent(new Event("DOMContentLoaded"));
    await new Promise(setImmediate);
    assert.deepEqual(actions, ["connect", "usage"]);

    child.context.document.hidden = true;
    child.context.document.dispatchEvent(new Event("visibilitychange"));
    assert.deepEqual(actions, ["connect", "usage"]);

    child.context.document.hidden = false;
    child.context.document.dispatchEvent(new Event("visibilitychange"));
    assert.deepEqual(actions, ["connect", "usage", "connect", "usage"]);
});

test("the child's allowed list refreshes exact seconds and ignores an older limit response", async () => {
    const rule = (limit, used) => ({
        action: "ALLOW", rule_type: "WEBSITE", target_value: "youtube.com", time_limit_minutes: limit,
        used_seconds: used, remaining_formatted: "Còn 25 phút", is_expired: false,
    });
    const response = data => ({ ok: true, json: async () => [data] });
    let current = rule(30, 321);
    let releaseOlder;
    let delay = false;
    const child = dashboard("child", async url => {
        assert.equal(url, origin + "/rules/");
        if (delay) {
            delay = false;
            return new Promise(resolve => { releaseOlder = () => resolve(response(rule(30, 321))); });
        }
        return response(current);
    });
    child.run(`
        currentChild = { id: 1 };
        connectWebTracking = () => {};
        fetchUsageStats = () => {};
        switchChildTab("allowed");
    `);
    await new Promise(setImmediate);
    const list = child.getElementById("allowed-list");
    assert.match(list.innerHTML, /Còn 24 phút 39 giây/);
    assert.match(list.innerHTML, /Giới hạn: 30 phút/);

    delay = true;
    const older = child.run("fetchAllowedRules()");
    current = rule(20, 321);
    child.run('handleWebSocketMessage({ type: "LIMIT_UPDATED" });');
    await new Promise(setImmediate);
    assert.match(list.innerHTML, /Còn 14 phút 39 giây/);
    releaseOlder();
    await older;
    assert.match(list.innerHTML, /Giới hạn: 20 phút/);

    current = rule(20, 325);
    const event = new Event("web-tracking-usage-synced", { cancelable: true });
    child.context.window.dispatchEvent(event);
    await new Promise(setImmediate);
    assert(event.defaultPrevented);
    assert.match(list.innerHTML, /Còn 14 phút 35 giây/);
});

test("the dashboard replaces a stale countdown once browser usage has been saved", async () => {
    let remaining = 1200;
    const child = dashboard("child", async url => {
        assert.equal(url, origin + "/usage-stats/");
        return { ok: true, json: async () => ({ daily_limit_minutes: 20, remaining_seconds: remaining }) };
    });
    let onMessage;
    child.context.chrome = { runtime: { onMessage: { addListener: listener => { onMessage = listener; } } } };
    child.run(readFileSync(path.join(repo, "browser-extension", "connect.js"), "utf8"));
    const notifyUsage = expected => onMessage({ type: "web-usage-synced" }, {}, acknowledged => {
        assert.equal(acknowledged, expected);
    });
    notifyUsage(false);
    child.run("currentChild = { id: 1 }");
    await child.run("fetchUsageStats()");
    const clock = child.getElementById("countdown-display");
    assert.equal(clock.textContent, "00:20:00");

    remaining = 1196;
    child.context.document.hidden = true;
    notifyUsage(false);
    await new Promise(setImmediate);
    assert.equal(clock.textContent, "00:20:00");
    child.context.document.hidden = false;
    notifyUsage(true);
    await new Promise(setImmediate);
    assert.equal(clock.textContent, "00:19:56");
});

test("the countdown uses elapsed time between samples and pauses on a machine lock", async () => {
    let stats = { daily_limit_minutes: 20, remaining_seconds: 1200, latest_usage_age_ms: 0 };
    const child = dashboard("child", async () => ({ ok: true, json: async () => stats }));
    const clock = child.getElementById("countdown-display");
    child.run("currentChild = { id: 1 }");
    await child.run("fetchUsageStats()");
    child.advance(3500);
    child.run("renderCountdownDisplay()");
    assert.equal(clock.textContent, "00:19:57");

    stats = { ...stats, remaining_seconds: 1196, manual_locked: true };
    await child.run("fetchUsageStats()");
    child.advance(3000);
    child.run("renderCountdownDisplay()");
    assert.equal(clock.textContent, "00:19:56");

    stats = { ...stats, remaining_seconds: 1193, manual_locked: false };
    await child.run("fetchUsageStats()");
    child.advance(20_000);
    child.run("renderCountdownDisplay()");
    assert.equal(clock.textContent, "00:19:53");
});

test("a focused child dashboard reports usage and updates the countdown without an extension", async () => {
    const reports = [];
    let used = 0;
    const child = dashboard("child", async (url, options) => {
        if (url === origin + "/web-tracking/session") {
            return { ok: true, json: async () => ({
                token: "dashboard-token", dashboard_reports_usage: true, usage_day: "2026-12-20", usage_reset_at_ms: 42,
            }) };
        }
        if (url === origin + "/web-tracking/usage") {
            assert.equal(options.headers.Authorization, "Bearer dashboard-token");
            const batch = JSON.parse(options.body);
            reports.push(batch);
            if (reports.length === 1) return { ok: false, status: 503 };
            used += batch.duration_seconds;
            return { ok: true, json: async () => ({ daily_remaining: 1200 - used }) };
        }
        assert.equal(url, origin + "/usage-stats/");
        return { ok: true, json: async () => ({ daily_limit_minutes: 20, remaining_seconds: 1200 - used }) };
    });
    child.run(`
        fetchActiveChild = async () => { currentChild = { id: 1 }; };
        fetchAllowedRules = () => {};
        fetchChildRequests = () => {};
    `);
    child.context.window.dispatchEvent(new Event("DOMContentLoaded"));
    await new Promise(setImmediate);
    const sample = child.intervals.get(3000);

    child.advance(3000);
    await sample();
    child.advance(3000);
    await sample();
    await new Promise(setImmediate);
    assert.deepEqual(reports, [reports[0], reports[0]]);
    assert.deepEqual(reports[0], {
        host: null, dashboard: true, duration_seconds: 3, event_id: reports[0].event_id,
        usage_day: "2026-12-20", usage_reset_at_ms: 42,
    });
    assert.match(reports[0].event_id, /^[0-9a-f]{32}$/);
    assert.equal(child.getElementById("countdown-display").textContent, "00:19:57");

    child.setFocus(false);
    child.context.window.dispatchEvent(new Event("blur"));
    child.advance(3000);
    await sample();
    child.setFocus(true);
    child.advance(60_000);
    await sample();
    child.run("renderCountdownDisplay()");
    assert.equal(reports.length, 2);
    assert.equal(child.getElementById("countdown-display").textContent, "00:19:57");
    assert.equal(child.getElementById("countdown-status").textContent, "Tạm dừng vì chưa có thao tác");
});
