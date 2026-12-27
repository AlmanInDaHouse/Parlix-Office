"""What was private in one frame is covered in the others that show it, once depth is known."""

import json
from dataclasses import astuple
from pathlib import Path

import cv2
import numpy as np
import pytest
from invented import FOCAL, WIDTH_PX, Box, camera, look

from office_scan import depth, gather, redact, views
from office_scan.everywhere import cover, patches, showing
from office_scan.job import Job
from office_scan.redact import Region
from office_scan.views import Lens, View

LENS = Lens(1280, 720, FOCAL * 1280 / WIDTH_PX, 650, 350, 0.03)
ROOM: list[Box] = [
    ((0, 0, -0.1), (6, 2.7, 0)),  # the wall that has the sheet
    ((-0.1, 0, 0), (0, 2.7, 5)),
    ((0, -0.1, 0), (6, 0, 5)),
]
SHEET = np.array([(1.7, 1.6, 0), (2.0, 1.6, 0), (2.0, 1.2, 0), (1.7, 1.2, 0)])
FRONT, ASLANT = (np.array([2.0, 1.4, 2.0]), 0.0), (np.array([3.6, 1.5, 1.1]), 0.95)


def view(eye: np.ndarray, yaw: float, name: str = "") -> View:
    matrix = np.eye(4)
    matrix[:3, :3] = camera(yaw, 0).T
    matrix[:3, 3] = -matrix[:3, :3] @ eye
    return View(name, matrix, np.zeros((0, 3)))


def seen_by(one: View, points: np.ndarray) -> np.ndarray:
    there = points @ one.world_to_camera[:3, :3].T + one.world_to_camera[:3, 3]
    x, y = LENS.bent(there[:, 0] / there[:, 2], there[:, 1] / there[:, 2])
    return np.column_stack([x * LENS.focal + LENS.center_x, y * LENS.focal + LENS.center_y])


def covered(regions: list[Region]) -> np.ndarray:
    mask = np.zeros((LENS.height, LENS.width), np.uint8)
    for region in regions:
        region.fill(mask, 1)
    return mask > 0


def carry(solids: list[Box]) -> tuple[np.ndarray, np.ndarray]:
    """What is covered in the view aslant by the sheet found from the front, and where it is."""
    front, aslant = view(*FRONT), view(*ASLANT)
    found = Region("paper", tuple(map(tuple, seen_by(front, SHEET).tolist())), margin=4)
    pieces = patches([found], front, LENS, look(solids, *FRONT)[0])
    there = covered(showing(pieces, aslant, LENS, look(solids, *ASLANT)[0]))
    truth = Region("paper", tuple(map(tuple, seen_by(aslant, SHEET).tolist())))
    return there, covered([truth])


def test_a_sheet_found_from_the_front_is_covered_when_it_is_seen_aslant() -> None:
    there, sheet = carry(ROOM)
    assert sheet.sum() > 1000
    assert there[sheet].mean() > 0.99
    assert there.sum() < 3 * sheet.sum()


def test_behind_something_there_is_nothing_to_cover() -> None:
    cupboard = ((2.4, 0.0, 0.2), (2.6, 2.4, 0.9))
    there, _ = carry([*ROOM, cupboard])
    assert not there.any()


def test_what_is_at_an_unknown_distance_is_not_covered_anywhere_else() -> None:
    """A map with the wrong size would put the sheet somewhere else, and cover half a room."""
    front = view(*FRONT)
    found = [Region("paper", tuple(map(tuple, seen_by(front, SHEET).tolist())), margin=4)]
    distance = look(ROOM, *FRONT)[0]
    sure = np.ones(distance.shape, bool)
    assert len(patches(found, front, LENS, distance, sure)) == 1
    assert patches(found, front, LENS, distance, ~sure) == []


