#!/usr/bin/env bash
# ========================================================
#       TRẠM PHỤ HUYNH
# ========================================================

set -u

BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$BASE_DIR" || exit 1

VENV_PYTHON="$BASE_DIR/.venv/bin/python3"
clear
echo "========================================================"
echo "      TRẠM PHỤ HUYNH"
echo "========================================================"
echo ""

if [ ! -x "$VENV_PYTHON" ]; then
    if ! command -v python3 >/dev/null 2>&1; then
        echo "[LỖI] Hãy cài Python 3.11 trở lên và mô-đun venv."
        exit 1
    fi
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
