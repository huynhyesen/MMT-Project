const { randomUUID } = require("node:crypto");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const folder = path.join(__dirname, "..");
const source = readFileSync(path.join(folder, "worker.js"), "utf8");
const adultRules = JSON.parse(readFileSync(path.join(folder, "adult-rules.json"), "utf8"));
const origin = "http://127.0.0.1:8008";
const extensionOrigin = "chrome-extension://fixture/";
const token = "ab123456-cd12-34ef-5678-abcdefabcdef.1680000000." + "a".repeat(64);

function fakeBrowser(policy, { loseFirstResponse = false, trustedOrigin = origin, configuredOrigin } = {}) {
    const handlers = {};
    const writes = [];
    const storage = {};
    const persistent = { trustedOrigin };
    const policyRequests = [];
    const reports = [];
    const dashboardSyncs = [];
    const alerts = [];
    const warnings = [];
    const alarms = new Set();
    const event = name => ({ addListener(callback) { handlers[name] = callback; } });
    let installed = [];
    let now = 1000;
    let wallOffset = 0;
    let page = { id: 4, url: origin + "/child/" };
    let activity = "active";
    let focused = true;
    let waitForPolicy;
    let policyStatus = 200;
    let usageStatus = 200;
    let dashboardReady = true;

    const chrome = {
        runtime: {
            getURL: file => extensionOrigin + file,
            onMessage: event("message"), onInstalled: event("installed"), onStartup: event("startup"),
        },
        action: { onClicked: event("toolbar") },
        alarms: {
            get: async name => alarms.has(name) ? { name } : undefined,
            create: async name => { alarms.add(name); },
            clearAll: async () => alarms.clear(),
            onAlarm: event("alarm"),
        },
        windows: {
            WINDOW_ID_NONE: -1,
            getLastFocused: async () => ({ focused, id: 1 }),
            onFocusChanged: event("focus"),
        },
        idle: { queryState: async () => activity, setDetectionInterval() {}, onStateChanged: event("idle") },
        storage: Object.fromEntries(Object.entries({ session: storage, local: persistent }).map(([area, data]) => [
            area, {
                get: async key => ({ [key]: structuredClone(data[key]) }),
                set: async value => { Object.assign(data, structuredClone(value)); },
                remove: async key => { delete data[key]; },
            },
        ])),
        tabs: {
            query: async () => [{ windowId: 1, ...page }], get: async () => page,
            update: async (id, { url }) => { writes.push(url); page = { id, url }; },
            sendMessage: async (id, message, options) => {
                dashboardSyncs.push({ id, type: message.type, frameId: options.frameId, reports: reports.length });
                return dashboardReady;
            },
            onActivated: event("activated"), onUpdated: event("updated"), onRemoved: event("removed"),
        },
        declarativeNetRequest: {
            getDynamicRules: async () => structuredClone(installed),
            updateDynamicRules: async ({ removeRuleIds, addRules = [] }) => {
                installed = installed.filter(rule => !removeRuleIds.includes(rule.id)).concat(structuredClone(addRules));
            },
        },
    };
    const context = vm.createContext({
        chrome, URL, AbortSignal, console, crypto: { randomUUID }, Date: { now: () => now + wallOffset },
        performance: { now: () => now, timeOrigin: 0 },
        fetch: async (url, options) => {
            if (url === extensionOrigin + "adult-rules.json") return { json: async () => adultRules };
            if (url === extensionOrigin + "backend-config.json") {
                return { ok: configuredOrigin !== undefined, json: async () => ({ origin: configuredOrigin }) };
            }
            assert.equal(options.headers.Authorization, "Bearer " + token);
            const address = new URL(url);
            if (address.pathname === "/web-tracking/policy") {
                policyRequests.push(address.origin);
                if (waitForPolicy) {
                    const wait = waitForPolicy;
                    waitForPolicy = null;
                    await wait();
                }
                return { ok: policyStatus === 200, status: policyStatus, json: async () => structuredClone(policy) };
            }
            const payload = JSON.parse(options.body);
            if (url === origin + "/web-tracking/alert") {
                alerts.push(payload);
                return { ok: true };
            }
            if (url === origin + "/web-tracking/content-warning") {
                warnings.push(payload);
                return { ok: true };
            }
            assert.equal(url, origin + "/web-tracking/usage");
            reports.push(payload);
            if (usageStatus !== 200) return { ok: false, status: usageStatus };
            if (payload.usage_reset_at_ms !== (policy.usage_reset_at_ms ?? 0)) {
                return { ok: true, json: async () => ({ stale: true, recorded_seconds: 0 }) };
            }
            if (loseFirstResponse && reports.length === 1) throw new Error("Response lost");
            if (policy.remaining?.[payload.host] != null) {
                const recorded = Math.min(policy.remaining[payload.host], payload.duration_seconds);
                const left = policy.remaining[payload.host] - recorded;
                policy.remaining[payload.host] = left;
                if (!left) {
                    policy.expired.push(payload.host);
                    policy.expired_usage = { [payload.host]: 1800 };
                }
                return { ok: true, json: async () => ({ remaining_seconds: left, recorded_seconds: recorded }) };
            }
            return { ok: true, json: async () => ({ recorded_seconds: payload.duration_seconds }) };
        },
    });
    vm.runInContext(source, context);
    return {
        handlers, writes, reports, dashboardSyncs, alerts, warnings, policyRequests, persistent, alarms,
        tracking: () => structuredClone(storage.tracking),
        setPolicyStatus: status => { policyStatus = status; },
        setUsageStatus: status => { usageStatus = status; },
        setDashboardReady: ready => { dashboardReady = ready; },
        setConfiguredOrigin: server => { configuredOrigin = server; },
        rules: () => installed,
        navigate: (url, audible = false) => { page = { id: 4, url, audible }; },
        setActivity: state => { activity = state; },
        setFocus: active => { focused = active; },
        advance: ms => { now += ms; },
        setWallOffset: ms => { wallOffset = ms; },
        restart: () => {
            for (const key of Object.keys(storage)) delete storage[key];
            handlers.startup();
        },
        delayNextPolicy: () => {
            let started, release;
            const requested = new Promise(resolve => { started = resolve; });
            const delayed = new Promise(resolve => { release = resolve; });
            waitForPolicy = () => {
                started();
                return delayed;
            };
            return { requested, release };
        },
        settle: () => vm.runInContext("work", context),
        message: (value, sender) => new Promise(resolve => handlers.message(value, sender, resolve)),
        connect: (server = origin, frameId = 0) => new Promise(resolve => handlers.message({
            type: "connect", token
        }, { url: server + "/child/#device=fixture", frameId }, resolve)),
        configure: server => new Promise(resolve => handlers.message({
            type: "set-server", origin: server
        }, { url: extensionOrigin + "options.html" }, resolve)),
    };
}

