#!/usr/bin/env bash
# ========================================================
#       MMT PARENTAL CONTROL - TRẠM ĐIỀU KHIỂN CHA MẸ
# ========================================================

set -u

BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$BASE_DIR" || exit 1

VENV_PYTHON="$BASE_DIR/.venv/bin/python3"
clear
echo "========================================================"
echo "      MMT PARENTAL CONTROL - TRẠM ĐIỀU KHIỂN CHA MẸ"
echo "========================================================"
echo ""

# 1. Kiểm tra Python 3
if ! command -v python3 >/dev/null 2>&1; then
    echo "[LỖI] Không tìm thấy Python 3 trên hệ thống!"
    echo "Hãy cài đặt bằng lệnh: sudo apt update && sudo apt install -y python3 python3-venv python3-pip"
    exit 1
fi

# Tạo môi trường ảo nếu chưa có.
if [ ! -x "$VENV_PYTHON" ]; then
    echo "[*] Đang tạo môi trường ảo Python (.venv)..."
    if ! python3 -m venv "$BASE_DIR/.venv" || [ ! -x "$VENV_PYTHON" ]; then
        echo "[LỖI] Không thể tạo venv. Hãy cài python3-venv rồi thử lại."
        exit 1
    fi
fi

if ! "$VENV_PYTHON" -c "import fastapi, uvicorn, sqlalchemy, pydantic, websockets, psutil, tzdata" >/dev/null 2>&1; then
    echo "[*] Đang cài đặt thư viện cho Server..."
    if ! "$VENV_PYTHON" -m pip install -r requirements.txt; then
        echo "[LỖI] Cài đặt thư viện thất bại."
        exit 1
    fi
fi

exec "$VENV_PYTHON" -m backend.serve --open-browser
