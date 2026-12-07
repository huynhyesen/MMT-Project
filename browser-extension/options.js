const form = document.getElementById("settings");
const server = document.getElementById("server");
const status = document.getElementById("status");
const submit = form.querySelector('button[type="submit"]');
let savedOrigin = "";

chrome.storage.local.get("trustedOrigin").then(({ trustedOrigin }) => {
    savedOrigin = trustedOrigin || "";
    server.value = savedOrigin;
}).catch(() => {
    status.textContent = "Không đọc được địa chỉ máy chủ đã lưu.";
}).finally(() => {
    submit.disabled = false;
});
submit.disabled = true;

form.addEventListener("submit", async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
        const origin = server.value.trim();
        if (savedOrigin && savedOrigin !== origin
            && !window.confirm("Đổi địa chỉ sẽ ngắt phiên theo dõi hiện tại. Tiếp tục?")) return;
        const result = await chrome.runtime.sendMessage({ type: "set-server", origin });
        if (!result?.origin) {
            status.textContent = result?.error || "Không lưu được địa chỉ máy chủ.";
            return;
        }
        savedOrigin = result.origin;
        server.value = savedOrigin;
        status.textContent = "Đã lưu. Mở Góc Của Con từ Agent và đăng nhập PIN để kết nối.";
    } catch {
        status.textContent = "Không lưu được địa chỉ máy chủ.";
    } finally {
        submit.disabled = false;
    }
});
