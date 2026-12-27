"""The last step from end to end, with what the ones before would leave. No video and no models."""

import json
import shutil
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import pytest
from invented import DOORWAY, LEFT, PLAN, RIGHT, walk
from test_survey import SIZE, folder  # noqa: F401

from office_scan import gather, pipeline, redact, result, views
from office_scan.accuracy import true_lines
from office_scan.contracts import problems
from office_scan.grade import BARE, DETAILED, kinds, visited
from office_scan.job import Job
from office_scan.survey import Reference, Scale, look, stand

PACE = 5  # frames of the video for each one that is kept


def finish(place: Path, video: Path, measures: dict[str, float]) -> dict[str, Any]:
    job = Job(place, pipeline.STAGES)
    job.use(str(video), {"measures": "planta"}, measures=measures)
    result.write(job)
    return json.loads((place / pipeline.RESULT).read_text("utf-8"))


@pytest.fixture(scope="module")
def scanned(folder: Path, tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, dict[str, Any]]:  # noqa: F811
    """The scan of the invented office, with its exact answer next to the video."""
    place = tmp_path_factory.mktemp("resultado")
    shutil.copytree(folder, place, dirs_exist_ok=True)
    eyes = [eye for eye, _, _ in [*walk([LEFT]), *DOORWAY, *walk([RIGHT])]]
    _, seen = views.load(place)
    times = np.arange(len(eyes) * PACE) / 30
    kept = times[::PACE].tolist()
    note = {"names": [view.name for view in seen], "times": kept, "seconds": 16.0}
    note |= {"blurry": 7, "repeated": 20}
    (place / "fotogramas.json").write_text(json.dumps(note), "utf-8")
    answer = place / "video" / "verdad"
    answer.mkdir(parents=True)
    (answer / "planta.json").write_text(json.dumps(PLAN), "utf-8")
    faces = [
        {"wall": wall["id"], "side": side, "surface": "plain", "sheets": 0}
        for wall in PLAN["floors"][0]["walls"]
        for side in ("right", "left")
    ]
    (answer / "paredes.json").write_text(json.dumps(faces), "utf-8")
    poses = np.zeros((len(times), 3, 4))
    poses[:, :, 3] = np.repeat(eyes, PACE, axis=0)
    np.savez(answer / "recorrido.npz", times=times, camera_to_world=poses)
    return place, finish(place, place / "video" / "oficina.mp4", {"altura": 2.7, "puerta": 5})


def test_the_result_keeps_the_contract(scanned: tuple[Path, dict[str, Any]]) -> None:
    place, document = scanned
    assert problems("scan-result", document) == []
    plan = json.loads((place / pipeline.PLAN).read_text("utf-8"))
    assert plan == document["plan"]
    assert document["metrics"]["framesDiscarded"] == 27
    assert {model["license"] for model in document["models"]} <= {"apache-2.0", "mit"}


def test_it_is_measured_against_the_exact_answer(scanned: tuple[Path, dict[str, Any]]) -> None:
    accuracy = scanned[1]["metrics"]["accuracy"]
    assert accuracy["wallsWithin25cm"] > 0.98
    assert accuracy["medianWallErrorMeters"] < 0.05
    assert accuracy["doorsFound"] == 1


def test_what_is_not_looked_for_yet_is_said(scanned: tuple[Path, dict[str, Any]]) -> None:
    codes = {note["code"] for note in scanned[1]["warnings"]}
    assert "furniture-not-searched" in codes
    assert "scale-not-corrected" not in codes


def test_a_measure_that_does_not_fit_is_said(scanned: tuple[Path, dict[str, Any]]) -> None:
    """There is no door of five metres."""
    assert scanned[1]["metrics"]["scaleReference"]["realMeters"] == 2.7
    notes = [note for note in scanned[1]["warnings"] if note["code"] == "measures-disagree"]
    assert len(notes) == 1 and "puerta" in notes[0]["message"]


def test_the_drawing_shows_the_plan_on_top_of_the_real_one(
    scanned: tuple[Path, dict[str, Any]],
) -> None:
    picture = redact.load(scanned[0] / pipeline.DRAWING)
    assert picture.shape[1] > 8 * 40
    found = np.all(np.abs(picture.astype(int) - (140, 70, 20)) < 12, axis=2)
    assert found.sum() > 1000
    middle = cv2.boundingRect(found.astype(np.uint8))
    assert middle[2] / middle[3] == pytest.approx(8.2 / 5.6, rel=0.25)


