"""The example office as textured rectangles: walls with their holes, doors, windows, furniture."""

import copy
import json
import zlib
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

from office_scan.contracts import CONTRACTS_DIR, problems
from office_scan.synthetic.furniture import FACE, PAPER, Look, Part, Size, parts_of

TILE = 0.5
CATALOG_FILE = CONTRACTS_DIR.parent / "scene" / "catalog.json"
Plan = dict[str, Any]
Vector = np.ndarray

UP = np.array([0.0, 1.0, 0.0])
FLOORS = {
    "oak": Look("oak", 1.4),
    "walnut": Look("walnut", 1.4),
    "concrete": Look("concrete", 2.2),
    "terrazzo": Look("terrazzo", 0.9),
    "tile": Look("tile", 1.2),
    "carpet-grey": Look("carpet-grey", 1.0),
    "carpet-blue": Look("carpet-blue", 1.0),
    "carpet-green": Look("carpet-green", 1.0),
    "carpet-clay": Look("carpet-clay", 1.0),
}
PLAIN_TINTS = ((1.0, 1.0, 0.98), (0.97, 0.95, 0.9), (0.9, 0.94, 0.97), (0.93, 0.96, 0.92))
FRAME = Look("white-laminate", 0.8, tint=(0.62, 0.64, 0.66))
DOOR = Look("desk-top", 1.1, tint=(0.86, 0.78, 0.7))
BASEBOARD = Look("white-laminate", 0.8, tint=(0.5, 0.48, 0.46))

# What the plan of the testkit lacks to look like an office where people work: piece, x and z in
# tiles, rotation and height of the base in metres.
EXTRAS: tuple[tuple[str, float, float, int, float], ...] = (
    # Despacho del jefe
    ("shelf.open-100", 9.25, 2.0, 270, 0), ("shelf.open-100", 9.25, 4.25, 270, 0),
    ("sofa.two", 2.25, 8.75, 180, 0), ("plant.large", 9.0, 7.0, 0, 0),
    ("chair.meeting", 4.0, 6.5, 180, 0), ("chair.meeting", 6.0, 6.5, 180, 0),
    # Dirección
    ("cabinet.tall-100", 10.75, 2.0, 90, 0), ("cabinet.tall-100", 10.75, 4.25, 90, 0),
    ("device.printer", 19.0, 5.5, 270, 0), ("plant.medium", 19.0, 1.0, 0, 0),
    ("decor.whiteboard-180", 19.75, 8.0, 270, 0.9),
    # Sala de reuniones
    ("table.meeting-240", 25.0, 5.0, 90, 0), ("device.screen-65", 20.25, 5.0, 90, 1.1),
    ("chair.meeting", 23.0, 3.5, 90, 0), ("chair.meeting", 23.0, 5.0, 90, 0),
    ("chair.meeting", 23.0, 6.5, 90, 0), ("chair.meeting", 27.0, 3.5, 270, 0),
    ("chair.meeting", 27.0, 5.0, 270, 0), ("chair.meeting", 27.0, 6.5, 270, 0),
    ("decor.whiteboard-180", 29.75, 5.0, 270, 0.9), ("cabinet.low-160", 25.0, 0.75, 0, 0),
    # Ciberseguridad e IT
    ("device.rack-42u", 43.0, 10.75, 270, 0), ("device.rack-42u", 43.0, 9.5, 270, 0),
    ("cabinet.tall-100", 40.75, 0.75, 0, 0), ("cabinet.tall-100", 42.75, 0.75, 0, 0),
    ("shelf.open-100", 30.75, 6.0, 90, 0),
    # Pasillo y recibidor
    ("locker.four", 2.5, 10.75, 0, 0), ("sofa.two", 15.25, 17.0, 90, 0),
    ("kitchen.water-cooler", 23.25, 15.0, 270, 0), ("plant.medium", 14.75, 19.25, 0, 0),
    ("decor.picture-90", 14.0, 10.25, 0, 1.3), ("decor.picture-90", 17.0, 10.25, 0, 1.3),
    ("decor.picture-90", 33.0, 13.75, 180, 1.3),
    # Atención al cliente
    ("cabinet.tall-100", 13.25, 20.0, 270, 0), ("cabinet.tall-100", 13.25, 22.0, 270, 0),
    ("shelf.open-100", 13.25, 27.0, 270, 0), ("plant.large", 1.25, 28.75, 0, 0),
    ("decor.bin", 6.5, 21.0, 0, 0), ("device.printer", 1.0, 15.5, 90, 0),
    # Cocina y descanso
    ("kitchen.counter-240", 23.25, 24.0, 270, 0), ("kitchen.coffee-machine", 23.25, 25.5, 270, 0.9),
    ("kitchen.fridge", 23.25, 27.5, 270, 0), ("table.round-120", 17.0, 24.5, 0, 0),
    ("chair.meeting", 15.25, 24.5, 90, 0), ("chair.meeting", 18.75, 24.5, 270, 0),
    ("chair.meeting", 17.0, 22.75, 0, 0), ("decor.bin", 22.75, 21.5, 0, 0),
    # Marketing y ventas
    ("sofa.three", 27.5, 23.0, 180, 0), ("table.coffee-100", 27.5, 21.0, 0, 0),
    ("cabinet.low-160", 43.5, 19.0, 270, 0), ("shelf.open-100", 34.0, 14.75, 0, 0),
    ("shelf.open-100", 36.0, 14.75, 0, 0), ("plant.large", 43.0, 15.25, 0, 0),
    ("device.printer", 33.0, 25.5, 90, 0), ("decor.whiteboard-180", 32.25, 27.75, 90, 0.9),
)  # fmt: skip


