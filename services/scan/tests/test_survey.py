"""From depth maps in any position and size to a plan in metres. The office is an invented one."""

from pathlib import Path

import numpy as np
import pytest
from invented import (
    DOORWAY,
    FOCAL,
    FURNITURE,
    HEIGHT_PX,
    LEFT,
    PLAN,
    RIGHT,
    WIDTH_PX,
    boxes,
    lines,
    look,
    walk,
)

from office_scan import depth, views
from office_scan.accuracy import compare
from office_scan.geometry import turn_about_up
from office_scan.survey import Found, Reference, Scale, settle, stand, survey
from office_scan.views import Lens, View

SIZE = 0.37  # what a metre measures in this reconstruction: it can be anything


@pytest.fixture(scope="module")
def folder(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """What the first three steps would leave, tilted, turned and with the wrong size."""
    place = tmp_path_factory.mktemp("escaneo")
    tilt = np.array([[1, 0, 0], [0, np.cos(0.1), -np.sin(0.1)], [0, np.sin(0.1), np.cos(0.1)]])
    world = tilt @ turn_about_up(0.6)
    seen, maps = [], []
    for eye, yaw, pitch in [*walk([LEFT]), *DOORWAY, *walk([RIGHT])]:
        distance, points = look(boxes(PLAN) + FURNITURE, eye, yaw, pitch)
        rays = (points - eye) / distance[..., None]
        middle = HEIGHT_PX // 2, WIDTH_PX // 2
        right = (rays[middle[0], middle[1] + 1] - rays[middle]) * FOCAL
        down = (rays[middle[0] + 1, middle[1]] - rays[middle]) * FOCAL
        turn = np.stack([right, down, np.cross(right, down)]) @ world.T
        matrix = np.eye(4)
        matrix[:3, :3], matrix[:3, 3] = turn, -turn @ (world @ eye * SIZE)
        seen.append(View(f"{len(seen):03}.jpg", matrix, np.zeros((0, 3))))
        maps.append(distance * SIZE)
    focal = FOCAL * depth.WIDTH / WIDTH_PX
    views.save(place, Lens(depth.WIDTH, depth.HEIGHT, focal, 252, 140, 0), seen)
    (place / depth.FOLDER).mkdir()
    index = np.arange(len(maps))
    np.savez(place / depth.FOLDER / "0000.npz", index=index, depth=np.array(maps))
    small = np.ones((len(maps), -(-HEIGHT_PX // depth.COARSE), -(-WIDTH_PX // depth.COARSE)), bool)
    np.savez(place / depth.FOLDER / depth.TRUST, index=index, sure=small)
    return place


def test_with_the_width_of_a_door_it_comes_out_in_metres(folder: Path) -> None:
    result, scale = survey(folder, {"puerta": 0.9})
    assert scale.used[0].estimated == pytest.approx(0.9, rel=0.15)
    assert result.frame.scale * SIZE == pytest.approx(1, abs=0.03)
    found = compare(lines(result.walls), PLAN)
    assert found.recall > 0.95 and found.precision > 0.95


def test_a_long_wall_gives_a_much_better_scale_than_a_door(folder: Path) -> None:
    result, scale = survey(folder, {"altura": 2.7, "puerta": 0.9, "pared": 4.88})
    assert result.frame.scale * SIZE == pytest.approx(1, abs=0.015)
    assert [one.what for one in scale.used] == ["pared", "altura", "puerta"]
    ratios = [one.real / one.estimated for one in scale.used]
    assert ratios[1] == pytest.approx(ratios[0], rel=0.02)


# What the scan of an office a tenth too small gives, before knowing any measure, and how far from
# the truth each thing may be.
FOUND = {
    "puerta": Found([0.8], 0.06),
    "altura": Found([2.44], 0.015),
    "pared": Found([3.02, 4.38, 4.4, 8.1], 0.015),
}


def test_the_height_of_the_ceiling_refines_what_the_door_said() -> None:
    scale = settle(FOUND, {"puerta": 0.9, "altura": 2.7})
    assert [one.what for one in scale.used] == ["altura", "puerta"]
    assert scale.factor == pytest.approx(2.7 / 2.44)


def test_if_the_ceilings_are_not_all_the_same_the_door_decides() -> None:
    """The height was measured in one room, and it is not known in which."""
    found = FOUND | {"altura": Found([2.6], 0.08)}
    scale = settle(found, {"altura": 2.7, "puerta": 0.9})
    assert [one.what for one in scale.used] == ["puerta", "altura"]
    assert scale.factor == pytest.approx(0.9 / 0.8)
    assert settle(found, {"altura": 2.7}).factor == pytest.approx(2.7 / 2.6)  # better than nothing


def test_the_wall_that_was_measured_is_the_one_that_fits() -> None:
    """There are two almost as long, and longer and shorter ones."""
    scale = settle(FOUND, {"puerta": 0.9, "pared": 4.88})
    assert scale.factor == pytest.approx(4.88 / 4.39)


def test_a_wall_that_is_not_there_does_not_spoil_the_scale() -> None:
    """It was measured in a room that did not come out, or it did not come out whole."""
    scale = settle(FOUND, {"pared": 6.2, "puerta": 0.9})
    assert scale.factor == pytest.approx(0.9 / 0.8)
    assert scale.unfit == [Reference("pared", 6.2, 4.4)]  # the nearest one, so as to tell it


def test_a_wall_that_could_be_several_needs_another_measure() -> None:
    walls = FOUND | {"pared": Found([4.1, 4.4, 4.7], 0.015)}
    scale = settle(walls, {"puerta": 0.9, "pared": 4.88})
    assert (scale.factor, scale.unclear) == (pytest.approx(0.9 / 0.8), ["pared"])
    scale = settle(walls, {"puerta": 0.9, "altura": 2.7, "pared": 4.88})
    assert (scale.factor, scale.unclear) == (pytest.approx(4.88 / 4.4), [])


def test_a_measure_that_nobody_could_have_taken_is_not_used() -> None:
    """A door of five metres. The scan is a guess, but not that bad."""
    scale = settle(FOUND, {"puerta": 5})
    assert (scale.factor, scale.used) == (1, [])
    assert scale.unfit == [Reference("puerta", 5, 0.8)]


def test_what_was_not_seen_is_not_missed() -> None:
    scale = settle(FOUND | {"altura": Found([], 0.08)}, {"altura": 2.7})
    assert scale == Scale(1, [], [], [])


def test_before_any_measure_the_floor_is_flat_the_walls_square_and_the_size_a_guess(
    folder: Path,
) -> None:
    frame, seen, _ = stand(folder)
    assert frame.scale * SIZE == pytest.approx(1, abs=0.15)
    eyes = frame.points(np.array([view.eye for view in seen])) / (frame.scale * SIZE)
    chest = [eye[1] for eye, _, _ in walk([LEFT])]
    assert eyes[: len(chest), 1] == pytest.approx(chest, abs=0.05)
    steps = np.diff(eyes[:4, [0, 2]], axis=0)  # along the first wall
    assert np.abs(steps).min(axis=1).max() < 0.02