test("the manifest exposes the notice page and attaches only the bridge to dashboard pages", () => {
    const manifest = JSON.parse(readFileSync(path.join(folder, "manifest.json"), "utf8"));
    assert.deepEqual(manifest.content_scripts[0].matches, ["http://*/child/*", "https://*/child/*"]);
    assert.equal(manifest.content_scripts[0].run_at, "document_start");
    assert.deepEqual(manifest.web_accessible_resources[0].resources, ["blocked.html"]);
    assert.equal(manifest.options_ui.page, "options.html");
});

test("an update replaces the usage alarm and retains the trusted server", async () => {
    const browser = fakeBrowser({ targets: [] });
    browser.alarms.add("previous-usage-alarm");
    browser.handlers.installed();
    await browser.settle();
    assert.deepEqual([...browser.alarms], ["web-tracking-usage"]);
    assert.equal(browser.persistent.trustedOrigin, origin);
});

test("only extension settings can set or change the trusted server", async () => {
    const nextOrigin = "http://192.168.1.20:8010";
    const browser = fakeBrowser({ targets: [], blocked: ["blocked.example"] }, { trustedOrigin: null });

    assert.equal((await browser.connect()).status, "unconfigured");
    assert.equal(browser.handlers.message(
        { type: "set-server", origin },
        { url: origin + "/child/" },
        () => assert.fail("Web pages cannot configure the extension")
    ), undefined);
    assert.deepEqual(browser.policyRequests, []);
    assert.match((await browser.configure(origin + "/parent/")).error, /HTTP/);
    assert.equal((await browser.configure(origin + "/")).origin, origin);
    assert.equal((await browser.connect(origin, 1)).status, "unavailable");
    assert.equal((await browser.connect()).status, "connected");
    assert(browser.rules().some(rule => rule.id === 1000));
    assert(browser.policyRequests.every(address => address === origin));

    assert.equal((await browser.connect(nextOrigin)).status, "origin-mismatch");
    assert(!browser.policyRequests.includes(nextOrigin));
    assert.equal((await browser.configure(nextOrigin)).origin, nextOrigin);
    assert.equal(browser.tracking(), undefined);
    assert(browser.rules().every(rule => rule.id < 200));
    browser.restart();
    await browser.settle();
    assert.equal((await browser.connect()).status, "origin-mismatch");
    assert.equal((await browser.connect(nextOrigin)).status, "connected");
    assert.equal(browser.policyRequests.at(-1), nextOrigin);
    assert.equal(browser.persistent.trustedOrigin, nextOrigin);
    assert(!JSON.stringify(browser.persistent).includes(token));
});

