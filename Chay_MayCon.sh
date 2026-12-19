#!/usr/bin/env bash
# ========================================================
#       TRỢ LÝ AN TOÀN MÁY CON
# ========================================================

set -u
umask 022
export PATH="/usr/sbin:/usr/bin:/sbin:/bin"

BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
cd "$BASE_DIR" || exit 1

# Xác thực các tham số trước khi yêu cầu quyền quản trị.
pair_needed=0
unblock_only=0
pserver=""
forwards=("$@")
while [ "$#" -gt 0 ]; do
    case "$1" in
        --pair) pair_needed=1 ;;
        --unblock-all) unblock_only=1 ;;
        --server)
            if [ "$#" -lt 2 ] || [ -z "$2" ] || [[ "$2" == --* ]]; then
                echo "[LỖI] Thiếu địa chỉ sau --server."
                exit 1
            fi
            pserver="$2"
            shift
            ;;
        *)
            echo "Cách dùng: bash Chay_MayCon.sh [--pair] [--server ĐỊA_CHỈ] [--unblock-all]"
            exit 1
            ;;
    esac
    shift
done

require_admin_owned() {
    local owner mode
    read -r owner mode < <(stat -c '%u %a' -- "$1") || return 1
    [[ "$owner" == 0 && ! -L "$1" ]] && (( (8#$mode & 8#22) == 0 ))
}

directory="$BASE_DIR"
while true; do
    if ! require_admin_owned "$directory"; then
        echo "[LỖI] $directory phải thuộc root và chỉ root được ghi. Hãy dùng bản cài trong /opt theo README."
        exit 1
    fi
    [[ "$directory" == / ]] && break
    directory="$(dirname "$directory")"
done

for entry in Chay_MayCon.sh agent agent/anti_tamper agent/anti_tamper/linux_runtime.py requirements.txt; do
    if ! require_admin_owned "$BASE_DIR/$entry"; then
        echo "[LỖI] $entry phải thuộc root và chỉ root được ghi. Hãy dùng bản cài trong /opt theo README."
        exit 1
    fi
done

if [ "$EUID" -ne 0 ]; then
    echo "[*] Đang yêu cầu quyền quản trị để quản lý file hosts..."
    exec sudo --preserve-env=DISPLAY,WAYLAND_DISPLAY,XAUTHORITY,XDG_RUNTIME_DIR \
        bash "$BASE_DIR/Chay_MayCon.sh" "${forwards[@]}"
fi

SYSTEM_PYTHON=/usr/bin/python3
VENV_PYTHON="$BASE_DIR/.venv/bin/python3"
RUNTIME_VALIDATOR="$BASE_DIR/agent/anti_tamper/linux_runtime.py"
if [ ! -x "$SYSTEM_PYTHON" ]; then
    echo "[LỖI] Hãy cài Python 3.11 trở lên và mô-đun venv."
    exit 1
fi

flush_dns() {
    if command -v resolvectl >/dev/null 2>&1; then
        resolvectl flush-caches 2>/dev/null || true
    elif command -v systemd-resolve >/dev/null 2>&1; then
        systemd-resolve --flush-caches 2>/dev/null || true
    fi
}

unblock_hosts() {
    "$SYSTEM_PYTHON" -I -c 'import sys; sys.path.append(sys.argv[1]); from blocker import unblock_all_websites; sys.exit(0 if unblock_all_websites() else 1)' "$BASE_DIR/agent"
}

if [ "$unblock_only" -eq 1 ]; then
    "$SYSTEM_PYTHON" -I "$RUNTIME_VALIDATOR" "$BASE_DIR" || exit 1
    unblock_hosts || exit 1
    flush_dns
    echo "[OK] Đã gỡ các mục chặn của ứng dụng trong tệp hosts."
    exit 0
fi

if [ ! -e .venv ] && [ ! -L .venv ]; then
    echo "[*] Đang tạo môi trường ảo Python (.venv)..."
    if ! "$SYSTEM_PYTHON" -I -m venv "$BASE_DIR/.venv"; then
        echo "[LỖI] Không thể tạo môi trường ảo. Hãy kiểm tra gói python3-venv."
        exit 1
    fi
fi
"$SYSTEM_PYTHON" -I "$RUNTIME_VALIDATOR" "$BASE_DIR" "$VENV_PYTHON" || exit 1

if ! "$VENV_PYTHON" -I -c "from websockets.asyncio.client import connect; import psutil" >/dev/null 2>&1; then
    echo "[*] Đang cài đặt thư viện cho Agent..."
    if ! "$VENV_PYTHON" -I -m pip --isolated install -r "$BASE_DIR/requirements.txt"; then
        echo "[LỖI] Cài đặt thư viện thất bại."
        exit 1
    fi
    if ! "$VENV_PYTHON" -I -c "from websockets.asyncio.client import connect; import psutil" >/dev/null 2>&1; then
        echo "[LỖI] Không thể nạp thư viện của Agent."
        exit 1
    fi
fi

if [ ! -f agent/config.local.json ]; then
    pair_needed=1
fi

agent_args=()
if [ "$pair_needed" -eq 1 ]; then
    if [ -z "$pserver" ]; then
        echo "[*] Đang tự động dò tìm máy chủ phụ huynh trong mạng LAN..."
        pserver=$("$VENV_PYTHON" -I -c 'import sys; sys.path.append(sys.argv[1]); from lan_discovery import discover_parent_server; print(discover_parent_server(timeout=2.5) or "")' "$BASE_DIR/agent")
        default_server="${pserver:-http://127.0.0.1:8008}"
        if ! read -r -p "Địa chỉ máy chủ phụ huynh [$default_server]: " input_server; then
            exit 1
        fi
        pserver="${input_server:-$default_server}"
    fi
    while true; do
        if ! read -r -p "Nhập mã ghép nối từ Cha Mẹ: " pcode; then
            exit 1
        fi
        if [ -n "$pcode" ]; then
            break
        fi
        echo "[!] Mã ghép nối không được để trống."
    done
    agent_args+=(--pair-code "$pcode")
fi
if [ -n "$pserver" ]; then
    agent_args+=(--server "$pserver")
fi

cleanup() {
    local status=$?
    if ! unblock_hosts; then
        echo "[LỖI] Chưa gỡ được các mục chặn của ứng dụng trong tệp hosts."
        if [ "$status" -eq 0 ]; then
            exit 1
        fi
        return
    fi

    flush_dns
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

echo "[*] Đang khởi chạy Trợ lý An toàn..."
"$VENV_PYTHON" -E -s "$BASE_DIR/agent/agent_main.py" "${agent_args[@]}"