@dataclass
class Scene:
    """Rectangles to draw. A rectangle is its top left corner, its width and its way down."""

    corners: list[Vector] = field(default_factory=list)
    looks: list[Look] = field(default_factory=list)
    glass: list[Vector] = field(default_factory=list)
    lights: list[tuple[Vector, float]] = field(default_factory=list)
    # Everything that casts a shadow or gets in the way: middle, cosine, half size and sine.
    solids: list[Vector] = field(default_factory=list)
    outdoors: int = 0

    def rectangle(self, corner: Vector, right: Vector, down: Vector, look: Look) -> None:
        self.corners.append(np.array([corner, right, down], np.float32))
        self.looks.append(look)

    def box(self, frame: "Frame", part: Part, sides: str = "fbrlt", blocks: bool = True) -> None:
        """`sides`: front, back, right, left, top and under. Looking at each from outside."""
        frame = frame.then(part.x, part.y, part.z, part.turn)
        x, z, up = frame.right * part.w, frame.front * part.d, UP * part.h
        top = frame.at + up
        faces = {
            "f": (top - x / 2 + z / 2, x, -up),
            "b": (top + x / 2 - z / 2, -x, -up),
            "r": (top + x / 2 + z / 2, -z, -up),
            "l": (top - x / 2 - z / 2, z, -up),
            "t": (top - x / 2 - z / 2, x, z),
            "u": (frame.at - x / 2 + z / 2, x, -z),
        }
        for side in sides:
            look = part.front if side == "f" and part.front else part.look
            self.rectangle(*faces[side], look)
        if blocks:
            half = np.array([part.w, part.h, part.d]) / 2
            axis = (frame.right[0], frame.front[0])
            self.solids.append(np.array([*(frame.at + up / 2), axis[0], *half, axis[1]]))


@dataclass(frozen=True)
class Frame:
    """A place and a direction. Turning is counter-clockwise seen from above, in degrees."""

    at: Vector
    turn: float = 0.0

    @property
    def right(self) -> Vector:
        angle = np.radians(self.turn)
        return np.array([np.cos(angle), 0, -np.sin(angle)])

    @property
    def front(self) -> Vector:
        angle = np.radians(self.turn)
        return np.array([np.sin(angle), 0, np.cos(angle)])

    def then(self, x: float, y: float, z: float, turn: float = 0.0) -> "Frame":
        return Frame(self.at + x * self.right + y * UP + z * self.front, self.turn + turn)


