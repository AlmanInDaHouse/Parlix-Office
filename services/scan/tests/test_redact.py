"""Nothing private reaches the disk. With invented images and detectors, no models."""

import json
from dataclasses import astuple
from pathlib import Path

import cv2
import numpy as np
import pytest

from office_scan.redact import Redacted, Region, carried, cover, redact, save, save_mask

STRIPES = (np.indices((400, 600)).sum(axis=0) // 4 % 2 * 255).astype(np.uint8)
PICTURE = np.repeat(STRIPES[..., None], 3, axis=2)


def finds(*regions: Region):
    return lambda _: list(regions)


def contrast(image: np.ndarray, region: Region) -> float:
    (left, top), _, (right, bottom), _ = np.array(region.corners, int)
    return float(image[top:bottom, left:right].astype(float).std())


def test_what_is_found_cannot_be_read_and_the_rest_is_untouched() -> None:
    region = Region.box("paper", 200, 100, 320, 260)
    result = cover(PICTURE, [region])
    assert contrast(PICTURE, region) > 100
    assert contrast(result, region) < 12
    result[80:280, 180:340] = PICTURE[80:280, 180:340]
    assert np.array_equal(result, PICTURE)


def test_the_original_is_not_changed_behind_the_scenes() -> None:
    before = PICTURE.copy()
    cover(PICTURE, [Region.box("face", 10, 10, 90, 90)])
    assert np.array_equal(PICTURE, before)


def test_a_region_half_out_of_the_picture_is_covered_too() -> None:
    result = cover(PICTURE, [Region.box("screen", -50, 350, 60, 450)])
    assert contrast(result, Region.box("screen", 0, 350, 60, 400)) < 12


def test_only_what_went_through_redaction_can_be_saved(tmp_path: Path) -> None:
    with pytest.raises(TypeError, match="difuminar"):
        save(PICTURE, tmp_path / "0001.jpg")  # type: ignore[arg-type]
    with pytest.raises(TypeError, match="redact"):
        Redacted(PICTURE, ())
    assert list(tmp_path.iterdir()) == []


def test_a_frame_that_is_cut_while_it_is_saved_does_not_count_as_saved(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def cut(path: Path, content: bytes) -> None:
        path.open("wb").write(content[:100])
        raise KeyboardInterrupt

    monkeypatch.setattr(Path, "write_bytes", cut)
    with pytest.raises(KeyboardInterrupt):
        save(redact(PICTURE, ()), tmp_path / "0001.jpg")
    with pytest.raises(KeyboardInterrupt):
        save_mask([], (600, 400), tmp_path / "0001.jpg.png")
    assert not (tmp_path / "0001.jpg").exists() and not (tmp_path / "0001.jpg.png").exists()


def test_the_working_folder_only_has_covered_frames(tmp_path: Path) -> None:
    face, paper = Region.box("face", 40, 40, 120, 140), Region.box("paper", 300, 200, 420, 340)
    for number in range(3):
        result = redact(PICTURE, [finds(face), finds(paper)])
        save(result, tmp_path / f"{number:04}.jpg")
    written = [path for path in tmp_path.rglob("*") if path.is_file()]
    assert len(written) == 3
    for path in written:
        image = cv2.imread(str(path))
        assert contrast(image, face) < 12
        assert contrast(image, paper) < 12


def test_what_a_neighbour_saw_is_covered_where_it_is_now() -> None:
    moved = np.array([[1, 0, 200], [0, 1, 50]], float)
    [now] = carried([Region.box("paper", 40, 40, 100, 120)], moved)
    left, top, right, bottom = now.limits(600, 400)
    assert 220 < left < 240 and 70 < top < 90
    assert 300 < right < 320 and 170 < bottom < 190
    picture = redact(PICTURE, [finds()], also=[now])
    assert contrast(picture.pixels, Region.box("paper", 240, 90, 300, 170)) < 12


def test_a_slanted_line_covers_the_line_and_not_the_square_around_it() -> None:
    """The edge of a door taken for a letter used to cover half of the frame."""
    line = Region("paper", ((100, 50), (400, 350), (386, 364), (86, 64)))
    result = cover(PICTURE, [line])
    changed = np.any(result != PICTURE, axis=2)
    assert changed[200, 243]
    assert changed.mean() < 0.05


def test_a_region_grows_the_same_on_every_side_whatever_its_shape() -> None:
    result = cover(PICTURE, [Region("face", ((200, 100), (300, 200), (200, 300)), margin=10)])
    changed = np.any(result != PICTURE, axis=2)
    _, cols = np.nonzero(changed)
    assert abs(cols.min() - 190) <= 1 and abs(cols.max() - 310) <= 5
    assert not changed[120:140, 260:300].any()  # outside of the slanted side
    assert changed[200, 304]


def test_a_shape_with_a_hollow_does_not_cover_the_hollow() -> None:
    frame = ((100, 100), (300, 100), (300, 120), (120, 120), (120, 300), (100, 300))
    changed = np.any(cover(PICTURE, [Region("paper", frame, margin=5)]) != PICTURE, axis=2)
    assert changed[110, 200] and changed[200, 110]
    assert not changed[200:300, 200:300].any()


def test_what_a_detector_finds_can_be_written_down_whatever_its_numbers_are() -> None:
    """The networks give numbers of numpy, and the list of regions is kept as JSON."""
    sides = np.array([10, 20, 30, 40], np.float32)
    found = Region.box("face", *sides, margin=6 + 0.3 * sides[0])
    assert json.loads(json.dumps(astuple(found)))[2] == pytest.approx(9)


def test_nobody_else_writes_pictures() -> None:
    """A new `imwrite` somewhere else could leave a frame of the video as it was."""
    source = Path(__file__).parents[1] / "src" / "office_scan"
    allowed = {"redact.py": 2, "drawing.py": 1}
    for path in source.rglob("*.py"):
        text = path.read_text("utf-8")
        uses = sum(text.count(f"{name}(") for name in ("imwrite", "imencode", "tofile"))
        assert uses <= allowed.get(path.name, 0), path
