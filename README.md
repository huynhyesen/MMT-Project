# Quản lý máy tính của trẻ

Ứng dụng giúp phụ huynh quản lý thời gian sử dụng máy tính của trẻ trên Windows và Linux. Mỗi hồ sơ trẻ ghép với một máy. Phụ huynh đặt giới hạn và duyệt yêu cầu trên dashboard web. Agent áp dụng quy tắc cho ứng dụng trên máy con, còn tiện ích Chrome/Edge áp dụng quy tắc cho trang web trong hồ sơ trình duyệt đã cài tiện ích.

## Chức năng

| Thành phần | Chức năng |
| --- | --- |
| Dashboard phụ huynh | Tạo hồ sơ và mã ghép nối, đặt hạn mức ngày và giờ giới nghiêm, quản lý quy tắc web và ứng dụng, duyệt hoặc từ chối yêu cầu, xem báo cáo và cảnh báo. |
| Góc Của Con | Đăng nhập bằng PIN, xem thời gian còn lại, mở web và gửi yêu cầu khi gặp giới hạn, xin thêm giờ hoặc xin mở web và ứng dụng, xem phản hồi và lịch sử yêu cầu. |
| Agent máy con | Đồng bộ quy tắc, ghi nhận hoạt động ứng dụng, chặn ứng dụng theo quy tắc và khóa màn hình khi đến giờ giới nghiêm hoặc hết hạn mức ngày. Khi máy con đang kết nối, phụ huynh có thể khóa, mở khóa hoặc gửi lời nhắn tới máy đã chọn. |
| Tiện ích Chrome/Edge | Duyệt web tự do có lọc, đếm giờ tab đang sử dụng, chặn và cảnh báo tên miền 18+ trong danh sách lọc. |
| Backend | Lưu hồ sơ, yêu cầu và dữ liệu sử dụng trong SQLite, tách báo cáo theo thiết bị và đặt lại bộ đếm lúc 00:00 theo múi giờ áp dụng. Mặc định là giờ Việt Nam (UTC+7). |

## Chuẩn bị

Cài **Python 3.11 trở lên** và Git trên hai máy. Trên Windows, kiểm tra lệnh `python --version` chạy được trong terminal. Trên Linux, cần có `python3`, mô-đun `venv` và quyền `sudo` trên máy con. Khi dùng trong gia đình, hai máy cần kết nối cùng mạng LAN để Agent có thể truy cập Backend.

Lấy nhánh `main` trên máy phụ huynh và máy con chạy Windows.

```bash
git clone --branch main https://github.com/huynhyesen/MMT-Project.git quan-ly-may-con
cd quan-ly-may-con
```

Trên máy con chạy Linux, phụ huynh cài Agent vào thư mục do quản trị viên quản lý. Launcher kiểm tra quyền sở hữu của mã nguồn và môi trường Python trước khi chạy với quyền quản trị. Dùng tài khoản quản trị để lấy bản cài mới, ưu tiên `/opt`.

```bash
sudo sh -c 'umask 022; git clone --branch main https://github.com/huynhyesen/MMT-Project.git /opt/quan-ly-may-con'
cd /opt/quan-ly-may-con
```

Nếu đang chạy Agent từ thư mục cá nhân, hãy tắt bản đó. Chọn **Đổi máy** trên hồ sơ trẻ để lấy mã mới rồi ghép nối lại từ bản cài trong `/opt`. Giữ mã nguồn và môi trường Python của bản cài thuộc `root`, với quyền đọc cho người dùng thường.

## Cài đặt và sử dụng

### 1. Khởi động máy phụ huynh

Chạy launcher từ thư mục dự án.

| Hệ điều hành | Lệnh |
| --- | --- |
| Windows, Command Prompt | `KhoiDong_ChaMe.bat` |
| Linux | `bash KhoiDong_ChaMe.sh` |

Launcher tạo môi trường Python khi cần và hỏi mật khẩu nếu `PARENT_PASSWORD` chưa được đặt. Backend chạy trong cửa sổ launcher. Nhấn `Ctrl+C` tại đó để dừng. Nếu cổng `8008` đang được dùng, hãy kiểm tra chương trình đang giữ cổng trước khi chạy lại.

Mở `http://localhost:8008/parent/` trên máy phụ huynh. Tên đăng nhập là **`parent`**. Dùng mật khẩu vừa nhập hoặc giá trị đã cấu hình trong `PARENT_PASSWORD`. Giữ Backend chạy trong lúc sử dụng app.

### 2. Tạo hồ sơ và ghép nối máy con