def catalog_sizes() -> dict[str, Size]:
    pieces = json.loads(CATALOG_FILE.read_text("utf-8"))["pieces"]
    return {piece["id"]: Size(**piece["size"]) for piece in pieces}


def rng_for(*key: object) -> np.random.Generator:
    """Always the same dice for the same thing, whatever else changes in the office."""
    return np.random.default_rng(zlib.crc32(repr(key).encode()))


def room_at(floor: Plan, x: float, z: float) -> str | None:
    for room in floor["rooms"]:
        for rect in room["rects"]:
            inside_x = rect["x"] <= x < rect["x"] + rect["w"]
            if inside_x and rect["z"] <= z < rect["z"] + rect["d"]:
                return room["id"]
    return None


def furnish(plan: Plan) -> Plan:
    """The plan of the testkit without its people and with the furniture of a working office.

    If it only has desks and chairs. If it brings its own furniture, it stays as it is.
    """
    plan = copy.deepcopy(plan)
    floor = plan["floors"][0]
    floor["objects"] = [
        thing for thing in floor["objects"] if not thing["piece"].startswith("avatar.")
    ]
    if not all(thing["piece"].startswith(("desk.", "chair.")) for thing in floor["objects"]):
        return plan
    desks = [thing for thing in floor["objects"] if thing["piece"].startswith("desk.")]
    sizes = catalog_sizes()

    def add(name: str, piece: str, x: float, z: float, turn: int, height: float) -> None:
        floor["objects"].append(
            {
                "id": name,
                "piece": piece,
                "position": {"x": x, "z": z},
                "rotation": turn % 360,
                "elevationMeters": height,
                "color": None,
                "roomId": room_at(floor, x, z),
                "ref": None,
                "source": "template",
            }
        )

    for index, (piece, x, z, turn, height) in enumerate(EXTRAS):
        add(f"extra-{index}", piece, x, z, turn, height)
    for index, desk in enumerate(desks):
        dice = rng_for(desk["id"])
        far = Frame(np.zeros(3), desk["rotation"]).front * 0.5
        x, z = desk["position"]["x"] + round(far[0], 2), desk["position"]["z"] + round(far[2], 2)
        piece = str(dice.choice(["device.monitor-27", "device.monitor-dual", "device.laptop"]))
        add(f"equipo-{index}", piece, x, z, desk["rotation"] + 180, sizes[desk["piece"]].h)
    if wrong := problems("office-plan", plan):
        raise ValueError(f"La planta amueblada no es válida: {wrong[:3]}")
    return plan


def wall_frame(wall: Plan) -> tuple[Frame, float]:
    """Origin at the `a` end, right towards `b`. Its front is on the right, walking from a to b."""
    a, b = (np.array([wall[end]["x"], 0, wall[end]["z"]]) * TILE for end in "ab")
    along = b - a
    return Frame(a, float(np.degrees(np.arctan2(-along[2], along[0])))), float(
        np.hypot(*along[::2])
    )


def side_looks(wall: Plan) -> dict[str, tuple[str, Look, int]]:
    """For each side: what kind of surface it is, its look, and how many sheets are stuck on it."""
    result = {}
    for side in ("right", "left"):
        dice = rng_for(wall["id"], side)
        if wall["material"] != "plaster":
            looks = {"wood": Look("wood-wall", 1.6), "brick": Look("brick", 1.0)}
            result[side] = (wall["material"], looks.get(wall["material"], FRAME), 0)
            continue
        tint = PLAIN_TINTS[dice.integers(len(PLAIN_TINTS))]
        kind = str(dice.choice(["plain", "spatter", "feature"], p=[0.55, 0.3, 0.15]))
        if kind == "plain":
            sheets = int(dice.choice([0, 0, 4]))
            result[side] = (kind, Look("plain", 1.0, tint), sheets)
        elif kind == "spatter":
            result[side] = (kind, Look("spatter", 0.7, tint), 0)
        else:
            feature = str(dice.choice(["brick", "wallpaper", "wood-wall"]))
            result[side] = (kind, Look(feature, 1.1), 0)
    return result