test("the extension connects as soon as the Agent provisions the backend address", async () => {
    const browser = fakeBrowser({ targets: [], blocked: ["blocked.example"] }, { trustedOrigin: null });
    assert.equal((await browser.connect()).status, "unconfigured");

    browser.setConfiguredOrigin(`${origin}/`);
    assert.equal((await browser.connect("https://different.example")).status, "origin-mismatch");
    assert.deepEqual(browser.policyRequests, []);
    assert.equal((await browser.connect()).status, "connected");
    assert.equal(browser.tracking().origin, origin);
    assert(browser.rules().some(rule => rule.id === 1000));
    assert.equal(browser.persistent.trustedOrigin, null);

    const nextOrigin = "http://192.168.1.20:8010";
    assert.match((await browser.configure(nextOrigin)).error, /cấu hình sẵn/);
    browser.setConfiguredOrigin(nextOrigin);
    assert.equal((await browser.connect()).status, "origin-mismatch");
    assert.equal((await browser.connect(nextOrigin)).status, "connected");
    assert.deepEqual([...new Set(browser.policyRequests)], [origin, nextOrigin]);
    assert.equal(browser.tracking().origin, nextOrigin);
});

test("an invalid provisioned address falls back to the saved options", async () => {
    const browser = fakeBrowser({ targets: [] }, { configuredOrigin: "https://other.example/child/" });
    assert.equal((await browser.connect()).status, "connected");
    assert(browser.policyRequests.length > 0 && browser.policyRequests.every(address => address === origin));
});

test("the browser redirects adult and restricted sites, passing only the domain", async () => {
    const policy = { targets: [], ask: ["lesson.example"], blocked: ["blocked.example"], adult: ["extra.example"] };
    const browser = fakeBrowser(policy);
    assert.equal((await browser.connect()).status, "connected");
    const match = browser.rules().find(rule =>
        rule.action.redirect.regexSubstitution.includes("kind=adult") &&
        new RegExp(rule.condition.regexFilter).test("https://test-p0rn.example/path?private=1") &&
        !rule.condition.requestDomains
    );
    assert(match);
    assert.equal(new RegExp(match.condition.regexFilter).exec("https://test-p0rn.example/path?private=1")[1], "test-p0rn.example");
    const hentai = browser.rules().find(rule => !rule.condition.requestDomains && rule.condition.regexFilter.includes("hentai"));
    assert(hentai.action.redirect.regexSubstitution.includes("kind=adult"));
    const pattern = new RegExp(hentai.condition.regexFilter);
    assert.equal(pattern.exec("https://sub.readhentai.example:8443/path")[1], "sub.readhentai.example");
    assert.equal(pattern.exec("https://hentailibrary.example/")[1], "hentailibrary.example");
    assert(!pattern.test("https://school.example/hentai?keyword=hentai"));
    const listed = browser.rules().find(rule => rule.condition.requestDomains?.includes("hihisex.men"));
    assert(listed.action.redirect.regexSubstitution.includes("kind=adult"));
    assert.equal(new RegExp(listed.condition.regexFilter).exec("https://www.hihisex.men/path")[1], "www.hihisex.men");
    assert(browser.rules().some(rule => rule.condition.requestDomains?.includes("extra.example")));
    const ask = browser.rules().find(rule => rule.action.redirect.regexSubstitution.includes("kind=ask"));
    assert(new RegExp(ask.condition.regexFilter).test("https://www.lesson.example/"));
    assert(!new RegExp(ask.condition.regexFilter).test("https://other.example/"));
    assert(ask.condition.excludedRequestDomains.includes("127.0.0.1"));

    const context = await browser.message({ type: "blocked-page" }, {
        url: extensionOrigin + "blocked.html?kind=adult&host=test-p0rn.example"
    });
    assert.equal(context.origin, origin);
    assert.deepEqual(browser.alerts, [{ host: "test-p0rn.example" }]);
});

