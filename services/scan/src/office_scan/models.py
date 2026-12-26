"""The only door to a model. What is not pinned in models.lock.json, or is vetoed, does not load."""

import hashlib
import json
import re
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any

SERVICE_DIR = Path(__file__).resolve().parents[2]
LOCK_FILE = SERVICE_DIR / "models.lock.json"
MODELS_DIR = SERVICE_DIR / ".models"

COMMERCIAL_LICENSES = frozenset({"apache-2.0", "mit", "bsd-2-clause", "bsd-3-clause"})

# Written here and not in the lock: adding a line to a JSON file must not be enough to use them.
VETOED = tuple(
    (re.compile(pattern, re.IGNORECASE), reason)
    for pattern, reason in (
        (r"spatiallm", "no admite uso comercial"),
        (r"^facebook/map-anything(?!-apache)", "es CC BY-NC; el que vale es map-anything-apache"),
        # The card of DA3-LARGE-1.1 says Apache, but the authors' own table says CC BY-NC.
        (r"/da3(nested)?-(large|giant)", "es CC BY-NC según la tabla de sus autores"),
        (r"ultralytics/|yolov\d|yolo(1\d|2\d)", "es AGPL o GPL"),
        (r"gaussian-splatting", "el código de Inria no admite uso comercial"),
        (r"dfine.*obj(365|2coco)", "sus autores no lo dan por comercial: usa Objects365"),
    )
)


class ModelNotAllowed(Exception):
    """The message is shown to a person, hence in Spanish."""


@dataclass(frozen=True)
class LockedFile:
    path: str
    bytes: int
    sha256: str


@dataclass(frozen=True)
class LockedModel:
    id: str
    revision: str
    license: str
    files: tuple[LockedFile, ...]

    @property
    def folder(self) -> Path:
        return MODELS_DIR / self.id.replace("/", "--") / self.revision

    def as_contract(self) -> dict[str, str]:
        """How scan-result/1 names a model that took part."""
        return {"id": self.id, "revision": self.revision, "license": self.license}


def lock_entries() -> list[dict[str, Any]]:
    return json.loads(LOCK_FILE.read_text("utf-8"))["models"]


def locked(model_id: str) -> LockedModel:
    """The pinned model, or ModelNotAllowed with the reason."""
    for pattern, reason in VETOED:
        if pattern.search(model_id):
            raise ModelNotAllowed(f"«{model_id}» está vetado: {reason}")
    entry = next((entry for entry in lock_entries() if entry["id"] == model_id), None)
    if entry is None:
        raise ModelNotAllowed(f"«{model_id}» no está en {LOCK_FILE.name}: nadie leyó su licencia")
    if entry["license"] not in COMMERCIAL_LICENSES:
        raise ModelNotAllowed(
            f"«{model_id}» tiene licencia {entry['license']}, que no es comercial"
        )
    files = tuple(LockedFile(**file) for file in entry["files"])
    return LockedModel(entry["id"], entry["revision"], entry["license"], files)


def sha256_of(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def model_file(model_id: str, name: str) -> Path:
    """Path of a downloaded file, checked against the lock every time it is loaded."""
    model = locked(model_id)
    file = next((file for file in model.files if file.path == name), None)
    if file is None:
        raise ModelNotAllowed(f"«{name}» de «{model_id}» no está en {LOCK_FILE.name}")
    path = model.folder / name
    if not path.exists():
        raise FileNotFoundError(f"Falta {path}. Descárgalo con «uv run office-scan modelos»")
    if sha256_of(path) != file.sha256:
        raise ModelNotAllowed(f"La huella de {path} no es la que se fijó en {LOCK_FILE.name}")
    return path


def fetch(model_id: str) -> LockedModel:
    """Downloads whatever is missing, from the exact revision whose licence was read."""
    model = locked(model_id)
    for file in model.files:
        target = model.folder / file.path
        if target.exists():
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        partial = target.with_name(target.name + ".part")
        url = f"https://huggingface.co/{model.id}/resolve/{model.revision}/{file.path}"
        with urllib.request.urlopen(url) as response, partial.open("wb") as output:
            while chunk := response.read(1 << 20):
                output.write(chunk)
        if sha256_of(partial) != file.sha256:
            partial.unlink()
            raise ModelNotAllowed(f"Lo descargado de {url} no tiene la huella que se fijó")
        partial.rename(target)
    return model