def build_scene(plan: Plan) -> tuple[Scene, list[Plan]]:
    """The office to draw, and what each side of each wall is made of."""
    scene = Scene()
    floor = plan["floors"][0]
    height = floor["heightMeters"]
    faces = []
    for wall in floor["walls"]:
        looks = side_looks(wall)
        add_wall(scene, wall, height, looks)
        faces += [
            {"wall": wall["id"], "side": side, "surface": kind, "sheets": sheets}
            for side, (kind, _, sheets) in looks.items()
        ]
    for room in floor["rooms"]:
        add_floor_and_ceiling(scene, room, height)
    sizes = catalog_sizes()
    for thing in floor["objects"]:
        add_piece(scene, thing, sizes[thing["piece"]])
    add_outdoors(scene, floor)
    return scene, faces


def add_wall(scene: Scene, wall: Plan, height: float, looks: dict) -> None:
    frame, length = wall_frame(wall)
    thickness = wall["thicknessMeters"]
    right, left = looks["right"][1], looks["left"][1]
    glass = wall["material"] == "glass"

    def solid(start: float, end: float, low: float, high: float) -> None:
        middle, width = (start + end) / 2, end - start
        if glass:
            add_glazing(scene, frame, start, end, low, high, thickness)
            return
        size = (middle, low, 0, width, high - low, thickness)
        scene.box(frame, Part(right, *size), "f")
        scene.box(frame, Part(left, *size), "b", blocks=False)
        scene.box(frame, Part(FRAME, *size), "rltu", blocks=False)
        if low == 0:
            board = Part(BASEBOARD, middle, 0, 0, width, 0.08, thickness + 0.024)
            scene.box(frame, board, "fbtrl")

    at = 0.0
    for hole in sorted(wall["openings"], key=lambda opening: opening["offsetMeters"]):
        start, end = hole["offsetMeters"], hole["offsetMeters"] + hole["widthMeters"]
        solid(at, start, 0, height)
        low = hole.get("sillMeters", 0.0)
        high = low + hole["heightMeters"] if hole["kind"] != "gap" else height
        if low > 0:
            solid(start, end, 0, low)
        if high < height:
            solid(start, end, high, height)
        if hole["kind"] == "door":
            add_door(scene, frame, hole, thickness)
        elif hole["kind"] == "window":
            add_window(scene, frame, hole, thickness)
        at = end
    solid(at, length, 0, height)
    add_sheets(scene, wall, frame, length, looks)


def add_glazing(
    scene: Scene, frame: Frame, start: float, end: float, low: float, high: float, depth: float
) -> None:
    """A glass partition: posts, rails, the pane, and the coloured notes that the guide asks for."""
    width = end - start
    posts = max(1, round(width / 1.3))
    for index in range(posts + 1):
        x = np.clip(start + width * index / posts, start + 0.03, end - 0.03)
        scene.box(frame, Part(FRAME, x, low, 0, 0.05, high - low, depth))
    for y in (low, high - 0.06):
        scene.box(frame, Part(FRAME, start + width / 2, y, 0, width, 0.06, depth), "fbtu")
    pane = frame.then(start, high, 0)
    scene.glass.append(np.array([pane.at, pane.right * width, -UP * (high - low)], np.float32))
    if low == 0 and width > 1.5:
        dice = rng_for("notes", *frame.at, start)
        for x in np.linspace(start + 0.5, end - 0.5, 3):
            tint = tuple(dice.uniform(0.25, 1.1, 3))
            y = float(dice.uniform(1.25, 1.55))
            note = Part(Look("plain", 1, tint), x, y, 0, 0.12, 0.12, 0.004)
            scene.box(frame, note, "fb", blocks=False)


