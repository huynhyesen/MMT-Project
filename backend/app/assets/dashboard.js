function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
}

function dashboardIcon(name) {
    return `<svg class="portal-icon" aria-hidden="true"><use href="/assets/lucide-icons.svg#${escapeHtml(name)}"></use></svg>`;
}

function setDashboardIconLabel(element, icon, label) {
    if (element.textContent.trim() !== label) {
        element.innerHTML = `${dashboardIcon(icon)} ${escapeHtml(label)}`;
    }
}

function formatUsageSeconds(seconds) {
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    if (!minutes && remainder) return `${remainder} giây`;
    return remainder ? `${minutes} phút ${remainder} giây` : `${minutes} phút`;
}

const dashboardChartTheme = {
    empty: "#eee1d9",
    divider: "#fffcfa",
    tooltip: {
        backgroundColor: "#faf2e8",
        titleColor: "#30282c",
        bodyColor: "#30282c",
        borderColor: "#e7d5ca",
        borderWidth: 1,
    },
};

function usageCategories(data) {
    return [
        { tag: "LEARNING", label: "Học tập", color: "#5ee1f1", seconds: data.learning_seconds ?? (data.learning_minutes || 0) * 60 },
        { tag: "ENTERTAINMENT", label: "Giải trí", color: "#f69f98", seconds: data.entertainment_seconds ?? (data.entertainment_minutes || 0) * 60 },
        { tag: "SOCIAL", label: "Mạng xã hội", color: "#c8c3eb", seconds: data.social_seconds ?? (data.social_minutes || 0) * 60 },
        { tag: "UTILITY", label: "Tiện ích", color: "#fdd5c8", seconds: data.utilities_seconds ?? (data.utilities_minutes || 0) * 60 },
        { tag: "OTHER", label: "Chưa phân loại", color: "#d5c9c3", seconds: data.unclassified_seconds ?? 0 },
        { tag: "ADULT", label: "Nội dung 18+", color: "#e8b0cf", seconds: data.adult_seconds ?? 0 },
    ].filter(category => category.seconds > 0);
}

function formatUsageBreakdown(categories) {
    return categories.map(({ label, seconds }) => `${label} ${formatUsageSeconds(seconds)}`).join(" · ");
}

function requestDesktopNotificationPermission() {
    if ("Notification" in window && Notification.permission === "default") {
        Notification.requestPermission();
    }
}

function showDesktopNotification(title, body) {
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
        new Notification(title, { body });
    } catch {
        // In-page notices are available when the browser cannot show desktop notifications.
    }
}
