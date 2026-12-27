"""A scan takes longer than one turn on this computer: here is what is done and what is left."""

import contextlib
import json
import os
import threading
import time
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context, parent_process
from pathlib import Path
from typing import Any

import psutil


class OutOfTime(Exception):
    """The turn is over. Nothing is lost: the next call goes on from here."""


def apart(work: Callable[..., Any], *arguments: Any) -> Any:
    """Runs a function in a process of its own, which gives back all its memory when it ends."""
    with ProcessPoolExecutor(1, get_context("spawn"), initializer=_leave_with_parent) as pool:
        return pool.submit(work, *arguments).result()


def _leave_with_parent() -> None:
    """If whoever started this is killed, nothing is left working on its own."""

    def wait() -> None:
        parent = parent_process()
        if parent:
            parent.join()
            os._exit(1)

    threading.Thread(target=wait, daemon=True).start()


class Watch:
    """Seconds, and the most memory held by the process and its children, while something runs."""

    def __enter__(self) -> "Watch":
        self._stop, self._process = threading.Event(), psutil.Process()
        self.peak = self._held()
        self._thread = threading.Thread(target=self._look, daemon=True)
        self._started = time.monotonic()
        self._thread.start()
        return self

    def _look(self) -> None:
        while True:
            self.peak = max(self.peak, self._held())
            if self._stop.wait(0.2):
                return

    def _held(self) -> int:
        total = self._process.memory_info().rss
        for child in self._process.children(recursive=True):
            with contextlib.suppress(psutil.Error):  # it may have just ended
                total += child.memory_info().rss
        return total

    def __exit__(self, *_: object) -> None:
        self.seconds = time.monotonic() - self._started
        self._stop.set()
        self._thread.join()


class Job:
    """The working folder of a scan, with a note of each finished stage."""

    def __init__(self, folder: Path, stages: Sequence[str], turn: float = 0) -> None:
        """`turn` is how many seconds it can work before giving way to others; 0 is no limit."""
        self.folder, self.names = folder, tuple(stages)
        self.deadline = time.monotonic() + turn if turn else float("inf")
        self.note = folder / "estado.json"
        folder.mkdir(parents=True, exist_ok=True)
        saved = json.loads(self.note.read_text("utf-8")) if self.note.exists() else {}
        self.inputs: dict[str, Any] = saved.get("inputs", {})
        self.stages: dict[str, dict[str, Any]] = saved.get("stages", {})

    def _save(self) -> None:
        text = json.dumps({"inputs": self.inputs, "stages": self.stages}, indent=2)
        half = self.note.with_suffix(".medias")
        half.write_text(text, "utf-8")
        half.replace(self.note)

    def use(self, video: str, since: Mapping[str, str] | None = None, **inputs: Any) -> None:
        """What the scan starts from. A changed input repeats the stages from `since[input]` on."""
        if self.inputs.get("video", video) != video:
            raise ValueError(f"{self.folder} ya tiene el escaneo de otro vídeo. Usa otra carpeta")
        for name, value in inputs.items():
            if name in self.inputs and self.inputs[name] != value and since and name in since:
                self.forget(since[name])
        self.inputs = {"video": video, **inputs}
        self._save()

    def forget(self, first: str) -> None:
        for name in self.names[self.names.index(first) :]:
            self.stages.pop(name, None)
        self._save()

    def done(self, name: str) -> bool:
        return bool(self.stages.get(name, {}).get("done"))

    def breathe(self) -> None:
        """Called between pieces of work that are already saved."""
        if time.monotonic() > self.deadline:
            raise OutOfTime

    def run(self, name: str, work: Callable[["Job"], None]) -> None:
        if self.done(name):
            return
        self.breathe()
        finished = False
        with Watch() as watch:
            try:
                work(self)
                finished = True
            finally:
                before = self.stages.get(name, {"seconds": 0.0, "peakMb": 0})
                seconds = before["seconds"] + time.monotonic() - watch._started
                peak = max(before["peakMb"], round(watch.peak / 2**20))
                self.stages[name] = {
                    "seconds": round(seconds, 1),
                    "peakMb": peak,
                    "done": finished,
                }
                self._save()
