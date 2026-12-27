"""A long scan is done in turns: what is finished is never done again."""

import ctypes
import sys
import time
from pathlib import Path

import pytest

from office_scan.job import Job, OutOfTime, Watch, apart, awake, clock, write_whole

STAGES = ("fotogramas", "camara", "planta")


def test_what_is_done_is_not_done_again(tmp_path: Path) -> None:
    done = []
    for _ in range(2):
        job = Job(tmp_path, STAGES)
        for name in STAGES:
            job.run(name, lambda job, name=name: done.append(name))
    assert done == list(STAGES)


def test_it_goes_on_where_it_was_cut(tmp_path: Path) -> None:
    def work(job: Job) -> None:
        for number in range(6):
            piece = job.folder / f"{number}.txt"
            if piece.exists():
                continue
            job.breathe()
            piece.write_text("hecho", "utf-8")
            job.deadline = 0.0  # out of time from here on

    for turn in range(1, 6):
        with pytest.raises(OutOfTime):
            Job(tmp_path, STAGES).run("camara", work)
        assert len(list(tmp_path.glob("*.txt"))) == turn
    job = Job(tmp_path, STAGES)
    assert not job.done("camara")
    job.run("camara", work)
    assert job.done("camara")


def test_what_cannot_be_cut_gets_a_turn_of_its_own(tmp_path: Path) -> None:
    def work(job: Job) -> None:
        if not (tmp_path / "antes.txt").exists():
            job.breathe()
            (tmp_path / "antes.txt").write_text("hecho", "utf-8")
        job.breathe(whole=True)

    with pytest.raises(OutOfTime):
        Job(tmp_path, STAGES, turn=600).run("camara", work)
    job = Job(tmp_path, STAGES, turn=600)
    job.run("camara", work)
    assert job.done("camara")


def test_without_turns_nothing_waits_for_the_next_one(tmp_path: Path) -> None:
    job = Job(tmp_path, STAGES)
    job.breathe()
    job.breathe(whole=True)


def test_time_and_memory_add_up_between_turns(tmp_path: Path) -> None:
    def stops(job: Job) -> None:
        raise OutOfTime

    with pytest.raises(OutOfTime):
        Job(tmp_path, STAGES).run("camara", stops)
    first = Job(tmp_path, STAGES).stages["camara"]
    Job(tmp_path, STAGES).run("camara", lambda job: None)
    second = Job(tmp_path, STAGES).stages["camara"]
    assert second["seconds"] >= first["seconds"]
    assert second["peakMb"] > 10


def test_the_clock_goes_at_the_usual_pace() -> None:
    before = clock()
    time.sleep(0.1)
    assert 0.05 < clock() - before < 5


@pytest.mark.skipif(sys.platform != "win32", reason="es a Windows a quien se le pide")
def test_the_computer_stays_awake_while_there_is_work_and_no_longer() -> None:
    def asked() -> int:
        """What this thread wanted from Windows until now. From here on, nothing."""
        return ctypes.windll.kernel32.SetThreadExecutionState(0x80000000) & 0xFFFFFFFF

    with awake():
        assert asked() == 0x80000001
    with pytest.raises(OutOfTime), awake():
        raise OutOfTime
    assert asked() == 0x80000000


def test_changing_the_measure_repeats_only_what_depends_on_it(tmp_path: Path) -> None:
    job = Job(tmp_path, STAGES)
    job.use(video="a.mp4", medida=0.9)
    for name in STAGES:
        job.run(name, lambda job: None)
    again = Job(tmp_path, STAGES)
    again.use(video="a.mp4", medida=0.8, since={"medida": "planta"})
    assert [again.done(name) for name in STAGES] == [True, True, False]


def test_a_folder_belongs_to_one_video(tmp_path: Path) -> None:
    Job(tmp_path, STAGES).use(video="a.mp4")
    with pytest.raises(ValueError, match="otro vídeo"):
        Job(tmp_path, STAGES).use(video="b.mp4")


def test_the_same_name_with_another_recording_is_another_video(tmp_path: Path) -> None:
    """Otherwise, whoever records again would get the plan of the old video."""
    Job(tmp_path, STAGES).use(video="a.mp4", size=1000)
    with pytest.raises(ValueError, match="otro vídeo"):
        Job(tmp_path, STAGES).use(video="a.mp4", size=1200)


def test_a_file_is_never_left_half_written(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """The next turn takes what it finds as good."""
    note, frame = tmp_path / "nota.json", tmp_path / "1.jpg"
    write_whole(note, "la de antes")
    monkeypatch.setattr(Path, "write_bytes", cut_in_half)
    for place, content in ((note, "la de ahora"), (frame, b"una imagen")):
        with pytest.raises(KeyboardInterrupt):
            write_whole(place, content)
    assert note.read_text("utf-8") == "la de antes"
    assert not frame.exists()


def cut_in_half(path: Path, content: bytes) -> None:
    with path.open("wb") as file:
        file.write(content[: len(content) // 2])
    raise KeyboardInterrupt


def hold(megabytes: int) -> int:
    kept = bytearray(megabytes * 2**20)
    time.sleep(0.5)
    return len(kept)


def test_the_memory_of_the_process_apart_counts_too(tmp_path: Path) -> None:
    before = Watch()
    with before:
        pass
    job = Job(tmp_path, STAGES)
    job.run("camara", lambda job: apart(hold, 120))
    assert job.stages["camara"]["peakMb"] > before.peak / 2**20 + 100


def test_what_goes_wrong_apart_is_told_here() -> None:
    with pytest.raises(ZeroDivisionError):
        apart(divmod, 1, 0)
