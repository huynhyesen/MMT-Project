#!/usr/bin/env bash
# ========================================================
#       MMT PARENTAL CONTROL - TRỢ LÝ AN TOÀN MÁY CON
# ========================================================

set -u

BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$BASE_DIR" || exit 1

# Xác thực các tham số trước khi yêu cầu quyền quản trị.
pair_needed=0
pserver=""
forwards=("$@")
while [ "$#" -gt 0 ]; do
    case "$1" in
        --pair) pair_needed=1 ;;
        --server)
            if [ "$#" -lt 2 ] || [ -z "$2" ] || [[ "$2" == --* ]]; then
                echo "[LỖI] Thiếu địa chỉ sau --server."
                exit 1
            fi
            pserver="$2"
            shift
            ;;
        *)
            echo "Cách dùng: bash Chay_MayCon.sh [--pair] [--server ĐỊA_CHỈ]"
            exit 1
            ;;
    esac
    shift
done

if [ "$EUID" -ne 0 ]; then
    echo "[*] Đang yêu cầu quyền quản trị để quản lý file hosts..."
    exec sudo -E bash "$BASE_DIR/Chay_MayCon.sh" "${forwards[@]}"
fi

VENV_PYTHON="$BASE_DIR/.venv/bin/python3"
run_as_owner() {
    if [ -n "${SUDO_USER:-}" ]; then
        sudo -u "$SUDO_USER" "$@"
    else
        "$@"
    fi
}
if ! command -v python3 >/dev/null 2>&1; then
    echo "[LỖI] Hãy cài Python 3.11 trở lên và mô-đun venv."
    exit 1
fi

if [ ! -x "$VENV_PYTHON" ]; then
    echo "[*] Đang tạo môi trường ảo Python (.venv)..."
    if ! run_as_owner python3 -m venv "$BASE_DIR/.venv"; then
        echo "[LỖI] Không thể tạo môi trường ảo. Hãy kiểm tra gói python3-venv."
        exit 1
    fi
fi

if ! "$VENV_PYTHON" -c "from websockets.asyncio.client import connect; import psutil" >/dev/null 2>&1; then
    echo "[*] Đang cài đặt thư viện cho Agent..."
    if ! run_as_owner "$VENV_PYTHON" -m pip install -r requirements.txt; then
        echo "[LỖI] Cài đặt thư viện thất bại."
        exit 1
    fi
    if ! "$VENV_PYTHON" -c "from websockets.asyncio.client import connect; import psutil" >/dev/null 2>&1; then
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
        pserver=$("$VENV_PYTHON" -c "from agent.lan_discovery import discover_parent_server; print(discover_parent_server(timeout=2.5) or '')")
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
    if ! "$VENV_PYTHON" -c "from agent.blocker import unblock_all_websites; raise SystemExit(0 if unblock_all_websites() else 1)"; then
        echo "[LỖI] Chưa gỡ được mục MMT trong file hosts."
        if [ "$status" -eq 0 ]; then
            exit 1
        fi
        return
    fi

    if command -v resolvectl >/dev/null 2>&1; then
        resolvectl flush-caches 2>/dev/null || true
    elif command -v systemd-resolve >/dev/null 2>&1; then
        systemd-resolve --flush-caches 2>/dev/null || true
    fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

echo "[*] Đang khởi chạy Trợ lý An toàn..."
"$VENV_PYTHON" agent/agent_main.py "${agent_args[@]}"
