#!/usr/bin/env bash
# ========================================================
#       GỠ CHẶN MÁY CON
# ========================================================

BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$BASE_DIR" || exit 1

if [ "$EUID" -ne 0 ]; then
    echo "[*] Đang yêu cầu quyền quản trị để sửa file hosts..."
    exec sudo bash "$BASE_DIR/GoChan_MayCon.sh"
fi

PYTHON="$BASE_DIR/.venv/bin/python3"
if [ ! -x "$PYTHON" ]; then
    PYTHON=python3
fi
if ! command -v "$PYTHON" >/dev/null 2>&1; then
    echo "[LỖI] Không tìm thấy Python 3."
    exit 1
fi

echo "[*] Đang xóa các mục chặn của ứng dụng trong tệp hosts..."
if ! "$PYTHON" -c "from agent.blocker import unblock_all_websites; raise SystemExit(0 if unblock_all_websites() else 1)"; then
    echo "[LỖI] Chưa gỡ được các mục chặn của ứng dụng trong tệp hosts."
    exit 1
fi
if command -v resolvectl >/dev/null 2>&1; then
    resolvectl flush-caches 2>/dev/null || true
elif command -v systemd-resolve >/dev/null 2>&1; then
    systemd-resolve --flush-caches 2>/dev/null || true
fi
echo "[OK] Đã gỡ các mục chặn của ứng dụng trong tệp hosts."
