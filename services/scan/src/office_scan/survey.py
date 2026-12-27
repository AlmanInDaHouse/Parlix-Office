"""Last step: the depth maps become a level, square office in metres, and that, a plan."""

from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass, replace
from pathlib import Path

import cv2
import numpy as np

from office_scan import depth, views
from office_scan.doorways import doorways
from office_scan.evidence import FARTHEST, Evidence, facing, unproject
from office_scan.geometry import level, square_turn, turn_about_up
from office_scan.views import View
from office_scan.walls import Wall, find, spans

# What can be measured with a tape, as the guide asks for it. From the least exact to the most: the
# same two centimetres are nothing in a long wall, and a lot in a door.
MEASURES = {
    "puerta": "Ancho de una puerta, de marco a marco",
    "altura": "Del suelo al techo",
    "pared": "La pared más larga, de esquina a esquina",
}
LIMITS = {"puerta": (0.5, 4), "pared": (1, 200), "altura": (2, 10)}
# How high a phone is held at chest height. Only good for a first idea of the size.
CHEST = 1.35
# How far a measure may be from that guess, as a part of it, and from what a less exact one said.
# Not every ceiling of an office is at the same height: that one has to agree with the door.
GUESS, AGREED = 0.35, {"altura": 0.03, "pared": 0.06}
SAMPLE_FRAMES, SAMPLE_SIZE = 80, (63, 35)


@dataclass(frozen=True)
class Frame:
    """From the axes of the cameras to those of the office: x right, y up from the floor, metres."""

    scale: float
    turn: np.ndarray
    floor: float

    def points(self, points: np.ndarray) -> np.ndarray:
        return self.scale * (points @ self.turn.T - (0, self.floor, 0))

    def larger(self, factor: float) -> "Frame":
        return Frame(self.scale * factor, self.turn, self.floor)


@dataclass(frozen=True)
class Survey:
    evidence: Evidence
    walls: list[Wall]
    path: np.ndarray
    frame: Frame


@dataclass(frozen=True)
class Reference:
    """A real measure and what it measured before knowing it."""

    what: str
    real: float
    estimated: float


def stand(folder: Path) -> tuple[Frame, list[View], float]:
    """Lays the floor flat, squares the walls and guesses the size from how a phone is held."""
    lens, seen = views.load(folder)
    focal, _, _ = lens.straighten(depth.WIDTH, depth.HEIGHT)
    eyes = np.array([view.eye for view in seen])
    chosen = set(np.linspace(0, len(seen) - 1, min(SAMPLE_FRAMES, len(seen))).astype(int).tolist())
    points, normals = [], []
    for number, distance, sure in depth.read(folder):
        if number not in chosen:
            continue
        view, small = seen[number], cv2.resize(distance, SAMPLE_SIZE, interpolation=cv2.INTER_AREA)
        fine = cv2.resize(np.float32(sure), SAMPLE_SIZE, interpolation=cv2.INTER_AREA) > 0.5
        reach = focal * SAMPLE_SIZE[0] / depth.WIDTH
        there = unproject(small, reach, view.world_to_camera[:3, :3].T, view.eye)
        facings, smooth = facing(there, small)
        smooth &= fine[1:-1, 1:-1]
        points.append(there[1:-1, 1:-1][smooth])
        normals.append(facings[smooth])
    cloud, facings = np.concatenate(points), np.concatenate(normals)
    near = np.linalg.norm(cloud - eyes.mean(axis=0), axis=1)
    cloud, facings = cloud[near < np.quantile(near, 0.95)], facings[near < np.quantile(near, 0.95)]
    turn, floor = level(cloud, eyes, np.mean([view.up for view in seen], axis=0))
    sideways = facings @ turn.T
    upright = np.abs(sideways[:, 1]) < 0.2
    angle = square_turn(sideways[upright][:, [0, 2]], np.ones(upright.sum()))
    turn = turn_about_up(-angle) @ turn
    chest = np.quantile((eyes @ turn.T)[:, 1] - floor, 0.25)
    return Frame(CHEST / float(chest), turn, floor), seen, focal


def look(folder: Path, frame: Frame, seen: Sequence[View], focal: float) -> Survey:
    eyes = frame.points(np.array([view.eye for view in seen]))
    margin = min(FARTHEST, 4.0)
    ground = eyes[:, [0, 2]]
    evidence = Evidence.empty(ground.min(axis=0) - margin, ground.max(axis=0) + margin)
    for number, points, meters, sure in placed(folder, frame, seen, focal):
        evidence.add(eyes[number], points, meters, sure)
    walls = find(evidence, ground)
    ways = doorways(walls)
    if ways:
        for number, points, _, sure in placed(folder, frame, seen, focal):
            for way in ways:
                way.add(eyes[number], points[sure])
    exact = iter([way.exact() for way in ways])
    walls = [replace(wall, holes=tuple(next(exact) for _ in wall.holes)) for wall in walls]
    return Survey(evidence, walls, ground, frame)


def placed(
    folder: Path, frame: Frame, seen: Sequence[View], focal: float
) -> Iterator[tuple[int, np.ndarray, np.ndarray, np.ndarray]]:
    """Each view with where its pixels are, in metres, how far, and which ones to trust."""
    for number, distance, sure in depth.read(folder):
        view = seen[number]
        turn, eye = frame.turn @ view.world_to_camera[:3, :3].T, frame.points(view.eye[None])[0]
        # Half of the pixels each way: a centimetre at two metres, and four times faster.
        step = max(1, distance.shape[1] * 2 // depth.WIDTH)
        meters = distance[::step, ::step] * frame.scale
        reach = focal * meters.shape[1] / depth.WIDTH
        yield number, unproject(meters, reach, turn, eye), meters, sure[::step, ::step]


def measured(survey: Survey, what: str) -> list[float]:
    """What a tape could give in the scan."""
    if what == "altura":
        ceiling = survey.evidence.ceiling()
        return [ceiling] if ceiling else []
    if what == "pared":
        return spans(survey.walls)
    widths = [hole.width for wall in survey.walls for hole in wall.holes]
    usual = [width for width in widths if 0.55 < width < 1.35]
    return [float(np.median(usual))] if usual else []


def survey(folder: Path, measures: Mapping[str, float]) -> tuple[Survey, list[Reference]]:
    """The most exact measure that fits gives the scale, and comes first. The rest say if they fit.

    Each one only has a say near what the ones before it found: a wall that did not come out whole,
    or a mistake of whoever held the tape, must not change the size of the office.
    """
    frame, seen, focal = stand(folder)
    result = look(folder, frame, seen, focal)
    factor = 1.0
    used, rest = [], []
    for what in (what for what in MEASURES if what in measures):
        real, options = measures[what], measured(result, what)
        doubt = AGREED[what] if used else GUESS
        fit = [one for one in options if abs(np.log(real / one / factor)) < doubt]
        if fit:
            # Rooms are often as long as each other, and it was not said which one was measured.
            used.insert(0, Reference(what, real, float(np.median(fit))))
            factor = real / used[0].estimated
        elif options:
            nearest = min(options, key=lambda one: abs(np.log(real / one / factor)))
            rest.append(Reference(what, real, nearest))
    if used:
        frame = frame.larger(factor)
        result = look(folder, frame, seen, focal)
    return result, used + rest
