const form = document.getElementById("settings");
const server = document.getElementById("server");
const help = document.getElementById("server-help");
const status = document.getElementById("status");
const submit = form.querySelector('button[type="submit"]');
let savedOrigin = "";
let preconfigured = false;

submit.disabled = true;
chrome.runtime.sendMessage({ type: "get-server" }).then(({ origin, preconfigured: managed }) => {
    savedOrigin = origin ?? "";
    preconfigured = managed;
    server.value = savedOrigin;
    if (preconfigured) {
        server.readOnly = true;
        submit.hidden = true;
        help.textContent = "Địa chỉ máy chủ đã được cấu hình sẵn. Mở Góc Của Con từ Agent để kết nối.";
    }
}).catch(() => {
    status.textContent = "Không đọc được địa chỉ máy chủ đã lưu.";
}).finally(() => {
    submit.disabled = preconfigured;
});

form.addEventListener("submit", async event => {
    event.preventDefault();
    if (preconfigured) return;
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