test("the blocked page explains the restriction and links to the matching request in the browser", async () => {
    const elements = new Map();
    const document = { getElementById(id) {
        if (!elements.has(id)) elements.set(id, new EventTarget());
        return elements.get(id);
    } };
    const messages = [];
    vm.runInNewContext(readFileSync(path.join(folder, "blocked.js"), "utf8"), {
        document, URL, URLSearchParams, location: { search: "?kind=expired&host=lesson.example" },
        chrome: { runtime: { sendMessage: async message => {
            messages.push({ ...message });
            return { origin, used_seconds: 1800 };
        } } },
    });
    await new Promise(setImmediate);
    assert.deepEqual(messages, [{ type: "blocked-page" }]);
    assert.equal(elements.get("heading").textContent, "Trang web đã hết giờ");
    assert.equal(elements.get("domain").textContent, "lesson.example");
    assert.equal(elements.get("explanation").textContent, "Bạn có thể xin thêm thời gian cho trang này.");
    assert.equal(elements.get("used").textContent, "Đã dùng 30 phút.");
    assert.equal(elements.get("request").textContent, "Xin thêm giờ");
    assert.equal(elements.get("request").href, origin + "/child/?web_request=expired&host=lesson.example");
});

test("the worker records ordinary websites and redirects the active tab when its limit expires", async () => {
    const policy = {
        targets: ["lesson.example"], expired: [], remaining: { "lesson.example": 3 }, track_unrestricted: true
    };
    const browser = fakeBrowser(policy);
    assert.equal((await browser.connect()).status, "connected");

    browser.navigate("https://ordinary.example/");
    browser.handlers.updated(4, { url: "https://ordinary.example/" });
    await browser.settle();
    browser.advance(6000);
    browser.navigate("https://www.lesson.example/watch?private=test", true);
    browser.handlers.activated();
    await browser.settle();
    assert.deepEqual(browser.reports[0], {
        host: "ordinary.example", duration_seconds: 6, event_id: browser.reports[0].event_id, usage_reset_at_ms: 0,
    });

    browser.setActivity("idle");
    browser.advance(4000);
    browser.handlers.message({ type: "pulse" }, { tab: { active: true } });
    await browser.settle();
    assert.deepEqual(browser.reports[1], {
        host: "lesson.example", duration_seconds: 4, event_id: browser.reports[1].event_id, usage_reset_at_ms: 0,
    });
    assert.deepEqual(browser.writes, [extensionOrigin + "blocked.html?kind=expired&host=lesson.example"]);
});

test("returning to the child dashboard refreshes its clock after reporting the last tab's usage", async () => {
    const browser = fakeBrowser({ targets: [], track_unrestricted: true });
    assert.equal((await browser.connect()).status, "connected");

    browser.navigate("https://lesson.example/");
    browser.handlers.activated();
    await browser.settle();
    browser.advance(4500);
    browser.handlers.message({ type: "pulse" }, { tab: { active: true } });
    await browser.settle();
    assert.equal(browser.reports.length, 1);
    assert.equal(browser.dashboardSyncs.length, 0);

    browser.navigate(origin + "/child/");
    browser.handlers.activated();
    await browser.settle();
    assert.equal(browser.reports[0].duration_seconds, 4);
    assert.deepEqual(browser.dashboardSyncs, [{ id: 4, type: "web-usage-synced", frameId: 0, reports: 1 }]);
    assert.equal(browser.tracking().active, "");

    browser.handlers.alarm({ name: "web-tracking-usage" });
    browser.handlers.removed(33);
    await browser.settle();
    assert.equal(browser.dashboardSyncs.length, 1);
});

test("the child dashboard refreshes only after the worker retries a failed report", async () => {
    const browser = fakeBrowser({ targets: [], track_unrestricted: true }, { loseFirstResponse: true });
    await browser.connect();
    browser.navigate("https://lesson.example/");
    browser.handlers.activated();
    await browser.settle();
    browser.advance(4500);

    browser.navigate(origin + "/child/");
    browser.handlers.activated();
    await browser.settle();
    assert.equal(browser.reports.length, 1);
    assert.equal(browser.dashboardSyncs.length, 0);

    browser.handlers.alarm({ name: "web-tracking-usage" });
    await browser.settle();
    assert.deepEqual(browser.reports[1], browser.reports[0]);
    assert.deepEqual(browser.dashboardSyncs, [{ id: 4, type: "web-usage-synced", frameId: 0, reports: 2 }]);
});