def add_door(scene: Scene, frame: Frame, door: Plan, thickness: float) -> None:
    start, width, height = door["offsetMeters"], door["widthMeters"], door["heightMeters"]
    for x in (start - 0.035, start + width + 0.035):
        scene.box(frame, Part(DOOR, x, 0, 0, 0.07, height + 0.07, thickness + 0.03), "fbrl")
    top = Part(DOOR, start + width / 2, height, 0, width, 0.07, thickness + 0.03)
    scene.box(frame, top, "fbtu")
    towards = 1 if door["opensTo"] == "right" else -1
    leaves = [("start", width)] if door["leaf"] != "double" else [("start", width / 2)]
    if door["leaf"] == "double":
        leaves.append(("end", width / 2))
    elif door["hinge"] == "end":
        leaves = [("end", width)]
    for hinge, size in leaves:
        away = 1 if hinge == "start" else -1
        x = start if hinge == "start" else start + width
        # Wide open, but not flat against the wall: another thing that looks like a short wall.
        opened = 167 + 7 * rng_for(door["id"]).random()
        turn = -towards * away * opened + (0 if away == 1 else 180)
        leaf = frame.then(x, 0, towards * thickness / 2, turn)
        scene.box(leaf, Part(DOOR, size / 2, 0.01, 0, size, height - 0.03, 0.04), "fbrlt")


def add_window(scene: Scene, frame: Frame, window: Plan, thickness: float) -> None:
    start, width = window["offsetMeters"], window["widthMeters"]
    low, height = window["sillMeters"], window["heightMeters"]
    middle = start + width / 2
    for x in np.linspace(start + 0.025, start + width - 0.025, max(2, round(width / 1.1) + 1)):
        scene.box(frame, Part(FRAME, x, low, 0, 0.05, height, 0.06), "fbrl")
    for y in (low, low + height - 0.05):
        scene.box(frame, Part(FRAME, middle, y, 0, width, 0.05, 0.06), "fbtu")
    sill = Part(BASEBOARD, middle, low - 0.02, 0, width + 0.06, 0.025, thickness + 0.06)
    scene.box(frame, sill, "fbrltu")
    pane = frame.then(start, low + height, 0)
    scene.glass.append(np.array([pane.at, pane.right * width, -UP * height], np.float32))
    # Half drawn, as the guide asks, so that the window does not burn the picture.
    drop = height * 0.5
    blind = Part(Look("blind", 0.5, glow=0.35), middle, low + height - drop, 0, width, drop, 0.02)
    scene.box(frame, blind, "fb")
    scene.lights.append((np.array([pane.at - UP * drop, pane.right * width, -UP * drop]), 5.0))


def add_sheets(scene: Scene, wall: Plan, frame: Frame, length: float, looks: dict) -> None:
    """Sheets with drawings on bare walls, and here and there a notice or a portrait."""
    holes = [(o["offsetMeters"], o["offsetMeters"] + o["widthMeters"]) for o in wall["openings"]]
    depth = wall["thicknessMeters"] / 2
    for side, turn in (("right", 0), ("left", 180)):
        kind, _, sheets = looks[side]
        if kind in ("glass", "wood"):
            continue
        dice = rng_for("sheets", wall["id"], side)
        items = [Look(f"drawing-{dice.integers(6)}") for _ in range(sheets)]
        if dice.random() < 0.3:
            items.append(Look(f"document-{dice.integers(3)}", private=PAPER))
        if dice.random() < 0.15:
            items.append(Look(f"face-{dice.integers(3)}", private=FACE))
        spots = np.linspace(0.5, length - 0.5, max(1, len(items)))
        for look, spot in zip(items, spots, strict=False):
            if any(low - 0.25 < spot < high + 0.25 for low, high in holes):
                continue
            w, h = (0.42, 0.42) if look.private == FACE else (0.3, 0.42)
            place = frame.then(spot, float(dice.uniform(1.2, 1.6)), 0, turn)
            scene.box(place, Part(look, 0, 0, depth + 0.002, w, h, 0.003), "f", blocks=False)


