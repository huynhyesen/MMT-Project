import os
from pathlib import Path
from tempfile import TemporaryDirectory

import pytest


_test_data = TemporaryDirectory(prefix="parental-control-tests-")
os.environ["DB_PATH"] = str(Path(_test_data.name) / "app.db")


@pytest.fixture
def parent_credentials(monkeypatch):
    password = "test-console-password"
    monkeypatch.setenv("PARENT_PASSWORD", password)
    return "parent", password
