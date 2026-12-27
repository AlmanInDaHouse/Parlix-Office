"""What each catalogue piece looks like, made of boxes that fill exactly its catalogue size."""

from collections.abc import Callable, Iterator
from dataclasses import dataclass, replace

import numpy as np

# What must not be readable in any frame that reaches the disk.
FACE, SCREEN, PAPER = 1, 2, 3


@dataclass(frozen=True)
class Look:
    """A surface: its texture, how many metres one copy covers (0 stretches one) and its light."""

    texture: str
    repeat: float = 0.0
    tint: tuple[float, float, float] = (1.0, 1.0, 1.0)
    glow: float = 0.0
    private: int = 0


@dataclass(frozen=True)
class Part:
    """A box in the axes of its piece: x to its right, y up from its base, z towards its front."""

    look: Look
    x: float
    y: float
    z: float
    w: float
    h: float
    d: float
    front: Look | None = None
    turn: float = 0.0


@dataclass(frozen=True)
class Size:
    w: float
    d: float
    h: float


WOOD = Look("desk-top", 0.9)
DARK_WOOD = Look("dark-wood", 0.9)
WHITE = Look("white-laminate", 0.8)
GREY = Look("grey-laminate", 0.8)
BLACK = Look("black-plastic", 0.5)
METAL = Look("metal", 0.6)
Parts = Iterator[Part]
Rng = np.random.Generator


def table(top: Look, legs: Look = METAL, panel: bool = False) -> Callable[[Size, Rng], Parts]:
    def build(s: Size, _: Rng) -> Parts:
        yield Part(top, 0, s.h - 0.03, 0, s.w, 0.03, s.d)
        for x in (-1, 1):
            for z in (-1, 1):
                at = (x * (s.w / 2 - 0.05), 0, z * (s.d / 2 - 0.05))
                yield Part(legs, *at, 0.05, s.h - 0.03, 0.05)
        if panel:
            yield Part(WHITE, 0, s.h - 0.42, s.d / 2 - 0.08, s.w - 0.12, 0.36, 0.02)

    return build


def round_table(s: Size, _: Rng) -> Parts:
    strips = 10
    for index in range(strips):
        z = (index + 0.5) / strips - 0.5
        chord = 2 * np.sqrt(0.25 - z * z)
        yield Part(WOOD, 0, s.h - 0.03, z * s.d, chord * s.w, 0.03, s.d / strips)
    yield Part(METAL, 0, 0, 0, 0.08, s.h - 0.03, 0.08)
    yield Part(METAL, 0, 0, 0, s.w * 0.5, 0.03, s.d * 0.5)


def swivel_chair(fabric: str) -> Callable[[Size, Rng], Parts]:
    def build(s: Size, _: Rng) -> Parts:
        cloth = Look(fabric, 0.4)
        yield Part(cloth, 0, 0.42, 0.02, s.w * 0.78, 0.07, s.d * 0.76)
        yield Part(cloth, 0, 0.54, -s.d * 0.42, s.w * 0.72, s.h - 0.54, 0.07)
        yield Part(BLACK, 0, 0.07, 0, 0.06, 0.35, 0.06)
        yield Part(BLACK, 0, 0.02, 0, s.w, 0.05, 0.06)
        yield Part(BLACK, 0, 0.02, 0, 0.06, 0.05, s.d)
        for x in (-1, 1):
            yield Part(BLACK, x * s.w * 0.44, 0.62, 0, 0.05, 0.03, s.d * 0.5)

    return build


def four_leg_chair(s: Size, _: Rng) -> Parts:
    cloth = Look("fabric-ochre", 0.4)
    yield Part(cloth, 0, 0.42, 0, s.w * 0.9, 0.05, s.d * 0.9)
    yield Part(cloth, 0, 0.5, -s.d * 0.46, s.w * 0.86, s.h - 0.5, 0.04)
    for x in (-1, 1):
        for z in (-1, 1):
            yield Part(BLACK, x * s.w * 0.44, 0, z * s.d * 0.44, 0.025, 0.42, 0.025)


def sofa(s: Size, _: Rng) -> Parts:
    cloth = Look("fabric-teal", 0.5)
    yield Part(cloth, 0, 0.08, 0, s.w, 0.34, s.d)
    yield Part(cloth, 0, 0.42, -s.d / 2 + 0.1, s.w, s.h - 0.42, 0.2)
    for x in (-1, 1):
        yield Part(cloth, x * (s.w / 2 - 0.08), 0.42, 0, 0.16, 0.18, s.d)


def cabinet(front: str, body: Look = WHITE) -> Callable[[Size, Rng], Parts]:
    return lambda s, _: iter([Part(body, 0, 0, 0, s.w, s.h, s.d, front=Look(front))])


def shelf(s: Size, rng: Rng) -> Parts:
    yield Part(WOOD, 0, 0, -s.d / 2 + 0.01, s.w, s.h, 0.02)
    for x in (-1, 1):
        yield Part(WOOD, x * (s.w / 2 - 0.0125), 0, 0, 0.025, s.h, s.d)
    levels = 5
    gap = (s.h - 0.03) / levels
    for level in range(levels + 1):
        yield Part(WOOD, 0, level * gap, 0, s.w, 0.03, s.d)
    for level in range(levels):
        width = s.w * rng.uniform(0.4, 0.9)
        x = rng.uniform(-1, 1) * (s.w - width - 0.06) / 2
        yield Part(
            DARK_WOOD, x, level * gap + 0.03, 0, width, gap * 0.72, s.d * 0.7, front=Look("books")
        )


