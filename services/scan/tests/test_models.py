"""Only pinned models with a commercial licence can be loaded."""

import hashlib
import json
import re
from pathlib import Path
from typing import Any

import pytest

from office_scan import models
from office_scan.models import LOCK_FILE, ModelNotAllowed, fetch, locked, model_file

VETOED = [
    "manycore-research/SpatialLM-Llama-1B",
    "manycore-research/SpatialLM1.1-Qwen-0.5B",
    "facebook/map-anything",
    "facebook/map-anything-v1",
    "depth-anything/DA3-LARGE",
    "depth-anything/DA3-LARGE-1.1",
    "depth-anything/DA3-GIANT",
    "depth-anything/DA3NESTED-GIANT-LARGE",
    "Ultralytics/YOLO11",
    "ultralytics/yolov8n",
    "graphdeco-inria/gaussian-splatting",
    "ustc-community/dfine-small-obj365",
]


def write_lock(folder: Path, **changes: Any) -> Path:
    """A lock with one small made-up model, already downloaded next to it."""
    content = b"weights"
    entry = {
        "id": "acme/tiny",
        "revision": "a" * 40,
        "license": "apache-2.0",
        "files": [
            {
                "path": "tiny.onnx",
                "bytes": len(content),
                "sha256": hashlib.sha256(content).hexdigest(),
            }
        ],
    } | changes
    lock = folder / "models.lock.json"
    lock.write_text(json.dumps({"models": [entry]}), "utf-8")
    downloaded = folder / ".models" / entry["id"].replace("/", "--") / entry["revision"]
    downloaded.mkdir(parents=True)
    (downloaded / "tiny.onnx").write_bytes(content)
    return lock


@pytest.fixture
def use_lock(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    def use(**changes: Any) -> None:
        monkeypatch.setattr(models, "LOCK_FILE", write_lock(tmp_path, **changes))
        monkeypatch.setattr(models, "MODELS_DIR", tmp_path / ".models")

    return use


@pytest.mark.parametrize("model_id", VETOED)
def test_refuses_a_vetoed_model(model_id: str) -> None:
    with pytest.raises(ModelNotAllowed, match="vetado"):
        locked(model_id)


@pytest.mark.parametrize("model_id", VETOED)
def test_a_vetoed_model_stays_out_even_if_someone_adds_it_to_the_lock(
    model_id: str, use_lock
) -> None:
    use_lock(id=model_id)
    for load in (locked, fetch, lambda name: model_file(name, "tiny.onnx")):
        with pytest.raises(ModelNotAllowed, match="vetado"):
            load(model_id)


def test_refuses_a_model_that_is_not_in_the_lock() -> None:
    with pytest.raises(ModelNotAllowed, match=re.escape("models.lock.json")):
        locked("someone/unknown-model")


def test_refuses_a_licence_that_does_not_allow_commercial_use(use_lock) -> None:
    use_lock(license="cc-by-nc-4.0")
    with pytest.raises(ModelNotAllowed, match="licencia cc-by-nc"):
        locked("acme/tiny")


def test_loads_a_pinned_model(use_lock) -> None:
    use_lock()
    assert model_file("acme/tiny", "tiny.onnx").read_bytes() == b"weights"


def test_refuses_a_file_that_changed_after_the_licence_was_read(use_lock, tmp_path: Path) -> None:
    use_lock()
    next((tmp_path / ".models").rglob("tiny.onnx")).write_bytes(b"WEIGHTS")
    with pytest.raises(ModelNotAllowed, match="huella"):
        model_file("acme/tiny", "tiny.onnx")


def test_refuses_a_file_the_lock_does_not_name(use_lock) -> None:
    use_lock()
    with pytest.raises(ModelNotAllowed, match=re.escape("other.onnx")):
        model_file("acme/tiny", "other.onnx")


def test_says_how_to_download_what_is_missing(use_lock, tmp_path: Path) -> None:
    use_lock()
    next((tmp_path / ".models").rglob("tiny.onnx")).unlink()
    with pytest.raises(FileNotFoundError, match="office-scan modelos"):
        model_file("acme/tiny", "tiny.onnx")


def test_every_model_in_the_lock_can_be_audited() -> None:
    entries = json.loads(LOCK_FILE.read_text("utf-8"))["models"]
    assert entries
    for entry in entries:
        locked(entry["id"])
        assert re.fullmatch(r"[0-9a-f]{40}", entry["revision"])
        assert entry["revision"] in entry["licenseUrl"], "la licencia se lee en esa revisión"
        assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", entry["licenseReadOn"])
        assert all(re.fullmatch(r"[0-9a-f]{64}", file["sha256"]) for file in entry["files"])