test("the worker retains an earlier usage acknowledgment until the child dashboard is active", async () => {
    const browser = fakeBrowser({ targets: [], track_unrestricted: true });
    await browser.connect();
    browser.navigate("https://lesson.example/");
    browser.handlers.activated();
    await browser.settle();
    browser.advance(4500);
    browser.handlers.alarm({ name: "web-tracking-usage" });
    await browser.settle();
    assert.equal(browser.reports.length, 1);
    assert.equal(browser.dashboardSyncs.length, 0);

    browser.navigate(origin + "/child/");
    browser.handlers.activated();
    await browser.settle();
    assert.equal(browser.reports.length, 1);
    assert.deepEqual(browser.dashboardSyncs, [{ id: 4, type: "web-usage-synced", frameId: 0, reports: 1 }]);
});

test("the worker waits for a 503 retry and the last batch before telling the dashboard usage has synced", async () => {
    const browser = fakeBrowser({ targets: [], track_unrestricted: true });
    const flush = async () => {
        browser.handlers.alarm({ name: "web-tracking-usage" });
        await browser.settle();
    };
    await browser.connect();
    browser.navigate("https://lesson.example/");
    browser.handlers.activated();
    await browser.settle();
    browser.setUsageStatus(503);
    for (let attempt = 0; attempt < 5; attempt++) {
        browser.advance(35_000);
        await flush();
    }

    browser.navigate(origin + "/child/");
    browser.handlers.activated();
    await browser.settle();
    assert.equal(browser.tracking().pending["lesson.example"], 175_000);
    assert.equal(browser.dashboardSyncs.length, 0);

    browser.setUsageStatus(200);
    await flush();
    assert.deepEqual(browser.reports.at(-1), browser.reports[0]);
    await flush();
    assert.equal(browser.reports.at(-1).duration_seconds, 120);
    assert.equal(browser.dashboardSyncs.length, 0);
    await flush();
    assert.equal(browser.reports.at(-1).duration_seconds, 20);
    assert.equal(browser.dashboardSyncs.length, 1);
});

test("usage notification survives loading the child dashboard before it can listen", async () => {
    const browser = fakeBrowser({ targets: [], track_unrestricted: true });
    await browser.connect();
    browser.navigate("https://lesson.example/");
    browser.handlers.activated();
    await browser.settle();
    browser.advance(4000);

    browser.setDashboardReady(false);
    browser.navigate(origin + "/child/");
    browser.handlers.updated(4, { url: origin + "/child/" });
    await browser.settle();
    assert.equal(browser.reports.length, 1);
    assert.equal(browser.dashboardSyncs.length, 1);
    assert.equal(browser.tracking().dashboardUsageChanged, true);

    browser.setDashboardReady(true);
    await browser.connect();
    assert.equal(browser.reports.length, 1);
    assert.equal(browser.dashboardSyncs.length, 2);
    assert.equal(browser.tracking().dashboardUsageChanged, undefined);
});

test("reconnecting after restart removes old rules even when only packaged rules are needed", async () => {
    const policy = { targets: [], restriction: "curfew", blocked: ["blocked.example"] };
    const browser = fakeBrowser(policy);
    assert.equal((await browser.connect()).status, "connected");
    assert(browser.rules().some(rule => rule.id === 1001));

    policy.restriction = null;
    policy.blocked = [];
    browser.restart();
    await browser.settle();
    assert(browser.rules().some(rule => rule.id === 1000));
    assert.equal((await browser.connect()).status, "connected");
    assert(browser.rules().every(rule => rule.id < 200));
});

test("restart and expired authorization preserve active deadlines, permanent blocks and the recovery origin", async () => {
    const policy = {
        targets: [], blocked: ["blocked.example"], ask: ["ask.example"],
        restriction: "curfew", daily_remaining: 0, expired: ["expired.example"],
        curfew_end_ms: 4_000, usage_day_end_ms: 6_000,
    };
    const browser = fakeBrowser(policy);
    const blocked = id => browser.rules().some(rule => rule.id === id);
    const alarm = async () => {
        browser.handlers.alarm({ name: "web-tracking-usage" });
        await browser.settle();
    };
    assert.equal((await browser.connect()).status, "connected");
    assert(blocked(1001) && blocked(1002) && blocked(3000));

    browser.setPolicyStatus(503);
    await alarm();
    assert(browser.tracking());
    assert(blocked(1001) && blocked(1002) && blocked(3000));

    browser.setPolicyStatus(401);
    await alarm();
    assert.equal(browser.tracking(), undefined);
    browser.restart();
    await browser.settle();
    assert(blocked(1001) && blocked(1002) && blocked(3000));
    const recovery = await browser.message({ type: "blocked-page" }, {
        url: extensionOrigin + "blocked.html?kind=daily&host=example.org"
    });
    assert.equal(recovery.origin, origin);
    assert.equal(recovery.used_seconds, undefined);

    browser.advance(3500);
    await alarm();
    assert(!blocked(1001) && blocked(1002) && blocked(3000));
    browser.advance(1500);
    await alarm();
    assert(!blocked(1001) && !blocked(1002) && !blocked(3000));
    assert(blocked(1000) && blocked(2000));
});