def test_a_depth_that_cannot_be_trusted_hides_nothing() -> None:
    """If in doubt, it is covered: better one patch too many than a sheet that can be read."""
    front, aslant = view(*FRONT), view(*ASLANT)
    found = Region("paper", tuple(map(tuple, seen_by(front, SHEET).tolist())), margin=4)
    pieces = patches([found], front, LENS, look(ROOM, *FRONT)[0])
    short = look(ROOM, *ASLANT)[0] * 0.6  # as if there were something in front
    nowhere = np.zeros(short.shape, bool)
    assert showing(pieces, aslant, LENS, short, ~nowhere) == []
    assert len(showing(pieces, aslant, LENS, short, nowhere)) == 1


def test_behind_the_camera_there_is_nothing_to_cover() -> None:
    front, back = view(*FRONT), view(FRONT[0], np.pi)
    found = Region("paper", tuple(map(tuple, seen_by(front, SHEET).tolist())))
    pieces = patches([found], front, LENS, look(ROOM, *FRONT)[0])
    assert showing(pieces, back, LENS, look(ROOM, FRONT[0], np.pi)[0]) == []


def test_going_over_a_whole_scan_covers_the_frames_that_missed_it(tmp_path: Path) -> None:
    """Two frames with the same sheet, and only in the first one was it noticed."""
    places = {"000001.jpg": FRONT, "000002.jpg": ASLANT}
    seen = [view(*place, name) for name, place in places.items()]
    maps = [look(ROOM, *place)[0] for place in places.values()]
    views.save(tmp_path, LENS, seen)
    for name in (gather.FRAMES, gather.MASKS, depth.FOLDER):
        (tmp_path / name).mkdir()
    np.savez(
        tmp_path / depth.FOLDER / "0000.npz",
        index=np.arange(2),
        depth=np.array(maps, np.float16),
    )
    small = np.ones((2, -(-maps[0].shape[0] // depth.COARSE), -(-maps[0].shape[1] // depth.COARSE)))
    np.savez(tmp_path / depth.FOLDER / depth.TRUST, index=np.arange(2), sure=small > 0)
    found = Region("paper", tuple(map(tuple, seen_by(seen[0], SHEET).tolist())), margin=4)
    listing = [[astuple(found)], []]
    (tmp_path / gather.REGIONS).write_text(json.dumps(listing), "utf-8")
    note = {"names": list(places)}
    (tmp_path / f"{gather.FRAMES}.json").write_text(json.dumps(note), "utf-8")
    letters = (np.indices((LENS.height, LENS.width)).sum(axis=0) // 4 % 2 * 255).astype(np.uint8)
    picture = np.repeat(letters[..., None], 3, axis=2)
    for name in places:
        redact.save(redact.redact(picture, ()), tmp_path / gather.FRAMES / name)
        redact.save_mask([], (LENS.width, LENS.height), tmp_path / gather.MASKS / f"{name}.png")
    cover(Job(tmp_path, ("repaso",)))
    for one in seen:
        inside = covered([Region("paper", tuple(map(tuple, seen_by(one, SHEET).tolist())))])
        after = redact.load(tmp_path / gather.FRAMES / one.name)
        assert after[inside].std() < 25, one.name
        assert after[~inside].std() > 90, one.name


def test_a_saved_frame_can_only_be_covered_more(tmp_path: Path) -> None:
    letters = np.repeat((np.indices((360, 640)).sum(axis=0) // 4 % 2 * 255)[..., None], 3, axis=2)
    frame, mask = tmp_path / "000001.jpg", tmp_path / "000001.jpg.png"
    first, second = Region.box("paper", 40, 40, 120, 100), Region.box("paper", 300, 200, 420, 300)
    redact.save(redact.redact(letters.astype(np.uint8), (), also=[first]), frame)
    redact.save_mask([first], (640, 360), mask)
    before = redact.load(frame)
    redact.cover_more(frame, mask, [second])
    after, white = redact.load(frame), cv2.imread(str(mask), cv2.IMREAD_GRAYSCALE)
    assert after[205:295, 305:415].std() < 12
    assert after[45:95, 45:115].std() < 12
    assert np.abs(after[:180].astype(int) - before[:180]).mean() < 4
    assert (white == 0).sum() == pytest.approx(80 * 60 + 120 * 100, rel=0.05)
