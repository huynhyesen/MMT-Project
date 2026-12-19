"""Validate the files used by the Linux Agent before running it as root."""

import os
from pathlib import Path
import sys


def require_admin_owned(path):
    for entry in (path, *path.parents):
        info = entry.stat()
        if info.st_uid != 0 or info.st_mode & 0o022:
            raise PermissionError(f"{entry} phải thuộc root và chỉ root được ghi.")


def reject_misowned(entry):
    info = entry.lstat()
    if info.st_uid != 0 or (not entry.is_symlink() and info.st_mode & 0o022):
        raise PermissionError(f"{entry} phải thuộc root và chỉ root được ghi.")


def raise_walk_error(error):
    raise error


def validate_tree(root):
    if root.is_symlink():
        raise PermissionError(f"{root} phải là thư mục thật.")
    require_admin_owned(root)
    for directory, subdirectories, filenames in os.walk(root, onerror=raise_walk_error):
        for name in (*subdirectories, *filenames):
            entry = Path(directory, name)
            reject_misowned(entry)
            if entry.is_symlink():
                target = entry.resolve(strict=True)
                require_admin_owned(target)
                if target.is_dir() and not target.is_relative_to(root):
                    raise PermissionError(f"{entry} không được trỏ tới thư mục ngoài {root}.")


def validate_runtime(directory, python_path=None):
    root = Path(directory).absolute()
    require_admin_owned(root)
    require_admin_owned(root.resolve(strict=True))
    validate_tree(root / "agent")
    domains = root / "browser-extension" / "adult-rules.json"
    require_admin_owned(domains)
    require_admin_owned(domains.resolve(strict=True))
    if python_path is not None:
        interpreter = Path(python_path).absolute()
        reject_misowned(interpreter)
        require_admin_owned(interpreter.parent)
        require_admin_owned(interpreter.parent.resolve(strict=True))
        require_admin_owned(interpreter.resolve(strict=True))
        venv = interpreter.parent.parent
        if (venv / "pyvenv.cfg").exists():
            validate_tree(venv)


if __name__ == "__main__":
    try:
        hosts_path = Path(os.getenv("HOSTS_PATH") or "/etc/hosts").absolute()
        require_admin_owned(hosts_path)
        require_admin_owned(hosts_path.resolve(strict=True))
        validate_runtime(sys.argv[1], sys.argv[2] if len(sys.argv) == 3 else None)
    except (OSError, RuntimeError) as error:
        sys.exit(f"[LỖI] {error} Hãy chạy Agent từ bản cài do quản trị viên quản lý, ví dụ trong /opt.")