test("the dashboard bridge reports pending and then the actual connection result", async () => {
    const handlers = {};
    const events = [];
    let resolveConnection;
    const context = {
        window: {
            addEventListener: (name, callback) => { handlers[name] = callback; },
            dispatchEvent: event => { events.push(event); },
        },
        document: { documentElement: { dataset: { dashboard: "child" } } },
        chrome: { runtime: {
            onMessage: { addListener() {} },
            sendMessage: () => new Promise(resolve => { resolveConnection = resolve; }),
        } },
        CustomEvent: class {
            constructor(type, { detail }) { Object.assign(this, { type, detail }); }
        },
    };
    vm.runInNewContext(readFileSync(path.join(folder, "connect.js"), "utf8"), context);
    const connection = handlers["web-tracking-connect"]({ detail: { requestId: 42, token } });
    assert.equal(events[0].type, "web-tracking-connect-result");
    assert.equal(events[0].detail.requestId, 42);
    assert.equal(events[0].detail.status, "pending");
    resolveConnection({ status: "connected" });
    await connection;
    assert.equal(events[1].detail.status, "connected");
    assert(!JSON.stringify(events).includes(token));
});

test("only the foreground tab is counted across connection renewals, blur and lock", async () => {
    const browser = fakeBrowser({ targets: [], track_unrestricted: true });
    browser.navigate("https://ordinary.example/");
    await browser.connect();
    browser.advance(2000);
    await browser.connect();
    browser.advance(3000);

    browser.setFocus(false);
    browser.handlers.focus(-1);
    await browser.settle();
    assert.deepEqual(browser.reports, [{
        host: "ordinary.example", duration_seconds: 5, event_id: browser.reports[0].event_id, usage_reset_at_ms: 0,
    }]);

    browser.advance(15000);
    browser.setFocus(true);
    browser.setActivity("locked");
    browser.handlers.idle("locked");
    await browser.settle();
    browser.advance(20000);
    browser.handlers.alarm({ name: "web-tracking-usage" });
    await browser.settle();
    assert.equal(browser.reports.length, 1);
});

test("foreground browser UI and websites count once, even when the machine clock changes", async () => {
    const browser = fakeBrowser({ targets: [], track_unrestricted: true, track_browser_ui: true });
    const pulse = () => browser.handlers.message({ type: "pulse" }, { tab: { id: 4, active: true }, frameId: 0 });
    await browser.connect();
    browser.advance(4000);
    browser.setWallOffset(3_600_000);
    pulse();
    await browser.settle();

    browser.navigate("https://lesson.example/page?private=1");
    browser.handlers.activated();
    await browser.settle();
    browser.advance(4000);
    browser.setWallOffset(-3_600_000);
    pulse();
    await browser.settle();

    browser.advance(70_000);
    browser.handlers.alarm({ name: "web-tracking-usage" });
    await browser.settle();
    browser.advance(4000);
    pulse();
    await browser.settle();
    assert.deepEqual(browser.reports.map(report => [report.host, report.duration_seconds]), [
        [null, 4], ["lesson.example", 4], ["lesson.example", 4],
    ]);
});

test("the extension leaves the child dashboard to its own reporter and measures other tabs", async () => {
    const browser = fakeBrowser({ targets: [], track_unrestricted: true, track_browser_pages: true, dashboard_reports_usage: true });
    await browser.connect();
    browser.advance(4500);
    browser.handlers.message({ type: "pulse" }, { tab: { id: 4, active: true }, frameId: 0 });
    await browser.settle();
    assert.equal(browser.reports.length, 0);

    browser.navigate("chrome://newtab/");
    browser.handlers.activated();
    await browser.settle();
    browser.advance(4000);
    browser.navigate("https://lesson.example/");
    browser.handlers.activated();
    await browser.settle();
    browser.advance(4000);
    browser.handlers.message({ type: "pulse" }, { tab: { id: 4, active: true }, frameId: 0 });
    await browser.settle();
    assert.deepEqual(browser.reports.map(report => [report.host, report.duration_seconds]), [[null, 4], ["lesson.example", 4]]);
});