@pytest.mark.parametrize("scale", [Scale(1, [], [Reference("puerta", 5, 0.9)], ["pared"]), None])
def test_without_an_answer_there_is_no_mark_and_without_a_good_measure_it_warns(
    scanned: tuple[Path, dict[str, Any]],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    scale: Scale | None,
) -> None:
    done = look(scanned[0], *stand(scanned[0]))
    monkeypatch.setattr(result, "survey", lambda *_: (done, scale or Scale(1, [], [], [])))
    place = tmp_path / "otro"
    shutil.copytree(scanned[0], place, ignore=shutil.ignore_patterns("video", "estado.json"))
    (place / pipeline.GRADE).unlink()
    document = finish(place, tmp_path / "oficina.mp4", {"puerta": 5, "pared": 4.9} if scale else {})
    assert problems("scan-result", document) == []
    assert document["metrics"]["accuracy"] is None
    assert document["metrics"]["scaleReference"] is None
    [note] = [one for one in document["warnings"] if one["code"] == "scale-not-corrected"]
    assert note["severity"] == "error"
    codes = {one["code"] for one in document["warnings"]}
    assert ({"measures-disagree", "measure-unclear"} <= codes) == bool(scale)
    assert not (place / pipeline.GRADE).exists()


def test_whoever_waits_is_told_which_step_it_is_on(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """A long video takes an hour. What was done in another turn is not told again."""
    video, out = tmp_path / "oficina.mp4", tmp_path / "escaneo"
    video.write_bytes(b"un video")
    monkeypatch.setattr(pipeline, "apart", lambda *_: None)
    Job(out, pipeline.STAGES).run("fotogramas", lambda _: None)
    pipeline.scan(video, out, {})
    lines = capsys.readouterr().out.splitlines()
    assert len(lines) == 4
    assert lines[0].startswith("2 de 5 · ") and lines[-1].startswith("5 de 5 · ")


@pytest.mark.parametrize("noise", [0, 60])
def test_a_video_that_cannot_be_followed_is_said(tmp_path: Path, noise: int) -> None:
    """With the real processes: if COLMAP shared its own with OpenVINO, it would just close."""
    video, out = tmp_path / "oficina.mp4", tmp_path / "escaneo"
    video.write_bytes(b"un video")
    note = {"names": [f"{number:06}.jpg" for number in range(3)], "times": [0, 1, 2]}
    rng = np.random.default_rng(1)
    for name in note["names"]:
        picture = redact.redact(
            rng.normal(128, noise, (180, 320, 3)).clip(0, 255).astype(np.uint8), ()
        )
        for kind in (gather.FRAMES, gather.MASKS):
            (out / kind).mkdir(parents=True, exist_ok=True)
        redact.save(picture, out / gather.FRAMES / name)
        redact.save_mask([], (320, 180), out / gather.MASKS / f"{name}.png")
    (out / f"{gather.FRAMES}.json").write_text(json.dumps(note), "utf-8")
    Job(out, pipeline.STAGES).run("fotogramas", lambda _: None)
    with pytest.raises(ValueError, match="faltan detalles"):
        pipeline.scan(video, out, {})


def test_a_room_counts_only_if_the_camera_went_in() -> None:
    inside = np.tile([2.0, 2.0], (200, 1))
    peek = np.tile([4.7, 2.0], (20, 1))
    assert visited(PLAN, np.concatenate([inside, peek])) == {"left"}


def test_a_wall_is_bare_by_the_sides_that_are_indoors() -> None:
    """Walking from a to b, the right side of the north wall is the one indoors."""
    faces = [
        {"wall": "north", "side": "right", "surface": "plain", "sheets": 0},
        {"wall": "north", "side": "left", "surface": "feature", "sheets": 0},
        {"wall": "middle", "side": "right", "surface": "plain", "sheets": 0},
        {"wall": "middle", "side": "left", "surface": "spatter", "sheets": 0},
    ]
    found = kinds(PLAN, faces)
    assert found["north"] == BARE and found["middle"] == DETAILED
    assert len(true_lines(PLAN)) == 6 and SIZE < 1