def display(count: int) -> Callable[[Size, Rng], Parts]:
    """Monitors: some are on, with something to read, and some are off."""

    def build(s: Size, rng: Rng) -> Parts:
        width = s.w / count
        for index in range(count):
            x = (index + 0.5) * width - s.w / 2
            yield Part(METAL, x, 0, 0, width * 0.36, 0.015, s.d)
            yield Part(METAL, x, 0, -0.03, 0.05, s.h * 0.5, 0.03)
            lit = Look(f"screen-{rng.integers(3)}", glow=0.9, private=SCREEN)
            face = lit if rng.random() < 0.5 else Look("dark-screen")
            yield Part(BLACK, x, s.h * 0.3, 0, width * 0.98, s.h * 0.7, 0.035, front=face)

    return build


def laptop(s: Size, rng: Rng) -> Parts:
    yield Part(METAL, 0, 0, 0, s.w, 0.018, s.d)
    face = Look(f"screen-{rng.integers(3)}", glow=0.9, private=SCREEN)
    yield Part(METAL, 0, 0.018, -s.d / 2 + 0.01, s.w, s.h - 0.018, 0.012, front=face)


def plant(s: Size, rng: Rng) -> Parts:
    pot = min(0.35, s.h * 0.35)
    yield Part(Look("pot", 0.5), 0, 0, 0, s.w * 0.5, pot, s.d * 0.5)
    yield Part(Look("dark-wood", 0.4), 0, pot, 0, 0.03, s.h * 0.4, 0.03)
    for _ in range(26):
        length = s.w * rng.uniform(0.25, 0.5)
        reach = (s.w / 2 - length / 2) * rng.random()
        angle = rng.uniform(0, 2 * np.pi)
        height = s.h * rng.uniform(0.02, 0.24)
        y = min(pot + (s.h - pot) * rng.uniform(0.1, 1), s.h - height)
        tint = tuple(np.array((1.0, 1.0, 0.9)) * rng.uniform(0.7, 1.4))
        leaf = replace(Look("leaf", 0.3), tint=tint)
        at = (reach * np.cos(angle), y, reach * np.sin(angle))
        yield Part(leaf, *at, length, height, 0.006, turn=float(rng.uniform(0, 180)))


def counter(s: Size, _: Rng) -> Parts:
    yield Part(
        WHITE, 0, 0, 0, s.w, s.h - 0.04, s.d, front=Look("locker-front", tint=(1.6, 1.4, 1.2))
    )
    yield Part(Look("concrete", 1.0), 0, s.h - 0.04, 0, s.w, 0.04, s.d)
    yield Part(METAL, s.w * 0.22, s.h - 0.035, 0, 0.5, 0.037, 0.4)


def panel(look: Look, frame: Look = METAL) -> Callable[[Size, Rng], Parts]:
    return lambda s, _: iter([Part(frame, 0, 0, 0, s.w, s.h, s.d, front=look)])


def any_picture(s: Size, rng: Rng) -> Parts:
    yield Part(BLACK, 0, 0, 0, s.w, s.h, s.d, front=Look(f"picture-{rng.integers(4)}"))


def stand(shade: Look) -> Callable[[Size, Rng], Parts]:
    def build(s: Size, _: Rng) -> Parts:
        yield Part(BLACK, 0, 0, 0, s.w * 0.7, 0.03, s.d * 0.7)
        yield Part(BLACK, 0, 0.03, 0, 0.03, s.h * 0.98 - 0.03, 0.03)
        yield Part(shade, 0, s.h * 0.82, 0, s.w, s.h * 0.18, s.d)

    return build


def plain_box(look: Look) -> Callable[[Size, Rng], Parts]:
    return lambda s, _: iter([Part(look, 0, 0, 0, s.w, s.h, s.d)])


PIECES: dict[str, Callable[[Size, Rng], Parts]] = {
    "desk.": table(WOOD, panel=True),
    "desk.boss-200": table(DARK_WOOD, BLACK, panel=True),
    "desk.reception-240": cabinet("cabinet-front", WOOD),
    "chair.office": swivel_chair("fabric-dark"),
    "chair.executive": swivel_chair("black-plastic"),
    "chair.meeting": four_leg_chair,
    "stool.": four_leg_chair,
    "sofa.": sofa,
    "armchair.": sofa,
    "table.": table(WOOD),
    "table.meeting": table(DARK_WOOD, BLACK),
    "table.round": round_table,
    "drawers.": cabinet("drawer-front"),
    "cabinet.": cabinet("cabinet-front"),
    "locker.": cabinet("locker-front", GREY),
    "shelf.": shelf,
    "device.monitor-27": display(1),
    "device.monitor-dual": display(2),
    "device.laptop": laptop,
    "device.screen-65": panel(Look("dark-screen"), BLACK),
    "device.rack-42u": cabinet("rack-front", BLACK),
    "device.printer": cabinet("drawer-front", GREY),
    "device.": plain_box(BLACK),
    "kitchen.counter": counter,
    "kitchen.fridge": cabinet("fridge-front", METAL),
    "kitchen.": plain_box(METAL),
    "plant.": plant,
    "decor.whiteboard": panel(Look("whiteboard", private=PAPER)),
    "decor.picture": any_picture,
    "decor.rug": plain_box(Look("carpet-clay", 1.0)),
    "decor.screen": plain_box(Look("fabric-teal", 0.6)),
    "decor.coat": stand(Look("fabric-dark", 0.4)),
    "decor.": plain_box(GREY),
    "lamp.": stand(Look("white-laminate", 0.4, glow=0.8)),
}


def parts_of(piece: str, size: Size, rng: Rng) -> list[Part]:
    """The boxes of a piece. One that nobody has drawn yet is a grey box of its size."""
    known = [prefix for prefix in PIECES if piece.startswith(prefix)]
    build = PIECES[max(known, key=len)] if known else plain_box(GREY)
    return list(build(size, rng))