test("trusted input on the foreground tab resumes usage while the browser idle state catches up", async () => {
    const browser = fakeBrowser({ targets: [], track_unrestricted: true });
    browser.navigate("https://lesson.example/");
    browser.setActivity("idle");
    await browser.connect();
    const input = tabId => browser.handlers.message({ type: "pulse", input: true }, {
        tab: { id: tabId, active: true }, frameId: 0,
    });
    input(5);
    await browser.settle();
    assert.equal(browser.tracking().active, "");
    input(4);
    await browser.settle();
    browser.advance(4000);
    input(4);
    await browser.settle();
    assert.equal(browser.reports[0].duration_seconds, 4);
    browser.setActivity("locked");
    browser.handlers.idle("locked");
    await browser.settle();
    input(4);
    await browser.settle();
    assert.equal(browser.tracking().active, "");
});

test("a delayed policy refresh preserves the timing of queued focus changes", async () => {
    const browser = fakeBrowser({ targets: [], track_unrestricted: true });
    await browser.connect();
    const delay = browser.delayNextPolicy();
    browser.navigate("https://lesson.example/");
    browser.handlers.activated();
    await delay.requested;
    browser.advance(1000);
    browser.setFocus(false);
    browser.handlers.focus(-1);
    browser.advance(3500);
    browser.setFocus(true);
    browser.handlers.focus(1);
    delay.release();
    await browser.settle();
    assert.deepEqual(browser.reports.map(report => report.duration_seconds), [1]);

    browser.advance(2000);
    browser.setFocus(false);
    browser.handlers.focus(-1);
    await browser.settle();
    assert.deepEqual(browser.reports.map(report => report.duration_seconds), [1, 2]);
});


test("metadata warnings send only the domain and skip classified websites", async () => {
    const browser = fakeBrowser({ targets: [], classified: ["known.example", "youtube.com"], track_unrestricted: true });
    await browser.connect();
    for (const url of [
        "https://new.example/article", "https://sub.known.example/article",
        "https://www.youtube.com/results?search_query=example", "https://www.youtube.com/watch?v=video-id",
    ]) {
        browser.navigate(url);
        const result = await browser.message({ type: "suspected-adult-content" }, {
            url, frameId: 0, tab: { id: 4, active: true },
        });
        assert.equal(result.handled, true);
    }
    assert.deepEqual(browser.warnings, [{ host: "new.example" }, { host: "youtube.com" }]);
    assert.deepEqual(browser.writes, []);
});

function contentFixture(url) {
    let tick;
    let now = 0;
    const input = {};
    const sent = [];
    const location = new URL(url);
    const document = {
        hidden: false, title: "Bài học giáo dục giới tính",
        addEventListener: (name, listener) => { input[name] = listener; },
        querySelectorAll: () => [],
        head: { querySelectorAll: () => [] },
    };
    const pulse = readFileSync(path.join(folder, "pulse.js"), "utf8");
    vm.runInNewContext(pulse, {
        document, location, URL, performance: { now: () => now },
        getComputedStyle: () => ({ visibility: "visible" }),
        setInterval: callback => { tick = callback; },
        chrome: { runtime: { sendMessage: async message => {
            sent.push(JSON.parse(JSON.stringify(message)));
            return { handled: true };
        } } },
    });
    return { document, location, sent, tick, input, advance: ms => { now += ms; } };
}

test("content interaction reports only activity and throttles repeat events", async () => {
    const { document, sent, tick, input, advance } = contentFixture("https://lesson.example/");
    input.keydown({ isTrusted: false, key: "A" });
    input.pointermove({ isTrusted: true });
    input.wheel({ isTrusted: true });
    advance(2000);
    document.hidden = true;
    input.wheel({ isTrusted: true });
    document.hidden = false;
    input.keydown({ isTrusted: true, key: "B" });
    await tick();
    advance(60_000);
    await tick();
    assert.deepEqual(sent, [
        { type: "pulse", input: true }, { type: "pulse", input: true }, { type: "pulse", input: true }, { type: "pulse" },
    ]);
});