1. Trên dashboard phụ huynh, vào **Hồ sơ trẻ → Thêm hồ sơ bé**. Nhập tên trẻ, PIN 4 chữ số và hạn mức ngày. Bạn có thể đặt tên máy ngay trong biểu mẫu.
2. Sau khi lưu hồ sơ, dashboard hiện mã ghép nối dùng một lần, có hiệu lực **10 phút**.
3. Trên máy con, chạy `Chay_MayCon.bat` (Windows) hoặc `bash Chay_MayCon.sh` (Linux). Chấp nhận yêu cầu quyền quản trị rồi nhập mã ghép nối. Nếu Agent không tìm thấy Backend, nhập địa chỉ máy phụ huynh hiển thị trong launcher, ví dụ `http://192.168.1.10:8008`.
4. Sau khi ghép nối, giữ Agent chạy. Mở **Góc Của Con** từ Agent và nhập PIN của hồ sơ đã ghép.

Nếu mã hết hạn, mở thẻ hồ sơ và chọn **Mã ghép nối** để lấy mã mới. Để chuyển hồ sơ sang máy khác, chọn **Đổi máy**. Thao tác này thu hồi quyền truy cập của máy cũ. Nếu máy đích từng được ghép nối, chạy lại launcher với `--pair`. Trên Windows, chạy lệnh này từ Command Prompt đã mở bằng quyền quản trị.

```bat
Chay_MayCon.bat --pair
```

```bash
bash Chay_MayCon.sh --pair
```

Máy con đã ghép nối dùng địa chỉ đã lưu. Khi máy phụ huynh đổi IP hoặc cổng, chạy launcher máy con với `--server http://IP_MOI:8008`. Agent lưu địa chỉ mới sau khi Backend xác thực kết nối thiết bị.

### 3. Bật đếm giờ web và lọc 18+

Cài tiện ích trong từng hồ sơ Chrome hoặc Edge mà trẻ sử dụng trên máy con để áp dụng các quy tắc web trong hồ sơ đó.

1. Mở `chrome://extensions` hoặc `edge://extensions`.
2. Bật **Chế độ dành cho nhà phát triển**, chọn **Tải tiện ích đã giải nén** (*Load unpacked*) và chọn thư mục `browser-extension` trong dự án.
3. Giữ Agent đã ghép nối chạy rồi mở **Góc Của Con** từ Agent và đăng nhập PIN. Agent ghi địa chỉ Backend vào cấu hình của tiện ích trong cùng bản cài. Chờ dòng **Tiện ích đang lọc web và đếm giờ trong hồ sơ trình duyệt này**. Sau khi khởi động lại trình duyệt, mở lại dashboard để kết nối phiên theo dõi.

Khi cập nhật một máy đã ghép nối, chạy lại launcher Agent và bấm **Tải lại** trên thẻ tiện ích. Khi đổi địa chỉ Backend, dùng `--server` với launcher rồi mở lại Góc Của Con. Tiện ích đọc địa chỉ mới sau khi Agent kết nối thành công.

Nếu phân phối riêng thư mục tiện ích cho một Backend cố định, người đóng gói có thể thêm `browser-extension/backend-config.json` chứa `{"origin": "https://phuhuynh.example.com"}` trước khi giao bộ cài. Địa chỉ phải là địa chỉ máy con dùng để mở Góc Của Con và có thể kèm cổng. Nếu cài riêng tiện ích mà chưa có file cấu hình, phụ huynh có thể lưu địa chỉ Backend trong **Tùy chọn tiện ích**.

Web thông thường và tên miền chưa phân loại được mở ngay. Trên dashboard phụ huynh, dùng **Quy tắc Web/App** để đặt riêng một tên miền:

| Quy tắc | Khi trẻ mở web |
| --- | --- |
| **Cho mở** | Mở được trong hạn mức đã lưu. Chọn **Không giới hạn** nếu không muốn giới hạn riêng trang đó. |
| **Cần xin phép** | Trang thông báo có nút **Xin phép**, điền sẵn tên miền vào yêu cầu. |
| **Chặn** | Tiện ích chặn tên miền và tên miền con theo quy tắc đã lưu. |
| **Hết giờ** | Tab đang sử dụng chuyển sang màn hình hết giờ và có nút **Xin thêm giờ**. |

Đồng hồ trong **Góc Của Con** cập nhật từng giây khi có mẫu hoạt động mới và đồng bộ lại với Backend khi quay về dashboard. Trên Chrome và Edge, Góc Của Con tự ghi thời gian của tab đang có tiêu điểm, kể cả khi tiện ích chưa kết nối. Tiện ích ghi giờ các trang web khác theo tên miền. Thời gian ở dashboard và tab mới được ghi chung là **Trình duyệt**. Agent đo ứng dụng đang ở tiền cảnh khi người dùng vừa thao tác. Trên Linux, việc ghi giờ ứng dụng cần phiên X11 với `xprop` và `xprintidle`. Phiên Wayland vẫn có thể ghi giờ web bằng tiện ích.

