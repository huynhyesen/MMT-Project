// Run only on the child dashboard. The page performs its own authenticated token refresh.
window.addEventListener("mmt-web-connect", async event => {
    if (document.documentElement.dataset.mmtDashboard !== "child") return;
    const { token, requestId } = event.detail || {};
    const report = status => window.dispatchEvent(new CustomEvent("mmt-web-connect-result", {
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
