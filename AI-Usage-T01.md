# Nhật ký sử dụng AI – Template 1

**Template:** T01 – Phân tích yêu cầu

**Đồ án:** Xây Dựng Ứng Dụng Hỗ Trợ Quản Lý Việc Sử Dụng Máy Tính Của Trẻ Em

**Kho mã nguồn:** https://github.com/huynhyesen/MMT-Project

**Thời gian ghi nhận:** 20/10/2026 đến 24/12/2026 (UTC+7)

Nhật ký ghi nhận các prompt dẫn đến thay đổi mã nguồn, mã kiểm thử hoặc tài liệu của ứng dụng. Bản ghi có liên kết Git dùng giờ commit hoặc giờ gửi prompt thực tế trong hội thoại để đối chiếu. Bản ghi chưa có commit dùng ngày/giờ thực hiện.

## W01 – 19/10/2026 đến 25/10/2026

| ID prompt | Timestamp (UTC+7) | Đường dẫn file liên quan | Mục đích sử dụng AI |
|---|---|---|---|
| T01-20261020-001 | 20/10/2026 22:12:10 | `backend/app/main.py`<br>`parent-app/index.html`<br>`child-app/index.html`<br>[Commit `b954069`](https://github.com/huynhyesen/MMT-Project/commit/b954069) | Sửa kết nối giữa Trạm Phụ Huynh và Góc Của Con, đồng bộ API và WebSocket. |
| T01-20261020-002 | 20/10/2026 22:31:25 | `backend/app/main.py`<br>`backend/app/models.py`<br>`parent-app/index.html`<br>`child-app/index.html`<br>[Commit `b954069`](https://github.com/huynhyesen/MMT-Project/commit/b954069) | Bổ sung quy trình xin phép phụ huynh trước khi vào web/phần mềm và thống kê thời gian sử dụng từng mục. |
| T01-20261020-003 | 20/10/2026 22:47:10 | `backend/app/main.py`<br>`parent-app/index.html`<br>`child-app/index.html`<br>[Commit `b954069`](https://github.com/huynhyesen/MMT-Project/commit/b954069) | Sửa lỗi mở web sau khi được duyệt, bổ sung nút đặt lại ở phụ huynh/con cái và đếm thời lượng từng web/ứng dụng. |
| T01-20261020-004 | 20/10/2026 23:56:36 | `README.md`<br>`backend/app/main.py`<br>`agent/agent_main.py`<br>`agent/blocker.py`<br>[Commit `b954069`](https://github.com/huynhyesen/MMT-Project/commit/b954069) | Đồng bộ mã nguồn theo `README.md` và cập nhật lại tài liệu `README.md` khớp với kiến trúc thực tế. |
| T01-20261021-001 | 21/10/2026 00:30:15 | `backend/app/main.py`<br>`backend/app/models.py`<br>`parent-app/index.html`<br>`child-app/index.html`<br>[Commit `240a353`](https://github.com/huynhyesen/MMT-Project/commit/240a353) | Bổ sung khung giờ giới nghiêm ban đêm (mặc định 22:00 – 06:00, cho phép cha mẹ tùy chỉnh). |
| T01-20261021-002 | 21/10/2026 00:50:32 | `parent-app/index.html`<br>`child-app/index.html`<br>`backend/app/main.py`<br>[Commit `240a353`](https://github.com/huynhyesen/MMT-Project/commit/240a353) | Bổ sung biểu đồ thống kê trực quan và thiết lập giới hạn thời gian nhanh cho từng mục. |
| T01-20261021-003 | 21/10/2026 10:22:20 | `parent-app/index.html`<br>`child-app/index.html`<br>`parent-app/style.css`<br>`child-app/style.css`<br>[Commit `240a353`](https://github.com/huynhyesen/MMT-Project/commit/240a353) | Thiết kế lại giao diện Phụ huynh và Con cái theo bố cục menu chia tab và bổ sung tệp CSS định dạng giao diện. |
| T01-20261021-004 | 21/10/2026 11:52:39 | `backend/app/main.py`<br>`child-app/index.html`<br>`agent/agent_main.py`<br>[Commit `240a353`](https://github.com/huynhyesen/MMT-Project/commit/240a353) | Sửa lỗi bộ đếm thời gian bị reset mỗi phút và bổ sung kiểm tra quyền mở web/app kèm đếm giờ sử dụng. |
| T01-20261021-005 | 21/10/2026 12:50:24 | `agent/agent_main.py`<br>`agent/blocker.py`<br>`agent/ai_filter/content_guard.py`<br>`agent/ai_filter/text_analyzer.py`<br>`agent/ai_filter/image_analyzer.py`<br>`agent/anti_tamper/supervisor.py`<br>[Commit `9eb938e`](https://github.com/huynhyesen/MMT-Project/commit/9eb938e) | Bổ sung giám sát tiến trình ngầm, chống tắt Agent, ghép nối thiết bị theo HWID và lọc nội dung văn bản/hình ảnh theo thời gian thực. |
| T01-20261023-001 | 23/10/2026 13:10:01 | `parent-app/script.js`<br>`child-app/script.js`<br>`parent-app/index.html`<br>`child-app/index.html`<br>[Commit `3a1372c`](https://github.com/huynhyesen/MMT-Project/commit/3a1372c) | Tách mã JavaScript từ HTML sang các tệp `script.js` riêng cho giao diện Phụ huynh và Con cái. |
| T01-20261023-002 | 23/10/2026 13:51:29 | `KhoiDong_ChaMe.sh`<br>`KhoiDong_ChaMe.bat`<br>`Chay_MayCon.sh`<br>`Chay_MayCon.bat`<br>`agent/lan_discovery.py`<br>`agent/tray_companion.py`<br>`agent/kiosk_lock.py`<br>[Commit `3a1372c`](https://github.com/huynhyesen/MMT-Project/commit/3a1372c) | Bổ sung âm thanh thông báo, tự động tìm máy chủ trong mạng LAN (UDP Discovery), khay hệ thống, màn hình khóa Kiosk và các script khởi động nhanh trên Linux/Windows. |
| T01-20261023-003 | 23/10/2026 14:51:32 | `agent/agent_main.py`<br>`agent/blocker.py`<br>`GoChan_MayCon.sh`<br>`GoChan_MayCon.bat`<br>[Commit `3a1372c`](https://github.com/huynhyesen/MMT-Project/commit/3a1372c) | Sửa lỗi dữ liệu yêu cầu mẫu khi khởi tạo và bổ sung cơ chế dọn sạch danh sách chặn khi tắt Agent máy con. |

## W02 – 26/10/2026 đến 01/11/2026

| ID prompt | Timestamp (UTC+7) | Đường dẫn file liên quan | Mục đích sử dụng AI |
|---|---|---|---|
| T01-20261031-001 | 31/10/2026 07:53:11 | `backend/app/main.py`<br>`backend/app/routers/devices.py`<br>`backend/app/routers/relay.py`<br>`backend/app/services/classification.py`<br>`backend/app/services/formatters.py`<br>`backend/app/services/realtime.py`<br>`backend/tests/test_routers.py`<br>[Commit `5e08c28`](https://github.com/huynhyesen/MMT-Project/commit/5e08c28) | Tái cấu trúc Backend theo router/service, sửa lỗi không mở được giao diện và không kết nối được từ máy khác qua mạng LAN/WAN. |
| T01-20261031-002 | 31/10/2026 10:42:19 | `Chay_MayCon.sh`<br>`Chay_MayCon.bat`<br>`KhoiDong_ChaMe.sh`<br>`KhoiDong_ChaMe.bat`<br>`backend/app/routers/devices.py`<br>`backend/app/routers/relay.py`<br>[Commit `2386230`](https://github.com/huynhyesen/MMT-Project/commit/2386230) | Kiểm tra và sửa lỗi đồng bộ giữa các script khởi động, router thiết bị và kênh WebSocket Relay. |
| T01-20261101-001 | 01/11/2026 23:31:28 (giờ commit) | `backend/app/main.py`<br>`backend/app/routers/devices.py`<br>`backend/app/routers/relay.py`<br>[Commit `632f235`](https://github.com/huynhyesen/MMT-Project/commit/632f235) | Sửa xử lý định tuyến, phản hồi trạng thái thiết bị và chuyển tiếp lệnh trên `main.py` và `relay.py`. |

## W03 – 02/11/2026 đến 08/11/2026

| ID prompt | Timestamp (UTC+7) | Đường dẫn file liên quan | Mục đích sử dụng AI |
|---|---|---|---|
| T01-20261103-001 | 03/11/2026 10:36:23 | `Chay_MayCon.sh`<br>`Chay_MayCon.bat`<br>`KhoiDong_ChaMe.sh`<br>`KhoiDong_ChaMe.bat`<br>`backend/app/main.py`<br>`parent-app/script.js`<br>`child-app/index.html`<br>`child-app/script.js`<br>[Commit `83bb218`](https://github.com/huynhyesen/MMT-Project/commit/83bb218)<br>[Commit `7520f82`](https://github.com/huynhyesen/MMT-Project/commit/7520f82) | Gộp nút đặt lại bị trùng, xóa phần tự điền và tab kiểm tra web dư thừa trong `child-app`, bổ sung header chống cache và sửa lỗi script khởi động. |
| T01-20261104-001 | 04/11/2026 12:42:12 | `backend/app/main.py`<br>`parent-app/index.html`<br>`parent-app/script.js`<br>`child-app/index.html`<br>`child-app/script.js`<br>[Commit `2bcde26`](https://github.com/huynhyesen/MMT-Project/commit/2bcde26) | Xóa hồ sơ mặc định "Bé An" để phụ huynh chủ động tạo hồ sơ khi sử dụng lần đầu. |
| T01-20261104-002 | 04/11/2026 13:19:15 | `agent/config.json`<br>`backend/app/routers/devices.py`<br>`backend/app/main.py`<br>`parent-app/script.js`<br>[Commit `6442bd8`](https://github.com/huynhyesen/MMT-Project/commit/6442bd8) | Xóa các thiết bị mặc định, đặt lại cấu hình ghép nối Agent và hoàn thiện trạng thái trống trên giao diện. |
| T01-20261104-003 | 04/11/2026 13:31:56 | `backend/app/main.py`<br>`agent/agent_main.py`<br>`parent-app/script.js`<br>`child-app/script.js`<br>`backend/tests/test_routers.py`<br>[Commit `6442bd8`](https://github.com/huynhyesen/MMT-Project/commit/6442bd8) | Chuẩn hóa cơ chế tự động chuyển ngày lúc 00:00 (đặt lại thời gian sử dụng, hết hạn yêu cầu cũ và đồng bộ qua WebSocket). |

## W04 – 09/11/2026 đến 15/11/2026

| ID prompt | Timestamp (UTC+7) | Đường dẫn file liên quan | Mục đích sử dụng AI |
|---|---|---|---|
| T01-20261111-001 | 11/11/2026 11:00:50 | `agent/blocker.py`<br>`agent/agent_main.py`<br>`GoChan_MayCon.sh`<br>`backend/app/routers/devices.py`<br>`backend/app/main.py` | Rà soát toàn bộ dự án, sửa lỗi bảo vệ tiến trình hệ thống, phạm vi biến khóa từ xa, quyền `sudo` gỡ chặn và trạng thái `OFFLINE` khi ngắt WebSocket. |
| T01-20261111-002 | 11/11/2026 13:31:15 | `backend/app/main.py`<br>`backend/app/schemas.py`<br>`agent/agent_main.py`<br>`agent/tray_companion.py`<br>`child-app/index.html`<br>`child-app/script.js`<br>`parent-app/script.js`<br>`backend/tests/test_routers.py` | Chuẩn hóa mô hình gán 1 máy con = 1 hồ sơ bé theo HWID, bỏ bước đổi tài khoản thủ công trên máy con. |

## W05 – 16/11/2026 đến 22/11/2026

| ID prompt | Timestamp (UTC+7) | Đường dẫn file liên quan | Mục đích sử dụng AI |
|---|---|---|---|
| T01-20261121-001 | 21/11/2026 01:16:06 (giờ commit) | `backend/app/main.py`<br>`backend/app/routers/devices.py`<br>`backend/app/security.py`<br>`backend/tests/test_enrollment.py`<br>[Commit `3472a5c`](https://github.com/huynhyesen/MMT-Project/commit/3472a5c) | Cải tiến ghép mỗi hồ sơ trẻ với một thiết bị và phân quyền theo thiết bị. |
| T01-20261121-002 | 21/11/2026 21:57:30 (giờ commit) | `browser-extension/worker.js`<br>`browser-extension/manifest.json`<br>`backend/app/main.py`<br>[Commit `b72842f`](https://github.com/huynhyesen/MMT-Project/commit/b72842f) | Sửa lỗi đếm giờ web đã được cấp quyền và bổ sung lọc tên miền 18+. |
| T01-20261121-003 | 21/11/2026 22:06:55 (giờ commit) | `README.md`<br>[Commit `8544f7c`](https://github.com/huynhyesen/MMT-Project/commit/8544f7c) | Viết lại hướng dẫn cài đặt và sử dụng bằng tiếng Việt. |
| T01-20261121-004 | 21/11/2026 22:49:11 (giờ commit) | `backend/app/services/curfew.py`<br>`backend/tests/test_enrollment.py`<br>[Commit `1a59ef4`](https://github.com/huynhyesen/MMT-Project/commit/1a59ef4) | Sửa lỗi khóa sớm do tính giờ giới nghiêm sai múi giờ. |
| T01-20261121-005 | 21/11/2026 22:57:38 (giờ commit) | `browser-extension/worker.js`<br>`child-app/script.js`<br>`backend/app/main.py`<br>[Commit `f7ab882`](https://github.com/huynhyesen/MMT-Project/commit/f7ab882) | Sửa lỗi thống kê thời gian khi chuyển tab sau khi được duyệt. |
| T01-20261121-006 | 21/11/2026 23:08:05 (giờ commit) | `backend/app/main.py`<br>`backend/tests/test_enrollment.py`<br>`agent/web_policy.py`<br>[Commit `3870ec1`](https://github.com/huynhyesen/MMT-Project/commit/3870ec1) | Sửa luồng ghi nhận YouTube theo giây và đưa thời lượng vào nhóm Giải trí. |

## W06 – 23/11/2026 đến 29/11/2026

| ID prompt | Timestamp (UTC+7) | Đường dẫn file liên quan | Mục đích sử dụng AI |
|---|---|---|---|
| T01-20261124-001 | 24/11/2026 00:09:09 (giờ commit) | `browser-extension/worker.js`<br>`browser-extension/tests/worker.test.cjs`<br>`backend/app/main.py`<br>[Commit `201e898`](https://github.com/huynhyesen/MMT-Project/commit/201e898) | Áp dụng quy tắc chặn tên miền của phụ huynh trong tiện ích. |
| T01-20261124-002 | 24/11/2026 00:31:24 (giờ commit) | `browser-extension/blocked.js`<br>`browser-extension/worker.js`<br>`child-app/script.js`<br>`backend/app/main.py`<br>[Commit `270cafe`](https://github.com/huynhyesen/MMT-Project/commit/270cafe) | Bổ sung duyệt web tự do có lọc, giải thích chặn và xin thêm giờ. |
| T01-20261124-003 | 24/11/2026 00:39:30 (giờ commit) | `agent/monitor.py`<br>`agent/agent_main.py`<br>`browser-extension/worker.js`<br>`child-app/script.js`<br>[Commit `ddb3325`](https://github.com/huynhyesen/MMT-Project/commit/ddb3325) | Cải tiến đếm giờ app và web đang ở tiền cảnh. |
| T01-20261124-004 | 24/11/2026 00:53:43 (giờ commit) | `backend/app/services/curfew.py`<br>`backend/app/services/classification.py`<br>`agent/ai_filter/text_analyzer.py`<br>`agent/blocker.py`<br>[Commit `e2007d3`](https://github.com/huynhyesen/MMT-Project/commit/e2007d3) | Mặc định giờ Việt Nam và cải tiến nhận diện tên miền, tiến trình. |
| T01-20261124-005 | 24/11/2026 21:07:28 (giờ commit) | `backend/app/services/classification.py`<br>`browser-extension/adult-rules.json`<br>`backend/tests/test_enrollment.py`<br>[Commit `8dcee4b`](https://github.com/huynhyesen/MMT-Project/commit/8dcee4b) | Sửa phân loại học tập và bổ sung tên miền 18+ bị bỏ sót. |
| T01-20261124-006 | 24/11/2026 21:28:25 (giờ commit) | `backend/app/services/curfew.py`<br>`child-app/script.js`<br>`parent-app/script.js`<br>`backend/app/assets/dashboard.js`<br>[Commit `baccf12`](https://github.com/huynhyesen/MMT-Project/commit/baccf12) | Đồng bộ giờ giới nghiêm và bổ sung các nhóm thời lượng trên biểu đồ. |
| T01-20261126-001 | 26/11/2026 18:23:25 (giờ commit) | `browser-extension/pulse.js`<br>`browser-extension/worker.js`<br>`backend/app/main.py`<br>`parent-app/script.js`<br>[Commit `daf6a00`](https://github.com/huynhyesen/MMT-Project/commit/daf6a00) | Bổ sung cảnh báo 18+ theo tiêu đề và mô tả của tên miền mới. |
| T01-20261128-001 | 28/11/2026 21:25:37 (giờ commit) | `backend/app/main.py`<br>`backend/app/models.py`<br>`agent/agent_main.py`<br>`browser-extension/pulse.js`<br>[Commit `dc63396`](https://github.com/huynhyesen/MMT-Project/commit/dc63396) | Áp dụng quyền theo ngày, hạn mức riêng cho app và cảnh báo video YouTube. |
| T01-20261128-002 | 28/11/2026 21:27:09 (giờ commit) | `README.md`<br>[Commit `7b89320`](https://github.com/huynhyesen/MMT-Project/commit/7b89320) | Cập nhật hướng dẫn cài đặt và cập nhật sử dụng nhánh `main`. |

## W07 – 30/11/2026 đến 06/12/2026

| ID prompt | Timestamp (UTC+7) | Đường dẫn file liên quan | Mục đích sử dụng AI |
|---|---|---|---|
| T01-20261201-001 | 01/12/2026 10:14:27 (giờ commit) | `backend/app/main.py`<br>`agent/usage_queue.py`<br>`browser-extension/worker.js`<br>`backend/tests/test_enrollment.py`<br>[Commit `640ff4b`](https://github.com/huynhyesen/MMT-Project/commit/640ff4b) | Sửa gia hạn app, mất mẫu khi mất mạng và đếm trùng khi gửi lại. |
| T01-20261201-002 | 01/12/2026 10:16:36 (giờ commit) | `backend/tests/test_enrollment.py`<br>[Commit `7ebea4a`](https://github.com/huynhyesen/MMT-Project/commit/7ebea4a) | Bổ sung kiểm thử hết hạn gia hạn app và duyệt muộn qua nửa đêm. |

## W08 – 07/12/2026 đến 13/12/2026

| ID prompt | Timestamp (UTC+7) | Đường dẫn file liên quan | Mục đích sử dụng AI |
|---|---|---|---|
| T01-20261207-001 | 07/12/2026 16:39:22 (giờ commit) | `agent/lock_state.py`<br>`backend/app/main.py`<br>`browser-extension/worker.js`<br>`backend/tests/test_agent_policy.py`<br>[Commit `de6fce4`](https://github.com/huynhyesen/MMT-Project/commit/de6fce4) | Rà soát và dọn mã nguồn, sửa xung đột giữa khóa thủ công, khóa do giới nghiêm và khóa do hết hạn mức. Đồng bộ ghi nhận thời lượng web theo ngày của hộ gia đình. |
| T01-20261207-002 | 07/12/2026 21:13:33 (giờ commit) | `backend/app/main.py`<br>`backend/app/models.py`<br>`backend/app/services/curfew.py`<br>`backend/tests/test_enrollment.py`<br>[Commit `193cd70`](https://github.com/huynhyesen/MMT-Project/commit/193cd70) | Bỏ `auto_migrate_db()` vì cơ sở dữ liệu cũ chỉ dùng để thử nghiệm. Bổ sung các trường và giá trị mặc định vào mô hình SQLAlchemy để tạo bảng mới. Sửa logic thiết lập hạn mức và giờ giới nghiêm qua nửa đêm. |
| T01-20261210-001 | 10/12/2026 20:43:51 (giờ commit) | `backend/app/security.py`<br>`backend/app/database.py`<br>`backend/serve.py`<br>`browser-extension/worker.js`<br>`README.md`<br>[Commit `c7f9111`](https://github.com/huynhyesen/MMT-Project/commit/c7f9111) | Bỏ tên MMT khỏi giao diện và tên biến. Đổi `MMT_PARENT_PASSWORD` thành `PARENT_PASSWORD` và đồng bộ tên cấu hình giữa launcher, Backend, Agent và tiện ích trình duyệt. |
| T01-20261210-002 | 10/12/2026 21:54:49 (giờ commit) | `child-app/child_dashboard.py`<br>`parent-app/parent_dashboard.py`<br>[Commit `76050f6`](https://github.com/huynhyesen/MMT-Project/commit/76050f6) | Xóa giao diện ứng dụng desktop cũ, thống nhất sử dụng giao diện web cho Trạm Phụ Huynh và Góc Của Con. |

## W09 – 14/12/2026 đến 20/12/2026

| ID prompt | Timestamp (UTC+7) | Đường dẫn file liên quan | Mục đích sử dụng AI |
|---|---|---|---|
| T01-20261219-001 | 19/12/2026 07:49:01 (giờ commit) | `Chay_MayCon.sh`<br>`agent/agent_main.py`<br>`agent/anti_tamper/linux_runtime.py`<br>`agent/anti_tamper/systemd_service.py`<br>`agent/anti_tamper/windows_service.py`<br>`backend/app/main.py`<br>`backend/app/routers/relay.py`<br>`browser-extension/worker.js`<br>`backend/tests/test_agent_services.py`<br>`backend/tests/test_enrollment.py`<br>[Commit `9ee637d`](https://github.com/huynhyesen/MMT-Project/commit/9ee637d) | Sửa lỗi dịch vụ Agent trên Linux/Windows, kiểm tra quyền sở hữu thư mục chạy, đồng bộ trạng thái khóa máy và bổ sung kiểm thử tự động. |
| T01-20261219-002 | 19/12/2026 08:27:12 (giờ commit) | `Chay_MayCon.bat`<br>`Chay_MayCon.sh`<br>`GoChan_MayCon.bat`<br>`GoChan_MayCon.sh`<br>`agent/agent_main.py`<br>`agent/blocker.py`<br>`agent/tray_companion.py`<br>`agent/web_policy.py`<br>`child-app/script.js`<br>[Commit `95e4e01`](https://github.com/huynhyesen/MMT-Project/commit/95e4e01) | Bỏ chặn mức mạng qua file `hosts`, chuyển việc chặn website sang tiện ích trình duyệt và cập nhật thông báo chặn ứng dụng trên khay hệ thống. |
| T01-20261219-003 | 19/12/2026 19:05:07 (giờ commit) | `Chay_MayCon.bat`<br>`KhoiDong_ChaMe.bat`<br>`KhoiDong_ChaMe.sh`<br>`agent/agent_main.py`<br>`agent/blocker.py`<br>`agent/monitor.py`<br>`backend/app/main.py`<br>`child-app/index.html`<br>`child-app/script.js`<br>`parent-app/script.js`<br>[Commit `7053ed8`](https://github.com/huynhyesen/MMT-Project/commit/7053ed8) | Rà soát và xóa mã nguồn dư thừa trên Backend, Agent, giao diện Phụ huynh/Con và các tệp khởi động. |
| T01-20261220-001 | 20/12/2026 11:35:05 (giờ commit) | `agent/agent_main.py`<br>`agent/monitor.py`<br>`agent/lock_state.py`<br>`browser-extension/pulse.js`<br>`browser-extension/worker.js`<br>`backend/app/main.py`<br>`backend/app/schemas.py`<br>`child-app/script.js`<br>[Commit `0996c7f`](https://github.com/huynhyesen/MMT-Project/commit/0996c7f) | Tìm nguyên nhân bộ đếm cập nhật ngắt quãng và thời gian duyệt web bị bỏ sót. Sửa cách ghi nhận hoạt động khi đổi cửa sổ hoặc tab, tính thời lượng bằng đồng hồ đơn điệu và đồng bộ bộ đếm với Backend. Giữ điều kiện dừng khi khóa máy, đến giờ giới nghiêm hoặc hết hạn mức. |
| T01-20261220-002 | 20/12/2026 23:06:16 (giờ commit) | `child-app/script.js`<br>`browser-extension/connect.js`<br>`browser-extension/worker.js`<br>`backend/app/main.py`<br>`browser-extension/tests/dashboard.test.cjs`<br>[Commit `626f7ea`](https://github.com/huynhyesen/MMT-Project/commit/626f7ea) | Sửa lỗi bộ đếm ngừng khi đứng ở Góc Của Con. Cho dashboard ghi nhận hoạt động của tab đang có tiêu điểm và đồng bộ lại sau khi tiện ích gửi xong dữ liệu duyệt web. |

Đợt kiểm tra ban đầu vượt qua 67 bài kiểm thử Python và 33 bài kiểm thử JavaScript.

## W10 – 21/12/2026 đến 27/12/2026

| ID prompt | Timestamp (UTC+7) | Đường dẫn file liên quan | Mục đích sử dụng AI |
|---|---|---|---|
| T01-20261221-001 | 21/12/2026 00:40:58 (giờ commit) | `Chay_MayCon.bat`<br>`.gitignore`<br>[Commit `2cae81e`](https://github.com/huynhyesen/MMT-Project/commit/2cae81e) | Sửa launcher khi `pip` trong `.venv` bị lỗi byte NUL trên Windows. Bổ sung kiểm tra Python và phụ thuộc, lưu bản sao môi trường lỗi rồi tạo lại. |
| T01-20261221-002 | 21/12/2026 01:06:35 (giờ commit) | `Chay_MayCon.bat`<br>`KhoiDong_ChaMe.bat`<br>`child-app/index.html`<br>[Commit `91a9db8`](https://github.com/huynhyesen/MMT-Project/commit/91a9db8) | Sửa lỗi Windows CMD đọc các tệp khởi động và hỗ trợ nhấn Enter khi đăng nhập PIN. Thử ghép nối Agent trên Windows với Backend trên máy chính. |
| T01-20261221-005 | 21/12/2026 21:12:43 (giờ commit) | `agent/cloud_sync.py`<br>`agent/agent_main.py`<br>`browser-extension/worker.js`<br>`browser-extension/options.js`<br>`README.md`<br>[Commit `f704c51`](https://github.com/huynhyesen/MMT-Project/commit/f704c51) | Bỏ bước nhập địa chỉ Backend trong tiện ích khi cài cùng Agent. Agent ghi cấu hình sau khi ghép nối hoặc kết nối thành công. Kiểm thử một hồ sơ Chrome mới tự kết nối và ghi thời gian web. |
| T01-20261221-007 | 21/12/2026 22:23:22 (giờ commit) | `backend/app/main.py`<br>`backend/app/services/formatters.py`<br>`parent-app/index.html`<br>`parent-app/script.js`<br>`backend/tests/test_enrollment.py`<br>[Commit `d38583e`](https://github.com/huynhyesen/MMT-Project/commit/d38583e) | Sửa Trạm Phụ Huynh hiển thị 60 phút của quy tắc gốc thay cho quyền 30 phút đã cấp cho YouTube. Hiển thị hạn mức đang áp dụng theo hồ sơ và cập nhật thời gian còn lại theo giây. |
| T01-20261221-008 | 21/12/2026 22:23:22 (giờ commit) | `child-app/index.html`<br>`child-app/script.js`<br>`browser-extension/tests/dashboard.test.cjs`<br>[Commit `d38583e`](https://github.com/huynhyesen/MMT-Project/commit/d38583e) | Sửa Góc Của Con cập nhật hạn mức khi quy tắc thay đổi hoặc khi quay lại từ một tab web. Tách nhãn hạn mức dùng máy theo ngày khỏi hạn mức từng web. Kiểm tra trên Windows thấy thời gian còn lại của YouTube giảm từ 24 phút 39 giây xuống 24 phút 33 giây sau khi dùng thêm 6 giây. |
| T01-20261221-009 | 21/12/2026 22:23:22 (giờ commit) | `browser-extension/adult-rules.json`<br>`browser-extension/pulse.js`<br>`backend/tests/test_services.py`<br>`browser-extension/tests/worker.test.cjs`<br>[Commit `d38583e`](https://github.com/huynhyesen/MMT-Project/commit/d38583e) | Mở rộng bộ lọc 18+ để chặn tên miền chứa `hentai` ở dạng viết liền. Bổ sung từ khóa vào lớp cảnh báo nội dung và kiểm thử chặn trước khi tải bằng tên miền giả lập trên Chrome. |
| T01-20261224-001 | 24/12/2026 10:09:15 (chưa commit) | `AI-Usage-T01.md` | Đối chiếu lịch sử Git và hội thoại để bổ sung các prompt còn thiếu từ W01–W10 vào nhật ký `AI-Usage-T01.md`. |