test("visible headings supplement missing metadata and educational context reduces false alarms", async () => {
    const { document, sent, tick } = contentFixture("https://new.example/article");
    const heading = { innerText: "Tác hại của hentai", getClientRects: () => [1] };
    document.querySelectorAll = () => [heading];
    await tick();
    heading.innerText = "Danh mục hentai";
    await tick();
    await tick();
    assert.deepEqual(sent, [
        { type: "pulse" }, { type: "pulse" }, { type: "suspected-adult-content" }, { type: "pulse" },
    ]);
});

test("each new YouTube video is checked after navigation in the same tab", async () => {
    const { document, location, sent, tick } = contentFixture("https://www.youtube.com/watch?v=first");
    document.querySelectorAll = () => [{ innerText: "Danh mục video khiêu dâm", getClientRects: () => [1] }];
    await tick();
    await tick();
    location.search = "?v=second";
    await tick();
    assert.deepEqual(sent.filter(message => message.type !== "pulse"), [
        { type: "suspected-adult-content" }, { type: "suspected-adult-content" },
    ]);
});



test("a web retry reuses the same event ID and duration even when more time accrues", async () => {
    const browser = fakeBrowser({ targets: [], track_unrestricted: true }, { loseFirstResponse: true });
    await browser.connect();
    browser.navigate("https://new.example/");
    browser.handlers.activated();
    await browser.settle();
    browser.advance(17000);
    browser.handlers.alarm({ name: "web-tracking-usage" });
    await browser.settle();
    browser.advance(4000);
    browser.handlers.alarm({ name: "web-tracking-usage" });
    await browser.settle();
    assert.equal(browser.reports[0].duration_seconds, 17);
    assert.match(browser.reports[0].event_id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(browser.reports[1], browser.reports[0]);
    browser.handlers.alarm({ name: "web-tracking-usage" });
    await browser.settle();
    assert.equal(browser.reports[2].duration_seconds, 4);
    assert.notEqual(browser.reports[2].event_id, browser.reports[0].event_id);
});

test("failed usage from the previous day is excluded and only the new day portion is sent", async () => {
    const policy = {
        targets: [], track_unrestricted: true,
        usage_day: "2026-12-07", usage_day_start_ms: 0, usage_day_end_ms: 11_000,
    };
    const browser = fakeBrowser(policy, { loseFirstResponse: true });
    browser.navigate("https://lesson.example/");
    await browser.connect();

    browser.advance(7000);
    browser.handlers.alarm({ name: "web-tracking-usage" });
    await browser.settle();
    assert.equal(browser.reports[0].duration_seconds, 7);
    assert.equal(browser.reports[0].usage_day, "2026-12-07");

    browser.advance(6000);
    Object.assign(policy, {
        usage_day: "2026-12-08", usage_day_start_ms: 11_000, usage_day_end_ms: 86_411_000,
    });
    browser.setFocus(false);
    browser.handlers.focus(-1);
    await browser.settle();
    assert.equal(browser.reports.length, 2);
    assert.equal(browser.reports[1].duration_seconds, 3);
    assert.equal(browser.reports[1].usage_day, "2026-12-08");
    assert.notEqual(browser.reports[1].event_id, browser.reports[0].event_id);
});

test("a usage reset discards earlier pending time and retains the portion after reset", async () => {
    const policy = { targets: [], track_unrestricted: true, usage_reset_at_ms: 0 };
    const browser = fakeBrowser(policy);
    await browser.connect();
    browser.navigate("https://lesson.example/");
    browser.handlers.activated();
    await browser.settle();
    browser.setUsageStatus(503);
    browser.advance(5000);
    browser.handlers.alarm({ name: "web-tracking-usage" });
    await browser.settle();
    assert.equal(browser.reports[0].duration_seconds, 5);
    assert.equal(browser.reports[0].usage_reset_at_ms, 0);

    policy.usage_reset_at_ms = 8000;
    browser.setUsageStatus(200);
    browser.advance(5000);
    browser.navigate(origin + "/child/");
    browser.handlers.activated();
    await browser.settle();
    assert.equal(browser.reports.length, 2);
    assert.equal(browser.reports[1].duration_seconds, 3);
    assert.equal(browser.reports[1].usage_reset_at_ms, 8000);
    assert.notEqual(browser.reports[1].event_id, browser.reports[0].event_id);
    assert.equal(browser.dashboardSyncs.length, 1);
});
