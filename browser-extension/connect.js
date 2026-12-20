// Run only on the child dashboard. The page performs its own authenticated token refresh.
chrome.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.type !== "web-usage-synced") return;
    const onDashboard = !document.hidden && document.documentElement?.dataset.dashboard === "child";
    respond(onDashboard && !window.dispatchEvent(new Event("web-tracking-usage-synced", { cancelable: true })));
});

window.addEventListener("web-tracking-connect", async event => {
    if (document.documentElement.dataset.dashboard !== "child") return;
    const { token, requestId } = event.detail || {};
    const report = status => window.dispatchEvent(new CustomEvent("web-tracking-connect-result", {
        detail: { requestId, status }
    }));
    report("pending");
    try {
        const response = await chrome.runtime.sendMessage({
            type: "connect",
            token
        });
        report(response?.status || "unavailable");
    } catch {
        report("unavailable");
    }
});

window.addEventListener("dashboard-system-state", async event => {
    if (document.documentElement?.dataset.dashboard !== "child") return;
    event.preventDefault();
    let state;
    try {
        state = await chrome.runtime.sendMessage({ type: "dashboard-system-state" });
    } catch {
        // The dashboard can still observe its own focus when the extension is unavailable.
    }
    window.dispatchEvent(new CustomEvent("dashboard-system-state-result", {
        detail: { requestId: event.detail?.requestId, state }
    }));
});