def add_floor_and_ceiling(scene: Scene, room: Plan, height: float) -> None:
    grid = room["kind"] in ("department", "meeting")
    above = Look("ceiling-grid", 0.6) if grid else Look("plain", 1.0, (0.96, 0.96, 0.95))
    for rect in room["rects"]:
        x, z, w, d = (rect[key] * TILE for key in "xzwd")
        corner = np.array([x, 0, z])
        right, back = np.array([w, 0, 0]), np.array([0, 0, d])
        scene.rectangle(corner, right, back, FLOORS[room["floor"]])
        scene.rectangle(corner + UP * height + back, right, -back, above)
        across, deep = (max(1, round(size / 2.4)) for size in (w, d))
        for col in range(across):
            for row in range(deep):
                center = corner + right * (col + 0.5) / across + back * (row + 0.5) / deep
                panel = np.array(
                    [
                        center + np.array([-0.3, height - 0.012, 0.3]),
                        [0.6, 0, 0],
                        [0, 0, -0.6],
                    ]
                )
                scene.rectangle(*panel, Look("plain", 1.0, glow=6.0))
                scene.lights.append((panel, 9.0))


def add_piece(scene: Scene, thing: Plan, size: Size) -> None:
    at = np.array([thing["position"]["x"] * TILE, 0, thing["position"]["z"] * TILE])
    frame = Frame(at + UP * thing["elevationMeters"], thing["rotation"])
    dice = rng_for(thing["id"])
    for part in parts_of(thing["piece"], size, dice):
        scene.box(frame, part, "fbrltu" if part.y > 0.05 else "fbrlt")
    if thing["piece"].startswith("desk."):
        for _ in range(int(dice.integers(1, 4))):
            x, z = dice.uniform(-0.32, 0.32) * size.w, dice.uniform(-0.35, 0.05) * size.d
            sheet = Look(f"document-{dice.integers(3)}", private=PAPER)
            turn = float(dice.uniform(-25, 25)) + 180
            page = Part(sheet, x, size.h, z, 0.21, 0.002, 0.297, turn=turn)
            scene.box(frame, page, "t", blocks=False)
        if dice.random() < 0.35:
            face = Look(f"face-{dice.integers(3)}", private=FACE)
            photo = Part(
                Look("dark-wood", 0.3), size.w * 0.42, size.h, 0.1, 0.15, 0.18, 0.015, face
            )
            scene.box(frame.then(0, 0, 0, 180), photo)


def add_outdoors(scene: Scene, floor: Plan) -> None:
    """What is seen through the windows: far things that must not become walls."""
    scene.outdoors = len(scene.corners)
    xs = [wall[end]["x"] * TILE for wall in floor["walls"] for end in "ab"]
    zs = [wall[end]["z"] * TILE for wall in floor["walls"] for end in "ab"]
    middle = np.array([np.mean([min(xs), max(xs)]), 0, np.mean([min(zs), max(zs)])])
    far = 70.0
    ground = middle + np.array([-far, -0.12, -far])
    grass = Look("grass", 3.0, glow=1.4)
    scene.rectangle(ground, np.array([2 * far, 0, 0]), np.array([0, 0, 2 * far]), grass)
    for turn in range(0, 360, 90):
        frame = Frame(middle, turn)
        wall = frame.then(-far, 45, -far)
        scene.rectangle(wall.at, wall.right * 2 * far, -UP * 45, Look("sky", glow=2.2))
        dice = rng_for("street", turn)
        for x in (-26, -8, 12, 30):
            away = float(dice.uniform(24, 34))
            tint = tuple(dice.uniform(0.7, 1.1, 3))
            house = Part(Look("facade", 9.0, tint, glow=1.5), x, -0.1, -away, 14, 11, 8)
            scene.box(frame, house, "frl", blocks=False)


def load_plan(path: Path) -> Plan:
    plan = json.loads(path.read_text("utf-8"))
    if wrong := problems("office-plan", plan):
        raise ValueError(f"{path} no es un office-plan/1 válido: {wrong[:3]}")
    return plan


def private_corners(scene: Scene) -> Iterable[tuple[int, Vector]]:
    """Kind and rectangle of everything that must come out unreadable."""
    for look, corners in zip(scene.looks, scene.corners, strict=True):
        if look.private:
            yield look.private, corners
