const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const repo = path.join(__dirname, "..", "..");
const origin = "http://127.0.0.1:8008";

class DashboardEvent extends Event {
    constructor(type, { detail }) {
        super(type);
        this.detail = detail;
    }
}

function dashboard(name, fetch) {
    const elements = new Map();
    const sockets = [];
    let now = 0;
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
        window, fetch, AbortSignal, Headers, URL, URLSearchParams, Event, CustomEvent: DashboardEvent,
        location: { origin, href: `${origin}/${name}/`, hash: "" },
        document: Object.assign(new EventTarget(), {
            getElementById, querySelectorAll: () => [], documentElement: { dataset: { dashboard: name } },
        }),
        localStorage: { getItem: () => null },
        performance: { now: () => now },
        setInterval() {},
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
    return { context, run, getElementById, sockets, advance: ms => { now += ms; } };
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