Tiện ích đo thời gian khi tab được chọn và cửa sổ trình duyệt có tiêu điểm. Video đang phát có tiếng vẫn được tính trong tab hiển thị khi trẻ rời chuột và bàn phím. Báo cáo lưu tên miền và số giây. Ví dụ, `youtube.com` và `m.youtube.com` thuộc nhóm **Giải trí & Game**. Tên miền ngoài danh sách phân loại được xếp vào **Chưa phân loại**.

Tên miền 18+ thuộc bộ lọc bị chặn trước khi tải. Trang thông báo cho trẻ biết lý do và dashboard phụ huynh nhận cảnh báo có tên miền, hồ sơ và thời điểm. Các lần thử lại trên cùng tên miền trong vòng 5 phút được gộp. Tiện ích cần một phiên Góc Của Con đã đăng nhập để gửi cảnh báo. Bộ lọc áp dụng theo tên miền, nên nội dung 18+ bên trong một nền tảng thông thường có thể lọt qua.

Tiện ích kiểm tra tiêu đề, mô tả và một số đề mục hiển thị của trang chưa phân loại. Trên YouTube, tiện ích cũng xét các trang video, Shorts và livestream. Khi từ khóa khớp, tiện ích chỉ gửi tên miền. Cảnh báo trên YouTube được ghi riêng để phụ huynh xem xét mà không áp dụng chặn toàn bộ YouTube từ mục cảnh báo. Với trang chưa phân loại khác, phụ huynh có thể chọn **Chặn tên miền**. Lớp này chạy sau khi trang đã bắt đầu tải. Độ bao phủ phụ thuộc vào văn bản trang cung cấp và các từ khóa hiện có.

Máy phụ huynh có thể đặt `ADULT_DOMAINS_FILE` trỏ tới một file UTF-8 với mỗi tên miền trên một dòng. Backend đọc lại file định kỳ và gửi danh sách bổ sung cho tiện ích. Có thể cập nhật file từ một nguồn đã kiểm duyệt mà không gửi lịch sử duyệt web ra ngoài hệ thống. File hỗ trợ tối đa 10.000 tên miền và dung lượng tối đa khoảng 1 MiB.

Agent áp dụng quy tắc ứng dụng theo tên tiến trình, ví dụ `RobloxPlayerBeta.exe` hoặc `roblox`. Với quy tắc **Cho mở** có hạn mức riêng, Agent đóng ứng dụng khi chạm hạn mức đo được. Thời gian web trong Chrome/Edge được quản lý theo tên miền. Tùy chọn `--supervisor` khởi động lại Agent nếu tiến trình Agent dừng ngoài dự kiến. API `/ai/content-check` kiểm tra tên miền và cảnh báo khi văn bản được gửi vào khớp từ khóa. Phiên bản hiện tại chưa có mô hình AI quét nội dung trang, hình ảnh hoặc màn hình của trẻ.

### 4. Đặt giờ giới nghiêm

Trong dashboard phụ huynh, mở **Giờ giới nghiêm**, nhập giờ bắt đầu và kết thúc rồi bấm lưu. **Múi giờ áp dụng** mặc định là Việt Nam (`Asia/Ho_Chi_Minh`, UTC+7). Nhập `00:55` cho 12 giờ 55 phút đêm. Khung `00:55–06:00` bắt đầu lúc 00:55 và kết thúc đúng lúc 06:00.

Giờ giới nghiêm, hạn mức và báo cáo trong ngày đều theo múi giờ áp dụng. Để dùng giờ Việt Nam, chọn `Asia/Ho_Chi_Minh` rồi lưu.

Các lượt duyệt mở web/app và cộng giờ được cấp trong ngày hiện tại. Chúng hết hiệu lực lúc 00:00 theo múi giờ áp dụng. Hạn mức gốc do phụ huynh đặt được lưu riêng.

### Thông báo khi web hoặc ứng dụng bị chặn

Khi một trang web bị chặn, tab đó hiển thị tên miền và lý do. Nút **Xin phép** hoặc **Xin thêm giờ** xuất hiện khi quy tắc cho phép gửi yêu cầu tương ứng.

Khi Agent đóng ứng dụng bị chặn hoặc đã hết hạn mức riêng, trẻ thấy một cửa sổ nhỏ có tên ứng dụng, lý do và nút **Đóng**. Chạy Agent bằng launcher trong phiên đồ họa của máy con với Python có Tkinter để hiện cửa sổ này. Kiosk toàn màn hình chỉ dùng khi hết hạn mức ngày, đến giờ giới nghiêm hoặc phụ huynh khóa máy.

