"""The orders that a person types, without doing the heavy part."""

from pathlib import Path

import pytest

from office_scan import cli, models, pipeline
from office_scan.frames import probe
from office_scan.job import Job, OutOfTime


def test_the_order_that_downloads_the_models_names_them_all(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    asked: list[str] = []
    monkeypatch.setattr(models, "fetch", asked.append)
    assert cli.main(["modelos"]) == 0
    ids = [entry["id"] for entry in models.lock_entries()]
    assert asked == ids
    shown = capsys.readouterr().out
    assert all(name in shown for name in ids)


def test_a_video_is_enough_to_start_and_the_measures_are_read_with_dot_or_comma(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    asked = {}

    def scan(video: Path, out: Path, measures: dict[str, float], turn: float) -> Job:
        asked.update(video=video, out=out, measures=measures, turn=turn)
        return Job(tmp_path, ())

    monkeypatch.setattr(pipeline, "scan", scan)
    order = ["oficina.mp4", "--medida", "puerta=0,90", "--medida", "pared=8.2"]
    assert cli.main([*order, "--salida", str(tmp_path), "--turno", "4"]) == 0
    assert asked["measures"] == {"puerta": 0.9, "pared": 8.2}
    assert (asked["video"], asked["out"], asked["turn"]) == (Path("oficina.mp4"), tmp_path, 240)


@pytest.mark.parametrize("wrong", ["puerta", "puerta=ancha", "mesa=1.60", "puerta=90"])
def test_a_measure_that_makes_no_sense_is_refused(
    wrong: str, capsys: pytest.CaptureFixture[str]
) -> None:
    with pytest.raises(SystemExit):
        cli.main(["oficina.mp4", "--medida", wrong])
    assert "puerta=0.90" in capsys.readouterr().err


def test_a_video_that_is_not_there_is_said_in_plain_words(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert cli.main([str(tmp_path / "nada.mp4"), "--salida", str(tmp_path)]) == 1
    assert "No encuentro el vídeo" in capsys.readouterr().err


def test_the_redaction_is_only_measured_where_the_answer_is_known(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    Job(tmp_path, ()).use(video=str(tmp_path / "de-verdad.mp4"))
    assert cli.main(["difuminado", str(tmp_path)]) == 1
    assert "respuesta exacta" in capsys.readouterr().err


def test_without_the_models_it_says_how_to_get_them(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    def scan(*_: object) -> None:
        models.model_file("depth-anything/DA3-SMALL", "model.safetensors")

    monkeypatch.setattr(models, "MODELS_DIR", tmp_path)
    monkeypatch.setattr(pipeline, "scan", scan)
    assert cli.main(["oficina.mp4"]) == 1
    assert "uv run office-scan modelos" in capsys.readouterr().err


def test_without_ffmpeg_it_says_so(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("PATH", str(tmp_path))
    monkeypatch.setattr(pipeline, "scan", lambda video, *_: probe(video))
    assert cli.main(["oficina.mp4"]) == 1
    assert "Falta ffmpeg" in capsys.readouterr().err


def test_out_of_time_it_asks_to_be_repeated(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def scan(*_: object) -> None:
        raise OutOfTime

    monkeypatch.setattr(pipeline, "scan", scan)
    assert cli.main(["oficina.mp4"]) == cli.UNFINISHED
    assert "Repite la misma orden" in capsys.readouterr().out
