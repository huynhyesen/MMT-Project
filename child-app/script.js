const enrollment = new URLSearchParams(location.hash.slice(1)).get("device");
if (enrollment) {
    sessionStorage.setItem("childEnrollment", enrollment);
    history.replaceState(null, "", location.pathname + location.search);
}
function enrollmentHeaders() {
    return { Authorization: "Bearer " + (sessionStorage.getItem("childEnrollment") || "") };
}
let socketRetry;

const API_BASE = location.origin;
let clockTimezone = "Asia/Ho_Chi_Minh";
let clockFormatter = createClockFormatter(clockTimezone);
let serverClock;
const WS_BASE = API_BASE.replace(/^http/, "ws");

        let ws = null;
        let countdownSeconds = -1;
        let countdownSampleAt = null;
        let countdownWakeupHour = null;
        let machineLocked = false;
        let usageRequestedAt = -Infinity;
        const COUNTDOWN_SAMPLE_MS = 6000;
        let usageRequestId = 0;
        let selectedMinutes = 15;
        let alert15Shown = false;
        let alert5Shown = false;

        // --- HỆ THỐNG ÂM THANH THÔNG BÁO "TING" & DESKTOP NOTIFICATION ---
        let soundEnabled = localStorage.getItem("child_sound") !== "false";

        function updateSoundUI() {
            const btn = document.getElementById("btn-sound-toggle");
            const icon = document.getElementById("sound-icon");
            const text = document.getElementById("sound-text");
            if (!btn || !icon || !text) return;

            if (soundEnabled) {
                icon.innerHTML = dashboardIcon("bell");
                text.textContent = "Chuông: Bật";
                btn.className = "px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition flex items-center gap-1.5 bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100";
            } else {
                icon.innerHTML = dashboardIcon("bell-off");
                text.textContent = "Chuông: Tắt";
                btn.className = "px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition flex items-center gap-1.5 bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100";
            }
        }

        function toggleSound() {
            soundEnabled = !soundEnabled;
            localStorage.setItem("child_sound", soundEnabled ? "true" : "false");
            updateSoundUI();
            if (soundEnabled) {
                playNotificationSound('success');
                showToast("🔔 Đã bật âm thanh thông báo.", "emerald");
                requestDesktopNotificationPermission();
            } else {
                showToast("🔕 Đã tắt âm thanh thông báo.", "rose");
            }
        }

        function playNotificationSound(type = 'success') {
            if (!soundEnabled) return;
            try {
                const AudioCtx = window.AudioContext || window.webkitAudioContext;
                if (!AudioCtx) return;
                const ctx = new AudioCtx();
                if (ctx.state === 'suspended') ctx.resume();
                const now = ctx.currentTime;

                if (type === 'success') {
                    // Âm thanh "Ting-Ting" vui tươi (3 nốt arpeggio vút lên: C5 ~523Hz -> E5 ~659Hz -> G5 ~784Hz)
                    [523.25, 659.25, 783.99].forEach((freq, idx) => {
                        const noteTime = now + idx * 0.12;
                        const osc = ctx.createOscillator();
                        const gain = ctx.createGain();

                        osc.type = 'sine';
                        osc.frequency.setValueAtTime(freq, noteTime);

                        gain.gain.setValueAtTime(0.3, noteTime);
                        gain.gain.exponentialRampToValueAtTime(0.001, noteTime + 0.45);

                        osc.connect(gain);
                        gain.connect(ctx.destination);

                        osc.start(noteTime);
                        osc.stop(noteTime + 0.45);
                    });
                } else if (type === 'ting') {
                    // Âm thanh "Ting" nhẹ khi có lời nhắn từ cha mẹ (880Hz)
                    const osc = ctx.createOscillator();
                    const gain = ctx.createGain();
                    osc.type = 'sine';
                    osc.frequency.setValueAtTime(880, now);
                    osc.frequency.exponentialRampToValueAtTime(1760, now + 0.05);
                    osc.frequency.exponentialRampToValueAtTime(880, now + 0.12);

                    gain.gain.setValueAtTime(0.3, now);
                    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);

                    osc.connect(gain);
                    gain.connect(ctx.destination);

                    osc.start(now);
                    osc.stop(now + 0.7);
                } else if (type === 'alert') {
                    // Âm thanh cảnh báo sắp hết giờ (F4 ~349Hz -> D4 ~293Hz)
                    [349.23, 293.66].forEach((freq, idx) => {
                        const noteTime = now + idx * 0.16;
                        const osc = ctx.createOscillator();
                        const gain = ctx.createGain();
                        osc.type = 'sawtooth';
                        osc.frequency.setValueAtTime(freq, noteTime);
                        gain.gain.setValueAtTime(0.2, noteTime);
                        gain.gain.exponentialRampToValueAtTime(0.001, noteTime + 0.35);
                        osc.connect(gain);
                        gain.connect(ctx.destination);
                        osc.start(noteTime);
                        osc.stop(noteTime + 0.35);
                    });
                }
            } catch (e) {
                console.warn("Lỗi phát âm thanh:", e);
            }
        }

        // Tab meta information
        const tabMeta = {
            overview: { icon: "house", title: "Tổng Quan & Đếm Ngược", desc: "Tự giác cân đối giữa Học tập và Giải trí" },
            allowed: { icon: "circle-check", title: "Web & App Được Phép", desc: "Danh sách website và ứng dụng con được phép sử dụng tự do" },
            stats: { icon: "chart-column", title: "Thống Kê Chi Tiết Thời Gian", desc: "Biểu đồ phân loại theo Học tập, Giải trí và Mạng xã hội" },
            request: { icon: "mail", title: "Gửi Yêu Cầu Xin Phép", desc: "Xin thêm giờ sử dụng hoặc xin mở web/ứng dụng mới" },
            history: { icon: "clipboard-list", title: "Hộp Thư & Lịch Sử", desc: "Theo dõi phản hồi và dặn dò từ cha mẹ" }
        };

        // --- CHUYỂN ĐỔI TAB SIDEBAR ---
        function switchChildTab(tabName) {
            document.querySelectorAll('.tab-pane').forEach(el => el.classList.add('hidden'));
            const targetPane = document.getElementById(`tab-${tabName}`);
            if (targetPane) targetPane.classList.remove('hidden');

            document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
            const activeBtn = document.getElementById(`nav-${tabName}`);
            if (activeBtn) activeBtn.classList.add('active');

            if (tabMeta[tabName]) {
                const { icon, title, desc } = tabMeta[tabName];
                setDashboardIconLabel(document.getElementById('current-tab-title'), icon, title);
                document.getElementById('current-tab-desc').textContent = desc;
            }

            const mobileNav = document.getElementById('sidebar-nav');
            if (window.innerWidth < 768 && mobileNav && !mobileNav.classList.contains('hidden')) {
                mobileNav.classList.add('hidden');
            }
            if (currentChild && tabName === "allowed") fetchAllowedRules();
            if (currentChild && tabName === "stats") fetchUsageStats();
        }

        function toggleMobileMenu() {
            const nav = document.getElementById('sidebar-nav');
            nav.classList.toggle('hidden');
        }

        // --- ĐỒNG HỒ THỜI GIAN THỰC ---
        function createClockFormatter(timeZone) {
            return new Intl.DateTimeFormat("vi-VN", {
                timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
            });
        }

        function updateClock() {
            const clockEl = document.getElementById("realtime-clock");
            if (clockEl && serverClock) {
                clockEl.textContent = clockFormatter.format(serverClock.time + performance.now() - serverClock.receivedAt);
                clockEl.title = clockTimezone === "Asia/Ho_Chi_Minh" ? "Giờ Việt Nam (UTC+7)" : clockTimezone;
            }
        }
        setInterval(updateClock, 1000);
        updateClock();

        function showBackendAddress() {
            const port = location.port || (location.protocol === "https:" ? "443" : "80");
            const portElement = document.getElementById("sidebar-port");
            if (portElement) portElement.textContent = port;
            const status = document.getElementById("sidebar-backend-status");
            if (status) status.textContent = `Máy chủ ${location.host}`;
        }

        // --- KHỞI TẠO WEBSOCKET ĐỂ NHẬN LỆNH THỜI GIAN THỰC ---
        function initWebSocket() {
            clearTimeout(socketRetry);
            if (!currentChild) return;
            const wsBadge = document.getElementById("ws-badge");
            try {
                if (ws) {
                    ws.onclose = null;
                    ws.close();
                }
                const socket = new WebSocket(`${WS_BASE}/ws/agent/child_pc_01`);
                ws = socket;
                let manualLockRevision = -1;

                ws.onopen = () => {
                    wsBadge.className = "inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800";
                    wsBadge.innerHTML = '<span class="w-2 h-2 mr-1.5 rounded-full bg-emerald-500"></span> Trực tuyến';
                    fetchChildRequests();
                };

                ws.onmessage = (event) => {
                    try {
                        if (ws !== socket) return;
                        const data = JSON.parse(event.data);
                        const revision = data.manual_lock_revision;
                        if (Number.isInteger(revision)) {
                            if (revision <= manualLockRevision) return;
                            manualLockRevision = revision;
                        }
                        handleWebSocketMessage(data);
                    } catch (e) {}
                };

                ws.onclose = () => {
                    wsBadge.className = "inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-600";
                    wsBadge.innerHTML = '<span class="w-2 h-2 mr-1.5 rounded-full bg-slate-400"></span> Mất kết nối';
                    socketRetry = setTimeout(initWebSocket, 4000);
                };

                ws.onerror = () => {
                    wsBadge.className = "inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-rose-100 text-rose-800";
                    wsBadge.innerHTML = '<span class="w-2 h-2 mr-1.5 rounded-full bg-rose-500"></span> Lỗi mạng';
                };
            } catch (err) {
                socketRetry = setTimeout(initWebSocket, 4000);
            }
        }

        function handleWebSocketMessage(data) {
            const type = data.type || "";
            if (["MACHINE_LOCK_STATE", "LOCK_MACHINE", "UNLOCK_MACHINE"].includes(type)) {
                machineLocked = type === "LOCK_MACHINE" || (type === "MACHINE_LOCK_STATE" && data.locked === true);
                resetDashboardSample();
                countdownSampleAt = null;
                usageRequestId++;
                renderCountdownDisplay();
            }
            if (type === "MACHINE_LOCK_STATE") {
                document.getElementById("emergency-lock-overlay").classList.toggle("hidden", !data.locked);
            } else if (type === "LOCK_MACHINE") {
                playNotificationSound('alert');
                showDesktopNotification("🔒 Thông báo từ Cha Mẹ", "Máy tính đã được tạm khóa!");
                document.getElementById("emergency-lock-overlay").classList.remove("hidden");
                showToast("🔒 Cha Mẹ đã tạm khóa máy tính!", "rose");
            } else if (type === "UNLOCK_MACHINE") {
                playNotificationSound('success');
                showDesktopNotification("🔓 Thông báo từ Cha Mẹ", "Cha mẹ đã gỡ khóa thủ công.");
                document.getElementById("emergency-lock-overlay").classList.add("hidden");
                showToast("🔓 Cha mẹ đã gỡ khóa thủ công.", "emerald");
            } else if (type === "PARENT_MESSAGE" || type === "MESSAGE") {
                const message = data.message || data.data?.message || "";
                playNotificationSound('ting');
                showDesktopNotification("💬 Lời nhắn từ Cha Mẹ", message || "Cha Mẹ vừa gửi một lời nhắn cho con!");
                const banner = document.getElementById("parent-message-banner");
                document.getElementById("parent-message-text").innerText = message;
                banner.classList.remove("hidden");
                showToast("💬 Cha Mẹ vừa gửi một lời nhắn cho con!", "indigo");
            } else if (type === "REQUEST_DECIDED") {
                const req = data.data;
                const isApproved = req.status === "APPROVED";
                const statusTxt = isApproved ? "✅ ĐÃ ĐỒNG Ý" : "❌ CHƯA ĐỒNG Ý";
                if (isApproved) {
                    playNotificationSound('success');
                    showDesktopNotification("🎉 Cha Mẹ ĐÃ ĐỒNG Ý!", `Yêu cầu "${req.target_detail}" đã được phê duyệt!`);
                } else {
                    playNotificationSound('alert');
                    showDesktopNotification("❌ Cha Mẹ CHƯA ĐỒNG Ý", `Yêu cầu "${req.target_detail}" chưa được chấp thuận.`);
                }
                showToast(`Cha Mẹ ${statusTxt} yêu cầu: ${req.target_detail}`, isApproved ? "emerald" : "rose");
                if (isApproved && req.request_type === "TIME_EXTENSION") {
                    alert15Shown = false;
                    alert5Shown = false;
                    const alert15 = document.getElementById("graceful-alert-15m");
                    const alert5 = document.getElementById("graceful-alert-5m");
                    const alertExp = document.getElementById("graceful-alert-expired");
                    if (alert15) alert15.classList.add("hidden");
                    if (alert5) alert5.classList.add("hidden");
                    if (alertExp) alertExp.classList.add("hidden");
                }
                connectWebTracking();
                fetchChildRequests();
                fetchAllowedRules();
                fetchUsageStats();
            } else if (type === "CURFEW_UPDATED") {
                fetchUsageStats();
                if (currentChild) connectWebTracking();
            } else if (type === "DAILY_RESET_TRIGGERED") {
                showToast("🌅 Chào ngày mới! Thời gian đã được làm mới tự động.", "emerald");
                countdownSeconds = -1;
                fetchAllowedRules();
                fetchUsageStats();
                fetchChildRequests();
            } else if (type === "REQUESTS_RESET") {
                fetchChildRequests();
            } else if (type === "RULES_UPDATED" || type === "LIMIT_UPDATED") {
                connectWebTracking();
                fetchAllowedRules();
                fetchUsageStats();
            } else if (["USAGE_RESET", "RULES_RESET", "FULL_RESET", "ONBOARDING_UPDATED"].includes(type)) {
                showToast("⚙️ Dữ liệu hệ thống vừa được cập nhật!", "blue");
                countdownSeconds = -1;
                fetchAllowedRules();
                fetchUsageStats();
                fetchChildRequests();
            }
        }

        // --- TOAST NOTIFICATIONS ---
        function showToast(message, color = "blue") {
            const container = document.getElementById("toast-container");
            const toast = document.createElement("div");
            
            const colorClasses = {
                emerald: "bg-emerald-600 text-white",
                rose: "bg-rose-600 text-white",
                amber: "bg-amber-600 text-white",
                indigo: "bg-indigo-600 text-white",
                blue: "bg-blue-600 text-white"
            };

            toast.className = `toast p-3 rounded-xl text-xs font-semibold shadow-md flex items-center justify-between ${colorClasses[color] || colorClasses.blue}`;
            toast.innerHTML = `
                <span>${escapeHtml(message)}</span>
                <button onclick="this.parentElement.remove()" class="ml-2 font-bold opacity-80 hover:opacity-100" aria-label="Đóng thông báo">${dashboardIcon("x")}</button>
            `;
            container.appendChild(toast);
            setTimeout(() => {
                if (toast.parentElement) toast.remove();
            }, 6000);
        }

        // --- SUB-TABS TRONG FORM XIN PHÉP ---
        let extensionRequest = null;

        function unlockRequestType(type, target) {
            if (extensionRequest?.type === type && extensionRequest.target.toLowerCase() === target.toLowerCase()) {
                return type === "APP" ? "APP_TIME_EXTENSION" : "WEB_TIME_EXTENSION";
            }
            return `PERMISSION_${type}`;
        }

        function updateUnlockRequestLabel() {
            const type = document.getElementById("unlock-type").value;
            const target = document.getElementById("unlock-target").value.trim();
            const requestType = unlockRequestType(type, target);
            const label = document.getElementById("unlock-submit-label");
            if (requestType === "APP_TIME_EXTENSION") {
                label.textContent = "Xin thêm giờ cho ứng dụng";
            } else if (requestType === "WEB_TIME_EXTENSION") {
                label.textContent = "Xin thêm giờ cho trang này";
            } else {
                label.textContent = "Gửi yêu cầu xin mở";
            }
        }

        function openBrowserRequest() {
            const url = new URL(location.href);
            const kind = url.searchParams.get("web_request");
            if (!["ask", "expired", "daily"].includes(kind)) return;
            const host = url.searchParams.get("host") || "";
            if (kind !== "daily" && !/^[a-z0-9.-]{1,253}$/.test(host)) return;

            url.searchParams.delete("web_request");
            url.searchParams.delete("host");
            history.replaceState(null, "", url);
            switchChildTab("request");
            switchFormTab(kind === "daily" ? "time" : "unlock");
            extensionRequest = kind === "expired" ? { type: "WEBSITE", target: host } : null;
            if (kind !== "daily") {
                document.getElementById("unlock-target").value = host;
                document.getElementById("unlock-type").value = "WEBSITE";
            }
            updateUnlockRequestLabel();
        }

        function switchFormTab(tab) {
            const btnTime = document.getElementById("tab-btn-time");
            const btnUnlock = document.getElementById("tab-btn-unlock");
            const contentTime = document.getElementById("tab-content-time");
            const contentUnlock = document.getElementById("tab-content-unlock");

            if (tab === "time") {
                btnTime.className = "pb-2.5 px-4 text-blue-600 border-b-2 border-blue-600 transition font-bold";
                btnUnlock.className = "pb-2.5 px-4 text-slate-400 hover:text-slate-600 transition";
                contentTime.classList.remove("hidden");
                contentUnlock.classList.add("hidden");
            } else {
                btnUnlock.className = "pb-2.5 px-4 text-emerald-600 border-b-2 border-emerald-600 transition font-bold";
                btnTime.className = "pb-2.5 px-4 text-slate-400 hover:text-slate-600 transition";
                contentUnlock.classList.remove("hidden");
                contentTime.classList.add("hidden");
            }
        }

        function selectTimeOption(mins) {
            selectedMinutes = mins;
            [15, 30, 60].forEach(m => {
                const el = document.getElementById(`time-opt-${m}`);
                if (m === mins) {
                    el.className = "py-2.5 px-3 rounded-xl border border-blue-500 bg-blue-50 text-blue-700 font-bold text-xs text-center transition";
                } else {
                    el.className = "py-2.5 px-3 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold text-xs text-center hover:bg-slate-50 transition";
                }
            });
        }

        // --- GỬI YÊU CẦU XIN THÊM GIỜ & MỞ KHÓA ---
        async function submitTimeRequest() {
            const reason = document.getElementById("time-reason").value.trim();
            const category = document.getElementById("time-category").value;

            if (!reason) {
                alert("Vui lòng nhập lý do xin thêm giờ để cha mẹ hiểu nhé!");
                return;
            }

            const payload = {
                request_type: "TIME_EXTENSION",
                target_detail: `Xin thêm ${selectedMinutes} phút (${category})`,
                category: category,
                requested_minutes: selectedMinutes,
                reason_from_child: reason
            };

            try {
                const res = await childFetch("/requests/", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload)
                });
                if (res.status === 401) return;
                if (res.ok) {
                    showToast(`Đã gửi yêu cầu xin thêm ${selectedMinutes} phút tới Cha Mẹ! 🚀`, "blue");
                    document.getElementById("time-reason").value = "";
                    fetchChildRequests();
                    switchChildTab('history');
                } else {
                    alert("Không thể gửi yêu cầu, vui lòng thử lại!");
                }
            } catch (err) {
                alert("Lỗi kết nối tới máy chủ Backend!");
            }
        }

        async function submitUnlockRequest() {
            const targetType = document.getElementById("unlock-type").value;
            const target = document.getElementById("unlock-target").value.trim();
            const category = document.getElementById("unlock-category").value;
            const minutes = parseInt(document.getElementById("unlock-minutes").value) || 30;
            const reason = document.getElementById("unlock-reason").value.trim();

            if (!target || !reason) {
                alert("Vui lòng nhập tên Web/Phần mềm và lý do xin mở!");
                return;
            }

            const payload = {
                request_type: unlockRequestType(targetType, target),
                target_detail: target,
                category: category,
                requested_minutes: minutes,
                reason_from_child: reason
            };

            try {
                const res = await childFetch("/requests/", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload)
                });
                if (res.status === 401) return;
                if (res.ok) {
                    showToast(`Đã gửi yêu cầu xin mở "${target}" tới Cha Mẹ! 📨`, "emerald");
                    document.getElementById("unlock-target").value = "";
                    extensionRequest = null;
                    updateUnlockRequestLabel();
                    document.getElementById("unlock-reason").value = "";
                    fetchChildRequests();
                    switchChildTab('history');
                } else {
                    const data = await res.json();
                    alert(typeof data.detail === "string" ? data.detail : "Không thể gửi yêu cầu.");
                }
            } catch (err) {
                alert("Lỗi kết nối tới máy chủ Backend!");
            }
        }

        // --- TẢI DANH SÁCH QUY TẮC ĐƯỢC PHÉP (ALLOWED RULES) ---

        let rulesRequestId = 0;

        async function fetchAllowedRules() {
            const childId = currentChild?.id;
            if (childId == null) return;
            const requestId = ++rulesRequestId;
            try {
                const res = await childFetch("/rules/", { cache: "no-store", signal: AbortSignal.timeout(6000) });
                if (!res.ok) return;
                const rules = await res.json();
                if (requestId !== rulesRequestId || currentChild?.id !== childId) return;
                const container = document.getElementById("allowed-list");

                const allowed = rules.filter(r => r.action === "ALLOW");

                if (allowed.length === 0) {
                    container.innerHTML = `<div class="p-8 text-center text-slate-400 text-xs col-span-2">Chưa có trang web hoặc ứng dụng nào được mở khóa. Hãy gửi yêu cầu xin phép ở mục Xin Phép!</div>`;
                    return;
                }

                container.innerHTML = allowed.map(r => {
                    const isWeb = r.rule_type === "WEBSITE";
                    const icon = isWeb ? "globe" : "monitor";
                    const usedSeconds = r.used_seconds ?? (r.used_minutes || 0) * 60;
                    const hasLimit = r.time_limit_minutes > 0;
                    const remainingSeconds = Math.max(0, r.time_limit_minutes * 60 - usedSeconds);
                    const remainingLabel = !hasLimit ? "Không giới hạn" : r.is_expired
                        ? r.remaining_formatted : `Còn ${formatUsageSeconds(remainingSeconds)}`;
                    const remBadgeClass = r.is_expired ? "bg-rose-100 text-rose-800"
                        : hasLimit && remainingSeconds <= 15 * 60 ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800";

                    return `
                        <div class="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-between gap-2 hover:bg-slate-100/70 transition">
                            <div class="flex min-w-0 items-center gap-3">
                                <div class="w-10 h-10 shrink-0 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-lg shadow-xs">
                                    ${dashboardIcon(icon)}
                                </div>
                                <div>
                                    <div class="font-bold text-xs text-slate-800 flex flex-wrap items-center gap-1.5">
                                        <span>${escapeHtml(r.target_value)}</span>
                                        <span class="text-[10px] px-1.5 py-0.2 rounded font-semibold ${remBadgeClass}">
                                            ${escapeHtml(remainingLabel)}
                                        </span>
                                    </div>
                                    <div class="text-[11px] text-slate-400 mt-0.5">
                                        Đã dùng: ${formatUsageSeconds(usedSeconds)} / Giới hạn: ${hasLimit ? r.time_limit_minutes + ' phút' : 'Không giới hạn'}
                                    </div>
                                </div>
                            </div>

                            <div>
                                ${isWeb ? `
                                    <button data-target="${escapeHtml(r.target_value)}" onclick="openWebsite(this.dataset.target)" class="inline-flex items-center gap-1 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-xs transition">
                                        <span>Mở trang web</span> ↗
                                    </button>
                                ` : `
                                    <button data-target="${escapeHtml(r.target_value)}" onclick="startApprovedAppSession(this.dataset.target)" class="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold shadow-xs transition">
                                        ${r.is_expired ? "Xin thêm giờ" : "Kiểm tra quyền mở"}
                                    </button>
                                `}
                            </div>
                        </div>
                    `;
                }).join("");

            } catch (err) {
                console.error("Lỗi nạp rules:", err);
            }
        }

        let webTrackingAttempt = null;
        let webTrackingRequestId = 0;
        let dashboardUsage = null;
        let dashboardInputAt = -Infinity;
        let dashboardSystemRequestId = 0;
        const DASHBOARD_SAMPLE_MS = 3000;
        const DASHBOARD_IDLE_MS = 60_000;
        const webTrackingMessages = {
            pending: "Đang kết nối với tiện ích lọc web…",
            connected: "Tiện ích đang lọc web và đếm giờ trong hồ sơ trình duyệt này.",
            unconfigured: "Chạy Agent đã ghép nối để thiết lập tiện ích. Với tiện ích cài riêng, nhờ phụ huynh lưu địa chỉ máy chủ trong tùy chọn tiện ích.",
            "origin-mismatch": "Mở Góc Của Con từ Agent để dùng đúng máy chủ. Với tiện ích cài riêng, nhờ phụ huynh kiểm tra địa chỉ máy chủ trong tùy chọn tiện ích.",
            "session-expired": "Phiên theo dõi web đã hết hạn. Đang thử kết nối lại.",
            unavailable: "Chưa kết nối được tiện ích lọc web. Góc Của Con sẽ tự thử lại.",
            "not-detected": "Bật tiện ích Theo dõi và lọc web để đếm giờ các trang web khác, rồi tải lại Góc Của Con.",
        };

        function showWebTrackingStatus(state) {
            const status = document.getElementById("web-tracking-status");
            status.textContent = webTrackingMessages[state];
            status.classList.remove("hidden");
        }

        function finishWebTracking(attempt, state) {
            if (webTrackingAttempt !== attempt) return;
            clearTimeout(attempt.timeout);
            webTrackingAttempt = null;
            showWebTrackingStatus(state);
        }

        window.addEventListener("web-tracking-connect-result", event => {
            const attempt = webTrackingAttempt;
            const result = event.detail;
            if (!attempt || result?.requestId !== attempt.id) return;
            if (result.status === "pending") {
                attempt.received = true;
            } else {
                finishWebTracking(attempt, Object.hasOwn(webTrackingMessages, result.status) ? result.status : "unavailable");
            }
        });

        window.addEventListener("web-tracking-usage-synced", event => {
            if (!currentChild || document.hidden) return;
            // Acknowledge only when the signed-in dashboard can refresh its data.
            event.preventDefault();
            refreshChildTime();
        });

        function refreshChildTime() {
            fetchUsageStats();
            if (document.getElementById("nav-allowed").classList.contains("active")) fetchAllowedRules();
        }

        function dashboardHasActivity(now) {
            return currentChild && !document.hidden && document.hasFocus() && !machineLocked
                && !countdownWakeupHour && countdownSeconds !== 0 && now - dashboardInputAt < DASHBOARD_IDLE_MS;
        }

        function rememberDashboardSession(session) {
            // The Agent already counts foreground apps in browsers such as Firefox.
            if (!session.dashboard_reports_usage || !/\bChrom(?:e|ium)\//.test(navigator.userAgent)) {
                dashboardUsage = null;
                return;
            }
            const { token, usage_day, usage_reset_at_ms } = session;
            if (dashboardUsage && dashboardUsage.day === usage_day && dashboardUsage.reset === usage_reset_at_ms) {
                dashboardUsage.token = token;
                return;
            }
            dashboardUsage = { token, day: usage_day, reset: usage_reset_at_ms, pendingMs: 0 };
            sampleDashboardUsage();
        }

        function dashboardSystemState() {
            const requestId = ++dashboardSystemRequestId;
            return new Promise(resolve => {
                let timeout;
                function finish(state) {
                    clearTimeout(timeout);
                    window.removeEventListener("dashboard-system-state-result", receive);
                    resolve(state);
                }
                function receive(event) {
                    if (event.detail?.requestId === requestId) finish(event.detail.state);
                }
                window.addEventListener("dashboard-system-state-result", receive);
                timeout = setTimeout(finish, 1000);
                const request = new CustomEvent("dashboard-system-state", { cancelable: true, detail: { requestId } });
                if (window.dispatchEvent(request)) finish();
            });
        }

        async function sampleDashboardUsage() {
            const usage = dashboardUsage;
            const now = performance.now();
            if (!usage) return;
            if (!dashboardHasActivity(now)) {
                delete usage.sampleAt;
                return;
            }
            if (usage.sending) return;
            usage.sending = true;
            try {
                const state = await dashboardSystemState();
                if (dashboardUsage !== usage || !dashboardHasActivity(performance.now()) || state === "locked") {
                    delete usage.sampleAt;
                    return;
                }
                const elapsed = now - usage.sampleAt;
                usage.sampleAt = now;
                if (elapsed > 0 && elapsed < 2 * DASHBOARD_SAMPLE_MS) usage.pendingMs += elapsed;
                const seconds = Math.min(120, Math.floor(usage.pendingMs / 1000));
                if (!seconds) return;

                // getRandomValues is available on LAN HTTP, where randomUUID may be unavailable.
                usage.batch ??= {
                    host: null, dashboard: true, duration_seconds: seconds,
                    event_id: Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join(""),
                    usage_day: usage.day, usage_reset_at_ms: usage.reset,
                };
                const response = await fetch(`${API_BASE}/web-tracking/usage`, {
                    method: "POST", credentials: "omit", signal: AbortSignal.timeout(5000),
                    headers: { "Content-Type": "application/json", Authorization: `Bearer ${usage.token}` },
                    body: JSON.stringify(usage.batch),
                });
                if (dashboardUsage !== usage) return;
                if (response.status === 401) {
                    dashboardUsage = null;
                    connectWebTracking();
                    return;
                }
                if (!response.ok) return;
                const result = await response.json();
                usage.pendingMs -= usage.batch.duration_seconds * 1000;
                delete usage.batch;
                if (result.stale || result.paused || result.daily_remaining === 0) {
                    usage.pendingMs = 0;
                    delete usage.sampleAt;
                    if (result.stale) connectWebTracking();
                }
                fetchUsageStats();
            } catch {
                // Retry an unconfirmed batch with the same event ID.
            } finally {
                usage.sending = false;
            }
        }

        function resetDashboardSample() {
            if (dashboardUsage) delete dashboardUsage.sampleAt;
        }

        function markDashboardActivity() {
            if (document.hidden || !document.hasFocus()) return;
            const now = performance.now();
            const wasIdle = now - dashboardInputAt >= DASHBOARD_IDLE_MS;
            dashboardInputAt = now;
            if (wasIdle) sampleDashboardUsage();
        }

        async function connectWebTracking() {
            if (!currentChild || webTrackingAttempt) return;
            const attempt = { id: ++webTrackingRequestId, received: false };
            webTrackingAttempt = attempt;
            if (!document.getElementById("web-tracking-status").textContent) showWebTrackingStatus("pending");
            try {
                const response = await childFetch("/web-tracking/session", { signal: AbortSignal.timeout(10000) });
                if (!response.ok) {
                    finishWebTracking(attempt, "unavailable");
                    return;
                }
                const session = await response.json();
                if (webTrackingAttempt !== attempt) return;
                rememberDashboardSession(session);
                window.dispatchEvent(new CustomEvent("web-tracking-connect", { detail: { token: session.token, requestId: attempt.id } }));
                if (webTrackingAttempt !== attempt) return;
                if (attempt.received) {
                    attempt.timeout = setTimeout(() => finishWebTracking(attempt, "unavailable"), 30000);
                } else {
                    finishWebTracking(attempt, "not-detected");
                }
            } catch {
                finishWebTracking(attempt, "unavailable");
            }
        }

        function showWebsiteRestriction(tab, hostname, result) {
            const page = tab.document;
            page.documentElement.lang = "vi";
            page.title = "Trang web đang bị chặn";
            const stylesheet = page.createElement("link");
            stylesheet.rel = "stylesheet";
            stylesheet.href = new URL("/assets/dashboard.css", API_BASE).href;
            const viewport = page.createElement("meta");
            viewport.name = "viewport";
            viewport.content = "width=device-width, initial-scale=1";
            page.head.append(stylesheet, viewport);
            page.body.className = "min-h-screen flex items-center justify-center bg-slate-100 p-4";

            const notice = page.createElement("main");
            notice.className = "w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm";
            const heading = page.createElement("h1");
            heading.className = "text-2xl font-bold text-slate-900";
            heading.textContent = page.title;
            const domain = page.createElement("p");
            domain.className = "mt-3 break-all font-semibold text-blue-700";
            domain.textContent = hostname;
            const reason = page.createElement("p");
            reason.className = "mt-3 text-slate-700";
            reason.textContent = result.reason || "Không thể mở trang này theo quy tắc hiện tại.";

            const actions = page.createElement("div");
            actions.className = "mt-6 flex flex-wrap gap-3";
            const back = page.createElement("a");
            back.className = "rounded-lg border border-slate-200 px-4 py-2 font-semibold text-slate-800";
            back.href = new URL("/child/", API_BASE).href;
            back.textContent = "Về Góc Của Con";
            const kind = result.requires_permission ? "ask" : result.is_expired
                ? (result.time_limit_minutes != null ? "expired" : "daily") : "";
            const canRequestHost = kind && typeof result.target === "string" && /^[a-z0-9.-]{1,253}$/.test(result.target);
            if (kind === "daily" || canRequestHost) {
                const request = new URL(back.href);
                request.searchParams.set("web_request", kind);
                if (kind !== "daily") request.searchParams.set("host", result.target);
                const link = page.createElement("a");
                link.className = "rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white";
                link.href = request.href;
                link.textContent = kind === "ask" ? "Xin phép" : "Xin thêm giờ";
                actions.append(link);
            }
            actions.append(back);
            notice.append(heading, domain, reason, actions);
            page.body.replaceChildren(notice);
        }

        async function openWebsite(target) {
            let address;
            try {
                const value = target.trim();
                address = new URL(value.includes("://") ? value : `https://${value}`);
                if (!["http:", "https:"].includes(address.protocol) || address.username || address.password) throw new Error();
            } catch {
                showToast("Nhập địa chỉ web hợp lệ.", "rose");
                return;
            }
            // Open from the click before the permission request so popup blockers allow it.
            const tab = window.open("about:blank", "_blank");
            if (!tab) {
                showToast("Trình duyệt đã chặn tab mới. Hãy cho phép mở tab cho dashboard.", "rose");
                return;
            }
            tab.opener = null;
            try {
                const response = await childFetch("/check-permission/", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ target: address.hostname, rule_type: "WEBSITE" })
                });
                if (response.status === 401) {
                    tab.close();
                    return;
                }
                if (!response.ok) throw new Error("Không thể kiểm tra quyền truy cập.");
                const result = await response.json();
                if (tab.closed) return;
                if (!result.allowed) {
                    showWebsiteRestriction(tab, address.hostname, result);
                    return;
                }
                tab.location.replace(address.href);
            } catch (error) {
                tab.close();
                showToast(error.message, "rose");
            }
        }

        async function startApprovedAppSession(target) {
            try {
                const response = await childFetch("/check-permission/", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ target, rule_type: "APP" })
                });
                if (response.status === 401) return;
                if (!response.ok) throw new Error("Không thể kiểm tra quyền truy cập.");
                const result = await response.json();
                if (result.is_expired && result.time_limit_minutes) {
                    extensionRequest = { type: "APP", target };
                    document.getElementById("unlock-type").value = "APP";
                    document.getElementById("unlock-target").value = target;
                    switchChildTab("request");
                    switchFormTab("unlock");
                    updateUnlockRequestLabel();
                    document.getElementById("unlock-reason").focus();
                }
                if (!result.allowed) throw new Error(result.reason);
                showToast(`Bạn có thể mở ${target} trên máy. Agent sẽ ghi nhận khi bạn sử dụng ứng dụng.`, "blue");
            } catch (error) {
                showToast(error.message, "rose");
            }
        }

        // --- QUẢN LÝ HỒ SƠ CON CÁI & ĐĂNG NHẬP MÁY ---
        let currentChild = null;
        let pendingLoginChildId = null;

        function requireChildLogin() {
            if (!currentChild) return;
            currentChild = null;
            dashboardUsage = null;
            countdownSeconds = -1;
            usageRequestId++;
            clearTimeout(socketRetry);
            if (ws) {
                ws.onclose = null;
                ws.onmessage = null;
                ws.close();
                ws = null;
            }
            clearTimeout(webTrackingAttempt?.timeout);
            webTrackingAttempt = null;
            document.getElementById("child-dashboard-content").classList.add("hidden");
            document.getElementById("child-avatar").textContent = "🧒";
            document.getElementById("child-name").textContent = "Cần đăng nhập";
            document.getElementById("nav-pending-badge").classList.add("hidden");
            openChildLoginModal(true);
        }

        async function childFetch(path, options) {
            const response = await fetch(`${API_BASE}${path}`, options);
            if (response.status === 401) requireChildLogin();
            return response;
        }

        async function fetchActiveChild() {
            try {
                const res = await childFetch("/children/active");
                if (res.ok) {
                    const profile = await res.json();
                    if (!profile) {
                        requireChildLogin();
                        return;
                    }
                    currentChild = profile;
                    document.getElementById("child-avatar").textContent = profile.avatar || "🧒";
                    document.getElementById("child-name").textContent = profile.name;
                }
            } catch (e) {}
        }

        async function openChildLoginModal(expired = false) {
            const list = document.getElementById("child-login-list");
            const box = document.getElementById("pin-login-box");
            box.classList.add("hidden");
            pendingLoginChildId = null;
            document.getElementById("childPinInput").value = "";
            document.getElementById("child-login-close").classList.toggle("hidden", !currentChild);
            document.getElementById("child-login-instructions").textContent = expired
                ? "Phiên đăng nhập đã hết hạn. Nhập lại mã PIN để tiếp tục."
                : "Nhập mã PIN của hồ sơ đã ghép nối với máy này.";
            document.getElementById("child-login-modal").classList.remove("hidden");
            list.textContent = "Đang tải hồ sơ…";
            try {
                const res = await fetch(`${API_BASE}/children/assigned`, { headers: enrollmentHeaders() });
                if (!res.ok) {
                    list.textContent = "Hãy mở Góc Của Con từ Agent trên máy đã ghép nối.";
                    return;
                }
                const child = await res.json();
                pendingLoginChildId = child.id;
                list.textContent = `${child.avatar} ${child.name}`;
                document.getElementById("pin-prompt-text").textContent = "Nhập mã PIN để đăng nhập";
                box.classList.remove("hidden");
                document.getElementById("childPinInput").focus();
            } catch (error) {
                list.textContent = "Không thể kết nối máy chủ.";
            }
        }

        function closeChildLoginModal() {
            if (!currentChild) return;
            document.getElementById("child-login-modal").classList.add("hidden");
        }

        async function submitChildPinLogin() {
            if (!pendingLoginChildId) return;
            const pin = document.getElementById("childPinInput").value.trim();
            await doChildLogin(pendingLoginChildId, pin);
        }

        async function doChildLogin(childId, pin) {
            try {
                const res = await fetch(`${API_BASE}/children/login`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", ...enrollmentHeaders() },
                    body: JSON.stringify({ child_id: childId, pin: pin })
                });
                if (res.ok) {
                    location.reload();
                } else {
                    const err = await res.json();
                    alert(err.detail || "Mã PIN không chính xác!");
                }
            } catch (e) {
                alert("Lỗi đăng nhập: " + e.message);
            }
        }

        // --- BIỂU ĐỒ THÂN THIỆN CHO TRẺ ---
        let childChart = null;

        function updateChildChart(categories) {
            const ctx = document.getElementById("childUsageChart");
            if (!ctx) return;
            const hasUsage = categories.length > 0;
            const legend = document.getElementById("child-chart-legend");
            if (legend) {
                legend.textContent = hasUsage ? formatUsageBreakdown(categories) : "Chưa có hoạt động hôm nay";
            }

            const dataValues = hasUsage ? categories.map(category => category.seconds) : [1];
            const bgColors = hasUsage ? categories.map(category => category.color) : [dashboardChartTheme.empty];
            const labels = hasUsage ? categories.map(category => category.label) : ["Chưa dùng"];

            if (childChart) {
                childChart.data.datasets[0].data = dataValues;
                childChart.data.datasets[0].backgroundColor = bgColors;
                childChart.data.labels = labels;
                childChart.update();
            } else if (typeof Chart !== "undefined") {
                childChart = new Chart(ctx, {
                    type: 'doughnut',
                    data: {
                        labels: labels,
                        datasets: [{
                            data: dataValues,
                            backgroundColor: bgColors,
                            borderWidth: 2,
                            borderColor: dashboardChartTheme.divider,
                            hoverOffset: 3
                        }]
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: true,
                        cutout: '65%',
                        plugins: {
                            legend: { display: false },
                            tooltip: {
                                ...dashboardChartTheme.tooltip,
                                callbacks: {
                                    label: function(context) {
                                        if (context.label === "Chưa dùng") return "Chưa dùng";
                                        return ` ${context.label}: ${formatUsageSeconds(context.raw)}`;
                                    }
                                }
                            }
                        }
                    }
                });
            }
        }

        // --- ĐỒNG HỒ ĐẾM NGƯỢC TICKING & CẢNH BÁO (COUNTDOWN TIMER) ---
        function renderCountdownDisplay() {
            const displayEl = document.getElementById("countdown-display");
            const statusEl = document.getElementById("countdown-status");
            const alertExp = document.getElementById("graceful-alert-expired");
            if (!displayEl) return;

            if (countdownSeconds < 0) {
                displayEl.textContent = "--:--:--";
                return;
            }

            // Kẹp ở 0 nếu hết giờ
            if (countdownSeconds === 0 && !countdownWakeupHour && !machineLocked) {
                displayEl.textContent = "00:00:00";
                if (statusEl) {
                    statusEl.className = "mt-1 text-xs font-semibold px-2.5 py-0.5 rounded-full inline-block bg-rose-100 text-rose-900 animate-pulse";
                    setDashboardIconLabel(statusEl, "circle-x", "Đã hết thời gian!");
                }
                if (alertExp && alertExp.classList.contains("hidden")) {
                    alertExp.classList.remove("hidden");
                    playNotificationSound('alert');
                    showDesktopNotification("⏰ Đã hết thời gian!", "Thời gian dùng máy tính hôm nay của con đã hết.");
                }
                return;
            }

            // Nếu còn thời gian thì ẩn thông báo hết giờ
            if (alertExp && !alertExp.classList.contains("hidden")) {
                alertExp.classList.add("hidden");
            }

            const sampleAge = countdownSampleAt === null ? Infinity : performance.now() - countdownSampleAt;
            const elapsed = !machineLocked && !countdownWakeupHour && sampleAge < COUNTDOWN_SAMPLE_MS
                ? Math.floor(Math.max(0, sampleAge) / 1000) : 0;
            const remaining = countdownSeconds ? Math.max(1, countdownSeconds - elapsed) : 0;
            const hours = Math.floor(remaining / 3600);
            const minutes = Math.floor((remaining % 3600) / 60);
            const seconds = remaining % 60;

            const formatted = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
            if (displayEl.textContent !== formatted) displayEl.textContent = formatted;

            if (statusEl) {
                if (countdownWakeupHour || machineLocked) {
                    setDashboardIconLabel(statusEl, countdownWakeupHour ? "moon" : "lock",
                        countdownWakeupHour ? `Giới nghiêm (Mở lại lúc ${countdownWakeupHour})` : "Máy đang tạm khóa");
                    statusEl.className = "mt-1 text-xs font-semibold px-2.5 py-0.5 rounded-full inline-block bg-indigo-100 text-indigo-900 border border-indigo-200";
                } else if (dashboardUsage && document.hasFocus() && sampleAge >= COUNTDOWN_SAMPLE_MS
                    && performance.now() - dashboardInputAt >= DASHBOARD_IDLE_MS) {
                    statusEl.textContent = "Tạm dừng vì chưa có thao tác";
                    statusEl.className = "mt-1 text-xs font-semibold px-2.5 py-0.5 rounded-full inline-block bg-slate-200 text-slate-700";
                } else if (countdownSeconds <= 5 * 60) {
                    statusEl.className = "mt-1 text-xs font-semibold px-2.5 py-0.5 rounded-full inline-block bg-rose-100 text-rose-900 animate-pulse";
                    setDashboardIconLabel(statusEl, "siren", "Sắp hết giờ (Còn dưới 5 phút!)");
                    if (!alert5Shown) {
                        document.getElementById("graceful-alert-5m").classList.remove("hidden");
                        alert5Shown = true;
                        playNotificationSound('alert');
                        showDesktopNotification("⚠️ Sắp hết giờ!", "Chỉ còn dưới 5 phút, con hãy lưu bài lại nhé!");
                    }
                } else if (countdownSeconds <= 15 * 60) {
                    statusEl.className = "mt-1 text-xs font-semibold px-2.5 py-0.5 rounded-full inline-block bg-amber-100 text-amber-900";
                    setDashboardIconLabel(statusEl, "hourglass", "Chuẩn bị hết giờ (Còn dưới 15 phút)");
                    if (!alert15Shown) {
                        document.getElementById("graceful-alert-15m").classList.remove("hidden");
                        alert15Shown = true;
                        playNotificationSound('alert');
                        showDesktopNotification("🟡 Chuẩn bị hết giờ", "Thời gian dùng máy tính hôm nay chỉ còn dưới 15 phút!");
                    }
                } else {
                    statusEl.className = "mt-1 text-xs font-semibold px-2.5 py-0.5 rounded-full inline-block bg-emerald-100 text-emerald-800";
                    setDashboardIconLabel(statusEl, "circle-check", "Thời gian an toàn");
                }
            }
        }

        // --- TẢI DỮ LIỆU THỐNG KÊ SỬ DỤNG (USAGE STATS) ---
        async function fetchUsageStats() {
            const requestId = ++usageRequestId;
            usageRequestedAt = performance.now();
            try {
                const res = await childFetch("/usage-stats/", { cache: "no-store", signal: AbortSignal.timeout(6000) });
                if (!res.ok) return;
                const data = await res.json();
                if (requestId !== usageRequestId) return;
                if (data.timezone && data.timezone !== clockTimezone) {
                    clockFormatter = createClockFormatter(data.timezone);
                    clockTimezone = data.timezone;
                }
                const serverTime = Date.parse(data.server_time);
                if (Number.isFinite(serverTime)) {
                    serverClock = { time: serverTime, receivedAt: performance.now() };
                    updateClock();
                }

                // Thống kê nhanh theo danh mục
                const learnStr = data.learning_formatted || "0 phút";
                const entStr = data.entertainment_formatted || "0 phút";
                const socStr = data.social_formatted || "0 phút";

                document.getElementById("stat-learning-time").textContent = learnStr;
                document.getElementById("stat-entertainment-time").textContent = entStr;
                document.getElementById("stat-social-time").textContent = socStr;

                document.getElementById("quick-learn-time").textContent = learnStr;
                document.getElementById("quick-ent-time").textContent = entStr;
                document.getElementById("quick-soc-time").textContent = socStr;

                const categories = usageCategories(data);
                updateChildChart(categories);
                const extraUsage = document.getElementById("summary-extra-usage");
                const extraCategories = categories.filter(category => ["UTILITY", "OTHER", "ADULT"].includes(category.tag));
                extraUsage.textContent = formatUsageBreakdown(extraCategories);
                extraUsage.classList.toggle("hidden", extraCategories.length === 0);

                const totalMins = data.total_minutes || 0;
                document.getElementById("summary-used-time").textContent = data.total_formatted || "0 phút";

                // Hạn mức và thời gian còn lại của con
                const dailyLimit = data.daily_limit_minutes || 120;
                const serverRemainingSec = data.remaining_seconds !== undefined ? data.remaining_seconds : (data.remaining_minutes !== undefined ? data.remaining_minutes * 60 : Math.max(0, (dailyLimit - totalMins) * 60));

                document.getElementById("summary-limit-time").textContent = `${dailyLimit} phút`;

                // Hiển thị nhãn khi vừa được thêm giờ (extension_label)
                const extBadge = document.getElementById("extension-badge");
                if (data.extension_label) {
                    extBadge.textContent = `🏷️ Vừa được thêm: ${data.extension_label}`;
                    extBadge.classList.remove("hidden");
                } else {
                    extBadge.classList.add("hidden");
                }

                const totalSeconds = data.total_seconds ?? totalMins * 60;
                const pct = dailyLimit > 0 ? Math.min(100, Math.round(totalSeconds / (dailyLimit * 60) * 100)) : 0;
                document.getElementById("summary-percentage-text").textContent =
                    `${pct}% · Đã dùng ${formatUsageSeconds(totalSeconds)} / ${dailyLimit} phút`;

                const pBar = document.getElementById("summary-progress-bar");
                pBar.style.width = `${pct}%`;
                pBar.className = pct >= 90 ? "bg-rose-400 h-3 rounded-full transition-all duration-500" : (pct >= 60 ? "bg-amber-400 h-3 rounded-full transition-all duration-500" : "bg-emerald-400 h-3 rounded-full transition-all duration-500");

                countdownSeconds = Math.max(0, serverRemainingSec);
                const age = data.latest_usage_age_ms;
                countdownSampleAt = Number.isFinite(age) && age >= 0 ? performance.now() - age : null;
                countdownWakeupHour = data.is_bedtime ? data.wakeup_hour : null;
                if (typeof data.manual_locked === "boolean") machineLocked = data.manual_locked;
                if (machineLocked || countdownWakeupHour) resetDashboardSample();
                if (countdownSeconds > 300) {
                    alert5Shown = false;
                    document.getElementById("graceful-alert-5m").classList.add("hidden");
                }
                if (countdownSeconds > 900) {
                    alert15Shown = false;
                    document.getElementById("graceful-alert-15m").classList.add("hidden");
                }
                renderCountdownDisplay();

                // Giờ giới nghiêm Bedtime
                const bedtimeBanner = document.getElementById("bedtime-banner");
                const bHour = data.bedtime_hour;
                const wHour = data.wakeup_hour;
                const bHourEl = document.getElementById("bedtime-hour-text");
                const wHourEl = document.getElementById("wakeup-hour-text");
                const badgeEl = document.getElementById("bedtime-badge-text");
                if (bHourEl) bHourEl.textContent = bHour;
                if (wHourEl) wHourEl.textContent = wHour;
                if (badgeEl) badgeEl.textContent = bHour === wHour ? "Giờ giới nghiêm đang tắt" : `Giới nghiêm ${bHour}–${wHour}`;

                bedtimeBanner.classList.toggle("hidden", !data.is_bedtime);

                // Bảng chi tiết
                const tbody = document.getElementById("usage-table-body");
                if (!data.items || data.items.length === 0) {
                    tbody.innerHTML = `<tr><td colspan="5" class="py-6 text-center text-slate-400">Chưa có ứng dụng hoặc web nào được sử dụng hôm nay.</td></tr>`;
                    return;
                }

                tbody.innerHTML = data.items.map(item => `
                    <tr class="hover:bg-slate-50">
                        <td class="py-2.5 font-semibold text-slate-800 flex items-center gap-2">
                            <span>${dashboardIcon(item.rule_type === "WEBSITE" ? "globe" : "monitor")}</span>
                            <span>${escapeHtml(item.app_name)}</span>
                        </td>
                        <td class="py-2.5">
                            <span class="px-2 py-0.5 rounded text-[10px] font-bold border ${item.badge_color}">
                                ${item.category}
                            </span>
                        </td>
                        <td class="py-2.5 font-medium text-slate-600">${item.duration_formatted}</td>
                        <td class="py-2.5 text-slate-500">${item.tag === 'ADULT' ? '—' : (item.time_limit_minutes > 0 ? item.time_limit_minutes + ' phút' : 'Không GH')}</td>
                        <td class="py-2.5 font-bold ${item.tag === 'ADULT' || item.is_expired ? 'text-rose-600' : (item.remaining_minutes <= 15 ? 'text-amber-600' : 'text-emerald-600')}">
                            ${item.remaining_formatted}
                        </td>
                    </tr>
                `).join("");

            } catch (err) {
                console.error("Lỗi nạp usage stats:", err);
            }
        }

        // --- TẢI LỊCH SỬ YÊU CẦU & PHẢN HỒI ---
        async function fetchChildRequests() {
            try {
                const res = await childFetch("/requests/");
                if (!res.ok) return;
                const requests = await res.json();
                const container = document.getElementById("requests-history-list");
                const navBadge = document.getElementById("nav-pending-badge");

                if (navBadge) {
                    const pendingCount = requests.filter(r => r.status === "PENDING").length;
                    if (pendingCount > 0) {
                        navBadge.textContent = pendingCount;
                        navBadge.classList.remove("hidden");
                    } else {
                        navBadge.classList.add("hidden");
                    }
                }

                if (requests.length === 0) {
                    container.innerHTML = `<div class="p-8 text-center text-slate-400 text-xs">Chưa có yêu cầu nào được gửi.</div>`;
                    return;
                }

                container.innerHTML = requests.map(r => {
                    let statusBadge = "";
                    if (r.status === "APPROVED") {
                        statusBadge = `<span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">${dashboardIcon("circle-check")} ĐÃ ĐỒNG Ý</span>`;
                    } else if (r.status === "EXPIRED") {
                        statusBadge = '<span class="text-xs text-slate-500">Đã hết hạn</span>';
                    } else if (r.status === "REJECTED") {
                        statusBadge = `<span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800">${dashboardIcon("circle-x")} CHƯA ĐỒNG Ý</span>`;
                    } else {
                        statusBadge = `<span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">${dashboardIcon("hourglass")} ĐANG CHỜ PHẢN HỒI</span>`;
                    }

                    return `
                        <div class="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
                            <div class="flex items-center justify-between">
                                <span class="font-bold text-xs text-slate-800">${escapeHtml(r.target_detail)}</span>
                                ${statusBadge}
                            </div>
                            <div class="text-[11px] text-slate-500 italic">
                                "Lý do của con: ${escapeHtml(r.reason_from_child || 'Không có lý do')}"
                            </div>
                            ${r.parent_feedback ? `
                                <div class="mt-1 pt-1.5 border-t border-slate-200 text-[11px] font-semibold text-indigo-700 flex items-center gap-1">
                                    <span>${dashboardIcon("message-circle")} Cha Mẹ dặn:</span>
                                    <span>"${escapeHtml(r.parent_feedback)}"</span>
                                </div>
                            ` : ''}
                        </div>
                    `;
                }).join("");

            } catch (err) {
                console.error("Lỗi nạp requests:", err);
            }
        }

        // --- KHỞI TẠO BAN ĐẦU ---
        window.addEventListener("DOMContentLoaded", async () => {
            updateSoundUI();
            document.getElementById("unlock-target").addEventListener("input", updateUnlockRequestLabel);
            document.getElementById("unlock-type").addEventListener("change", updateUnlockRequestLabel);
            showBackendAddress();
            await fetchActiveChild();
            if (!currentChild) {
                openChildLoginModal();
                return;
            }
            document.getElementById("child-dashboard-content").classList.remove("hidden");
            openBrowserRequest();
            initWebSocket();
            connectWebTracking();
            fetchAllowedRules();
            fetchUsageStats();
            fetchChildRequests();

            document.addEventListener("visibilitychange", () => {
                resetDashboardSample();
                if (document.hidden || !currentChild) return;
                connectWebTracking();
                refreshChildTime();
            });

            window.addEventListener("focus", () => {
                if (currentChild && !document.hidden) {
                    dashboardInputAt = performance.now();
                    sampleDashboardUsage();
                    refreshChildTime();
                }
            });
            window.addEventListener("blur", resetDashboardSample);
            window.addEventListener("pagehide", resetDashboardSample);
            for (const event of ["pointermove", "pointerdown", "keydown", "wheel"]) {
                document.addEventListener(event, input => {
                    if (input.isTrusted) markDashboardActivity();
                }, { capture: true, passive: true });
            }
            markDashboardActivity();
            setInterval(sampleDashboardUsage, DASHBOARD_SAMPLE_MS);

            setInterval(() => {
                if (!currentChild || document.hidden) return;
                renderCountdownDisplay();
                if (performance.now() - usageRequestedAt >= 3000) fetchUsageStats();
            }, 1000);

            // Định kỳ cập nhật dữ liệu ngầm mỗi 10 giây
            setInterval(() => {
                if (!currentChild) return;
                connectWebTracking();
                fetchAllowedRules();
            }, 10000);
        });