### 5. Chạy Agent dưới dạng dịch vụ nền

Sau khi ghép nối, dừng launcher trước khi chuyển sang dịch vụ. Dịch vụ chạy ngoài phiên đăng nhập đồ họa. Nếu cần tiện ích khay hệ thống, khóa bằng giao diện hoặc đo thời lượng ứng dụng ở tiền cảnh, hãy tiếp tục chạy launcher trong phiên đăng nhập của máy con.

- Trên Linux dùng systemd, vào `/opt/quan-ly-may-con` rồi chạy `sudo /usr/bin/python3 -Es agent/anti_tamper/systemd_service.py --install` để cài hoặc cập nhật cấu hình dịch vụ. Dùng `--uninstall` để gỡ dịch vụ.
- Trên Windows, dùng bản Python cài cho tất cả người dùng và đặt bản cài Agent cùng môi trường ảo trong `Program Files`, với quyền ghi dành cho quản trị viên. Chạy `.venv\Scripts\python.exe agent\anti_tamper\windows_service.py` để tạo script PowerShell, rồi chạy script đó trong PowerShell đã mở bằng quyền quản trị.

## Cập nhật và khôi phục

- Khi cập nhật, tắt Backend và Agent rồi sao lưu `backend/app.db` trên máy phụ huynh. Trong thư mục dự án đang ở nhánh `main`, chạy `git pull --ff-only origin main`. Với máy con Linux, chạy `sudo sh -c 'umask 022; git -C /opt/quan-ly-may-con pull --ff-only origin main'`. Khởi động lại Backend và Agent, sau đó bấm **Tải lại** trên thẻ tiện ích Chrome/Edge.
- Nếu dùng biến môi trường trong launcher riêng hoặc cấu hình triển khai, dùng các tên `PARENT_PASSWORD`, `DB_PATH` và `ADULT_DOMAINS_FILE`. Sau khi cập nhật cả hai máy và tải lại tiện ích, đăng nhập lại Trạm Phụ Huynh. Mở Góc Của Con từ Agent đã cập nhật để nhập lại PIN.
- Backend tạo cơ sở dữ liệu khi khởi động lần đầu. Bản cập nhật này thêm các bảng lưu trạng thái khóa và mốc đặt lại vào cơ sở dữ liệu hiện tại. Khi chuyển từ một phiên bản có cấu trúc bảng không tương thích, hãy dừng Backend, chuyển `backend/app.db` sang nơi sao lưu rồi khởi động lại để tạo cơ sở dữ liệu mới. Sau đó tạo lại hồ sơ trẻ và chạy launcher máy con với `--pair` để ghép nối lại.
- Nếu máy con còn mục chặn trong tệp `hosts` do Agent phiên bản cũ tạo, hãy dừng bản Agent đó rồi dùng quyền quản trị để dọn các mục có nhãn `AGENT_BLOCK` hoặc `MMT_BLOCK`. Giữ các dòng cấu hình khác trong tệp.

## Phát triển và kiểm thử

Backend dùng FastAPI, Uvicorn, SQLAlchemy và SQLite. Hai dashboard dùng HTML, JavaScript, Tailwind CSS và Chart.js, với tài nguyên được phục vụ từ Backend. Agent dùng Python và WebSocket để đồng bộ, còn tiện ích trình duyệt nằm trong `browser-extension`.

Từ thư mục gốc, tạo môi trường ảo, cài phụ thuộc và chạy kiểm thử.

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements.txt
python -m pytest -q
```

Trên Windows, có thể dùng `python -m venv .venv` rồi thay `python` trong hai lệnh cuối bằng `.venv\Scripts\python.exe`.

Để chạy Backend trực tiếp, có thể dùng `python -m backend.serve`. Lệnh hỏi mật khẩu nếu `PARENT_PASSWORD` chưa được đặt. Nếu gọi Uvicorn trực tiếp, đặt biến này trước khi chạy. Dùng HTTPS khi triển khai bên ngoài mạng LAN tin cậy để bảo vệ thông tin đăng nhập và ghép nối.

Khi thêm lớp Tailwind vào dashboard, dùng Tailwind CSS 3.4.19 để tạo lại `backend/app/assets/dashboard.css` từ HTML và JavaScript của hai dashboard, `backend/app/main.py` và `backend/app/services/classification.py`.

Chạy kiểm thử tiện ích và dashboard với Node.js 20 trở lên bằng lệnh `node --test browser-extension/tests/*.test.cjs`.
