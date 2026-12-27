"""From depth maps in any position and size to a plan in metres. The office is an invented one."""

from pathlib import Path

import numpy as np
import pytest
from invented import FOCAL, HEIGHT_PX, PLAN, WIDTH_PX, boxes, look, walk
from test_walls import DOORWAY, FURNITURE, LEFT, RIGHT, lines

from office_scan import depth, views
from office_scan.accuracy import compare
from office_scan.geometry import turn_about_up
from office_scan.survey import stand, survey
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
    result, [reference] = survey(folder, {"puerta": 0.9})
    assert reference.estimated == pytest.approx(0.9, rel=0.15)
    assert result.frame.scale * SIZE == pytest.approx(1, abs=0.03)
    found = compare(lines(result.walls), PLAN)
    assert found.recall > 0.95 and found.precision > 0.95


def test_a_long_wall_gives_a_much_better_scale_than_a_door(folder: Path) -> None:
    result, references = survey(folder, {"altura": 2.7, "puerta": 0.9, "pared": 4.88})
    assert result.frame.scale * SIZE == pytest.approx(1, abs=0.015)
    assert [reference.what for reference in references] == ["pared", "altura", "puerta"]
    ratios = [one.real / one.estimated for one in references]
    assert ratios[1] == pytest.approx(ratios[0], rel=0.02)


def test_the_height_of_the_ceiling_refines_what_the_door_said(folder: Path) -> None:
    result, references = survey(folder, {"puerta": 0.9, "altura": 2.7})
    assert [reference.what for reference in references] == ["altura", "puerta"]
    assert result.frame.scale * SIZE == pytest.approx(1, abs=0.01)


def test_the_height_of_another_room_does_not_change_the_size_of_the_office(folder: Path) -> None:
    """In an office not all the ceilings are at the same height, and that is not a mistake."""
    result, [first, other] = survey(folder, {"puerta": 0.9, "altura": 2.9})
    assert (first.what, other.what) == ("puerta", "altura")
    assert result.frame.scale * SIZE == pytest.approx(1, abs=0.03)


def test_a_wall_that_is_not_there_does_not_spoil_the_scale(folder: Path) -> None:
    """It was measured in a room that did not come out, or it did not come out whole."""
    result, [first, other] = survey(folder, {"pared": 6.2, "puerta": 0.9})
    assert (first.what, other.what) == ("puerta", "pared")
    assert other.estimated / other.real < 0.9  # and whoever measured it will be told
    assert result.frame.scale * SIZE == pytest.approx(1, abs=0.03)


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
