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
                },
            });
        }
        return elements.get(id);
    }
    const context = vm.createContext({
        window, fetch, AbortSignal, Headers, URLSearchParams, CustomEvent: DashboardEvent,
        location: { origin, hash: "" },
        document: { getElementById, querySelectorAll: () => [], documentElement: { dataset: { mmtDashboard: name } } },
        localStorage: { getItem: () => null },
        setInterval() {},
        setTimeout() {},
        clearTimeout() {},
        WebSocket: class {
            constructor() { sockets.push(this); }
            close() { this.closed = true; }
        },
    });
    const run = code => vm.runInContext(code, context);
    run(readFileSync(path.join(repo, `${name}-app`, "script.js"), "utf8"));
    return { context, run, getElementById, sockets };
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

test("the child dashboard waits for a slow extension response without claiming it is missing", async () => {
    const child = dashboard("child", async () => ({ ok: true, json: async () => ({ token: "test-session" }) }));
    let finishConnect;
    child.context.chrome = {
        runtime: {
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
