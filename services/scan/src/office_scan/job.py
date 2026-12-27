"""A scan takes longer than one turn on this computer: here is what is done and what is left."""

import contextlib
import ctypes
import json
import os
import sys
import threading
import time
from collections.abc import Callable, Iterator, Mapping, Sequence
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context, parent_process
from pathlib import Path
from typing import Any

import psutil

# What Windows can be asked for: to keep to it until told otherwise, and not to go to sleep.
_FROM_NOW_ON, _NO_SLEEP = 0x80000000, 0x00000001


class OutOfTime(Exception):
    """The turn is over. Nothing is lost: the next call goes on from here."""


@contextlib.contextmanager
def awake() -> Iterator[None]:
    """Windows does not send the computer to sleep, on its own, while this lasts.

    Half an hour without anyone touching it is enough for that, and a long video takes more.
    """
    if sys.platform != "win32":
        yield
        return
    ask = ctypes.windll.kernel32.SetThreadExecutionState
    ask(_FROM_NOW_ON | _NO_SLEEP)
    try:
        yield
    finally:
        ask(_FROM_NOW_ON)


def clock() -> float:
    """In seconds. It stops while the computer sleeps: on Windows, Python's own ones do not."""
    if sys.platform != "win32":
        return time.monotonic()
    ticks = ctypes.c_ulonglong()
    ctypes.windll.kernel32.QueryUnbiasedInterruptTime(ctypes.byref(ticks))
    return ticks.value / 1e7


def write_whole(path: Path, content: str | bytes) -> None:
    """The file is there entire or not at all: a scan can be cut at any moment and has to go on."""
    half = path.with_name(f"medias-{path.name}")
    half.write_bytes(content if isinstance(content, bytes) else content.encode("utf-8"))
    half.replace(path)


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
        self.started = clock()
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
        self.seconds = clock() - self.started
        self._stop.set()
        self._thread.join()


class Job:
    """The working folder of a scan, with a note of each finished stage."""

    def __init__(self, folder: Path, stages: Sequence[str], turn: float = 0) -> None:
        """`turn` is how many seconds it can work before giving way to others; 0 is no limit."""
        self.folder, self.names = folder, tuple(stages)
        self.deadline, self.busy = clock() + turn if turn else float("inf"), False
        self.note = folder / "estado.json"
        folder.mkdir(parents=True, exist_ok=True)
        saved = json.loads(self.note.read_text("utf-8")) if self.note.exists() else {}
        self.inputs: dict[str, Any] = saved.get("inputs", {})
        self.stages: dict[str, dict[str, Any]] = saved.get("stages", {})

    def _save(self) -> None:
        write_whole(self.note, json.dumps({"inputs": self.inputs, "stages": self.stages}, indent=2))

    def use(self, video: str, since: Mapping[str, str] | None = None, **inputs: Any) -> None:
        """What the scan starts from. A changed input repeats the stages from `since[input]` on.

        The ones that are not in `since` tell one video from another: each has its own folder.
        """
        inputs, since = {"video": video, **inputs}, since or {}
        for name, value in inputs.items():
            if self.inputs.get(name, value) == value:
                continue
            if name not in since:
                message = f"{self.folder} ya tiene el escaneo de otro vídeo. Usa otra carpeta"
                raise ValueError(message)
            self.forget(since[name])
        self.inputs = inputs
        self._save()

    def forget(self, first: str) -> None:
        for name in self.names[self.names.index(first) :]:
            self.stages.pop(name, None)
        self._save()

    def done(self, name: str) -> bool:
        return bool(self.stages.get(name, {}).get("done"))

    def breathe(self, whole: bool = False) -> None:
        """Called before each piece of work, once the ones before it are saved.

        `whole`: this one takes minutes and cannot be cut, so it gets a turn of its own.
        """
        if clock() > self.deadline or (whole and self.busy):
            raise OutOfTime
        self.busy = self.deadline < float("inf")

    def run(self, name: str, work: Callable[["Job"], None]) -> None:
        if self.done(name):
            return
        if clock() > self.deadline:
            raise OutOfTime
        finished = False
        with Watch() as watch:
            try:
                work(self)
                finished = True
            finally:
                before = self.stages.get(name, {"seconds": 0.0, "peakMb": 0})
                seconds = before["seconds"] + clock() - watch.started
                peak = max(before["peakMb"], round(watch.peak / 2**20))
                self.stages[name] = {
                    "seconds": round(seconds, 1),
                    "peakMb": peak,
                    "done": finished,
                }
                self._save()
