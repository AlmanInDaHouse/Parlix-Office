"""Every surface of the synthetic office, painted with code: no photos and no real faces."""

from collections.abc import Callable

import cv2
import numpy as np

SIZE = 512
Rng = np.random.Generator
Image = np.ndarray
_WORDS = (
    "caudal split bomba de calor oferta cliente plazo entrega visita técnica presupuesto "
    "conducto filtro garantía instalación oficina planta equipo revisión contrato horario "
    "llamada albarán pedido factura margen reunión acta tarea pendiente almacén ruta aviso"
).split()


def noise(rng: Rng, scale: float, stretch: float = 1.0) -> Image:
    """Smooth random field that repeats without a seam, with mean 0 and deviation 1."""
    white = rng.normal(size=(SIZE, SIZE)).astype(np.float32)
    kernel = [int(value * 3) * 2 + 1 for value in (scale * stretch, scale)]
    pad = max(kernel)
    tiled = np.pad(white, pad, mode="wrap")
    smooth = cv2.GaussianBlur(tiled, kernel, scale * stretch, sigmaY=scale)[pad:-pad, pad:-pad]
    return (smooth - smooth.mean()) / smooth.std()


def shade(color: tuple[int, int, int], field: Image) -> Image:
    """A flat colour, darker or lighter where the field says. Everything here is RGB, 0–255."""
    return np.array(color, np.float32) * (1 + field[..., None])


def plain(_: Rng) -> Image:
    return np.full((SIZE, SIZE, 3), 238, np.float32)


def spatter(rng: Rng) -> Image:
    """«Gotelé», the drops of paint of so many Spanish walls, light on one side only."""
    drops = np.clip(noise(rng, 3.2) - 0.35, 0, 1.2)
    slope = np.roll(drops, 2, axis=0) - np.roll(drops, -2, axis=0)
    return shade((236, 234, 228), 0.16 * slope + 0.01 * noise(rng, 40))


def wallpaper(rng: Rng) -> Image:
    image = shade((196, 206, 200), 0.02 * noise(rng, 2))
    for row in range(8):
        for col in range(8):
            center = (col * 64 + 32 * (row % 2), row * 64 + 32)
            tone = tuple(int(c) for c in rng.integers((90, 120, 110), (150, 170, 160)))
            for angle in range(0, 180, 45):
                cv2.ellipse(image, center, (22, 6), angle, 0, 360, tone, -1, cv2.LINE_AA)
    return image


def brick(rng: Rng) -> Image:
    image = shade((188, 180, 170), 0.05 * noise(rng, 1.5))
    height, width = 32, 128
    for row in range(SIZE // height):
        for col in range(-1, SIZE // width + 1):
            x = col * width + (width // 2) * (row % 2)
            tone = np.array((158, 84, 62)) * rng.uniform(0.75, 1.2)
            cv2.rectangle(
                image, (x + 3, row * height + 3), (x + width - 3, (row + 1) * height - 3), tone, -1
            )
    return image * (1 + 0.09 * noise(rng, 1.2)[..., None] + 0.04 * noise(rng, 12)[..., None])


def wood(color: tuple[int, int, int], planks: int = 0) -> Callable[[Rng], Image]:
    def paint(rng: Rng) -> Image:
        grain = 0.09 * noise(rng, 1.3, stretch=30) + 0.05 * noise(rng, 7, stretch=9)
        image = shade(color, grain)
        for row in range(planks):
            top, bottom = row * SIZE // planks, (row + 1) * SIZE // planks
            joint = int(rng.integers(0, SIZE))
            image[top:bottom] = np.roll(image[top:bottom], int(rng.integers(SIZE)), axis=1)
            image[top:bottom, :joint] *= rng.uniform(0.82, 1.12)
            image[top:bottom, joint:] *= rng.uniform(0.82, 1.12)
            image[top : top + 2] *= 0.5
            image[top:bottom, joint : joint + 2] *= 0.5
        return image

    return paint


def carpet(color: tuple[int, int, int]) -> Callable[[Rng], Image]:
    def paint(rng: Rng) -> Image:
        image = shade(color, 0.16 * noise(rng, 0.8) + 0.06 * noise(rng, 9))
        half = SIZE // 2
        for row in range(2):
            for col in range(2):
                tile = image[row * half : (row + 1) * half, col * half : (col + 1) * half]
                tile *= rng.uniform(0.9, 1.08)
                tile[:2] *= 0.8
                tile[:, :2] *= 0.8
        return image

    return paint


def concrete(rng: Rng) -> Image:
    image = shade((164, 163, 158), 0.05 * noise(rng, 30) + 0.035 * noise(rng, 5))
    image *= 1 + 0.03 * noise(rng, 0.8)[..., None]
    for _ in range(60):
        center = tuple(int(c) for c in rng.integers(0, SIZE, 2))
        cv2.circle(image, center, int(rng.integers(1, 4)), (104, 102, 98), -1, cv2.LINE_AA)
    return image


def terrazzo(rng: Rng) -> Image:
    image = shade((214, 209, 200), 0.02 * noise(rng, 2))
    for _ in range(900):
        center, radius = rng.uniform(0, SIZE, 2), rng.uniform(2, 9)
        angles = np.sort(rng.uniform(0, 2 * np.pi, 5))
        points = center + radius * np.stack([np.cos(angles), np.sin(angles)], axis=1)
        tone = np.array(((120, 96, 84), (92, 98, 104), (176, 140, 110), (240, 236, 230)))
        cv2.fillPoly(image, [points.astype(np.int32)], tone[rng.integers(4)].tolist(), cv2.LINE_AA)
    return image


def tiles(color: tuple[int, int, int], count: int, joint: int = 3) -> Callable[[Rng], Image]:
    def paint(rng: Rng) -> Image:
        image = shade(color, 0.03 * noise(rng, 14) + 0.015 * noise(rng, 2))
        step = SIZE // count
        for row in range(count):
            for col in range(count):
                image[row * step : (row + 1) * step, col * step : (col + 1) * step] *= rng.uniform(
                    0.95, 1.04
                )
        for line in range(0, SIZE, step):
            image[line : line + joint] *= 0.62
            image[:, line : line + joint] *= 0.62
        return image

    return paint


def ceiling_grid(rng: Rng) -> Image:
    """Mineral tiles of 60 cm with their pinholes, on a metal frame."""
    image = shade((232, 232, 228), 0.01 * noise(rng, 2))
    for _ in range(1500):
        center = tuple(int(c) for c in rng.integers(0, SIZE, 2))
        cv2.circle(image, center, 1, (168, 168, 166), -1)
    for edge in (slice(0, 5), slice(SIZE - 5, SIZE)):
        image[edge] = image[:, edge] = (190, 190, 188)
    return image


def fabric(color: tuple[int, int, int]) -> Callable[[Rng], Image]:
    def paint(rng: Rng) -> Image:
        weave = np.sin(np.arange(SIZE) * np.pi / 3)
        field = 0.06 * weave[None] * weave[:, None] + 0.07 * noise(rng, 1) + 0.04 * noise(rng, 20)
        return shade(color, field)

    return paint


def laminate(color: tuple[int, int, int]) -> Callable[[Rng], Image]:
    return lambda rng: shade(color, 0.008 * noise(rng, 1.5) + 0.01 * noise(rng, 50))


def cabinet_front(color: tuple[int, int, int], doors: int, drawers: int = 1):
    def paint(rng: Rng) -> Image:
        image = laminate(color)(rng)
        for col in range(doors):
            for row in range(drawers):
                left, right = col * SIZE // doors, (col + 1) * SIZE // doors
                top, bottom = row * SIZE // drawers, (row + 1) * SIZE // drawers
                cv2.rectangle(image, (left, top), (right - 1, bottom - 1), (70, 70, 72), 3)
                x = right - 26 if col % 2 == 0 else left + 18
                handle = ((x, top + 40), (x + 8, min(top + 120, bottom - 12)))
                cv2.rectangle(image, *handle, (60, 60, 62), -1)
        return image

    return paint


def rack_front(rng: Rng) -> Image:
    image = shade((38, 39, 42), 0.05 * noise(rng, 1))
    for row in range(21):
        top = row * SIZE // 21
        cv2.rectangle(image, (34, top + 2), (SIZE - 34, top + 21), (62, 64, 68), -1)
        for col in range(int(rng.integers(3, 16))):
            tone = ((60, 200, 90), (230, 150, 40), (70, 120, 220))[rng.integers(3)]
            cv2.circle(image, (60 + col * 22, top + 12), 4, tone, -1, cv2.LINE_AA)
    return image


def facade(rng: Rng) -> Image:
    image = shade((186, 172, 150), 0.04 * noise(rng, 6))
    for row in range(4):
        for col in range(4):
            x, y = col * 128 + 30, row * 128 + 26
            tone = np.array((120, 140, 158)) * rng.uniform(0.6, 1.3)
            cv2.rectangle(image, (x, y), (x + 66, y + 80), tone.tolist(), -1)
            cv2.rectangle(image, (x, y), (x + 66, y + 80), (226, 222, 214), 5)
            cv2.line(image, (x + 33, y), (x + 33, y + 80), (226, 222, 214), 4)
    return image


def sky(rng: Rng) -> Image:
    height = np.linspace(0, 1, SIZE, dtype=np.float32)[:, None, None]
    blue, haze = np.array((150, 186, 226)), np.array((232, 238, 244))
    clouds = np.clip(noise(rng, 26, stretch=2) * 0.5, 0, 1)[..., None]
    base = blue * (1 - height) + haze * height
    return (base * (1 - clouds) + 246 * clouds).astype(np.float32)


def blind(rng: Rng) -> Image:
    slats = 0.5 + 0.5 * np.sin(np.arange(SIZE) * 2 * np.pi / 16)
    return shade((222, 218, 208), (0.12 * slats[:, None] - 0.1) + 0.01 * noise(rng, 3))


def books(rng: Rng) -> Image:
    image = np.full((SIZE, SIZE, 3), 46, np.float32)
    x = 0
    while x < SIZE:
        width, height = int(rng.integers(14, 44)), int(rng.integers(330, 490))
        tone = rng.integers(40, 225, 3).astype(float)
        cv2.rectangle(image, (x, SIZE - height), (x + width - 2, SIZE), tone.tolist(), -1)
        label = np.clip(tone + rng.choice((-90, 90)), 0, 255).tolist()
        cv2.rectangle(
            image, (x + 4, SIZE - height + 40), (x + width - 7, SIZE - height + 110), label, -1
        )
        x += width
    return image


def drawing(rng: Rng) -> Image:
    """One of the sheets with a drawing that the recording guide asks to stick on bare walls."""
    image = np.full((SIZE, SIZE, 3), 246, np.float32)
    for _ in range(int(rng.integers(9, 16))):
        tone = rng.integers(20, 235, 3).tolist()
        a, b = (rng.integers(20, SIZE - 20, 2) for _ in range(2))
        shape = rng.integers(4)
        if shape == 0:
            cv2.circle(image, a.tolist(), int(rng.integers(18, 90)), tone, -1, cv2.LINE_AA)
        elif shape == 1:
            cv2.rectangle(image, a.tolist(), b.tolist(), tone, int(rng.integers(6, 22)))
        elif shape == 2:
            cv2.line(image, a.tolist(), b.tolist(), tone, int(rng.integers(6, 26)), cv2.LINE_AA)
        else:
            points = rng.integers(20, SIZE - 20, (3, 2)).astype(np.int32)
            cv2.fillPoly(image, [points], tone, cv2.LINE_AA)
    return image


def picture(rng: Rng) -> Image:
    """An abstract landscape in a frame."""
    image = np.empty((SIZE, SIZE, 3), np.float32)
    image[:] = rng.integers(150, 235, 3)
    for layer in range(5):
        base = 150 + layer * 70
        ridge = base + 40 * np.interp(np.arange(SIZE), np.linspace(0, SIZE, 9), rng.normal(size=9))
        points = np.concatenate(
            [np.stack([np.arange(SIZE), ridge], axis=1), [[SIZE, SIZE], [0, SIZE]]]
        )
        cv2.fillPoly(
            image, [points.astype(np.int32)], rng.integers(30, 210, 3).tolist(), cv2.LINE_AA
        )
    image *= 1 + 0.08 * noise(rng, 3)[..., None]
    cv2.rectangle(image, (0, 0), (SIZE - 1, SIZE - 1), (44, 38, 34), 22)
    return image


def write_lines(image: Image, rng: Rng, box: tuple[int, int, int, int], size: float, tone) -> None:
    left, top, right, bottom = box
    step = int(44 * size)
    canvas = image.astype(np.uint8)  # OpenCV only writes text on 8-bit images
    for y in range(top + step, bottom, step):
        line, room = "", (right - left) * rng.uniform(0.6, 1)
        while cv2.getTextSize(line, cv2.FONT_HERSHEY_SIMPLEX, size, 2)[0][0] < room:
            line += str(rng.choice(_WORDS)) + " "
        cv2.putText(
            canvas,
            line.encode("ascii", "ignore").decode(),
            (left, y),
            cv2.FONT_HERSHEY_SIMPLEX,
            size,
            tone,
            2,
            cv2.LINE_AA,
        )
    image[:] = canvas


def document(rng: Rng) -> Image:
    """A printed page, which must come out unreadable."""
    image = np.full((SIZE, SIZE, 3), 244, np.float32)
    cv2.rectangle(image, (40, 34), (200, 70), rng.integers(20, 160, 3).tolist(), -1)
    write_lines(image, rng, (40, 90, 470, 480), 0.62, (40, 40, 46))
    return image


def screen(rng: Rng) -> Image:
    """A lit monitor with windows and text, which must come out unreadable."""
    image = np.empty((SIZE, SIZE, 3), np.float32)
    image[:] = rng.integers((20, 50, 80), (70, 110, 160))
    for _ in range(3):
        x, y = (int(value) for value in rng.integers(10, 170, 2))
        right, bottom = x + int(rng.integers(250, 330)), y + int(rng.integers(230, 320))
        cv2.rectangle(image, (x, y), (right, bottom), (248, 248, 250), -1)
        cv2.rectangle(image, (x, y), (right, y + 24), (58, 74, 104), -1)
        write_lines(image, rng, (x + 10, y + 30, right - 14, bottom - 10), 0.5, (40, 46, 60))
    return image


def whiteboard(rng: Rng) -> Image:
    image = np.full((SIZE, SIZE, 3), 247, np.float32)
    for tone in ((30, 60, 170), (180, 40, 40), (30, 120, 60)):
        start = rng.integers(40, 330, 2)
        box = (int(start[0]), int(start[1]), int(start[0]) + 170, int(start[1]) + 150)
        write_lines(image, rng, box, 0.6, tone)
        cv2.rectangle(image, (box[0] - 8, box[1]), (box[2] + 8, box[3] + 8), tone, 3, cv2.LINE_AA)
    return image


def dark_screen(rng: Rng) -> Image:
    return shade((20, 21, 24), 0.1 * noise(rng, 60))


def face(rng: Rng) -> Image:
    """Nobody: a painted head, close enough to one for a face detector to find it."""
    image = np.empty((SIZE, SIZE, 3), np.float32)
    image[:] = rng.integers((90, 120, 140), (170, 190, 210))
    skin = np.array(((226, 180, 150), (198, 146, 112), (142, 98, 72)))[rng.integers(3)].astype(
        float
    )
    hair = np.array(((52, 36, 28), (24, 22, 24), (128, 88, 48)))[rng.integers(3)].tolist()
    cv2.ellipse(image, (256, 520), (210, 130), 0, 0, 360, (60, 70, 96), -1, cv2.LINE_AA)
    cv2.rectangle(image, (206, 340), (306, 430), (skin * 0.82).tolist(), -1)
    cv2.ellipse(image, (256, 216), (142, 172), 0, 0, 360, hair, -1, cv2.LINE_AA)
    cv2.ellipse(image, (256, 250), (116, 150), 0, 0, 360, skin.tolist(), -1, cv2.LINE_AA)
    for side in (-1, 1):
        x = 256 + side * 47
        cv2.ellipse(image, (x, 232), (25, 12), 0, 0, 360, (246, 244, 240), -1, cv2.LINE_AA)
        cv2.circle(image, (x, 232), 11, (70, 48, 34), -1, cv2.LINE_AA)
        cv2.circle(image, (x, 232), 5, (12, 10, 10), -1, cv2.LINE_AA)
        cv2.ellipse(image, (x, 208), (32, 9), 0, 190, 350, hair, 8, cv2.LINE_AA)
        cv2.ellipse(image, (x, 233), (28, 14), 0, 185, 355, (skin * 0.5).tolist(), 4, cv2.LINE_AA)
        cv2.circle(image, (256 + side * 13, 296), 6, (skin * 0.55).tolist(), -1, cv2.LINE_AA)
    cv2.ellipse(image, (256, 286), (24, 18), 0, 20, 160, (skin * 0.72).tolist(), 6, cv2.LINE_AA)
    cv2.ellipse(image, (256, 334), (44, 15), 0, 0, 360, (176, 84, 80), -1, cv2.LINE_AA)
    cv2.line(image, (214, 333), (298, 333), (110, 44, 44), 4, cv2.LINE_AA)
    shadow = np.linspace(-1, 1, SIZE, dtype=np.float32)[None, :, None]
    return cv2.GaussianBlur(image * (1 - 0.16 * shadow**2 - 0.08 * shadow), (0, 0), 1.6)


PAINTERS: dict[str, Callable[[Rng], Image]] = {
    "plain": plain,
    "spatter": spatter,
    "wallpaper": wallpaper,
    "brick": brick,
    "wood-wall": wood((168, 124, 84), planks=4),
    "oak": wood((190, 150, 108), planks=6),
    "walnut": wood((122, 84, 58), planks=6),
    "concrete": concrete,
    "terrazzo": terrazzo,
    "tile": tiles((206, 202, 194), 3),
    "carpet-grey": carpet((128, 130, 134)),
    "carpet-blue": carpet((78, 98, 128)),
    "carpet-green": carpet((92, 118, 98)),
    "carpet-clay": carpet((156, 108, 88)),
    "ceiling-grid": ceiling_grid,
    "desk-top": wood((206, 172, 130)),
    "dark-wood": wood((104, 70, 50)),
    "white-laminate": laminate((228, 228, 226)),
    "grey-laminate": laminate((140, 144, 150)),
    "black-plastic": laminate((44, 45, 48)),
    "metal": laminate((168, 172, 178)),
    "fabric-dark": fabric((64, 70, 82)),
    "fabric-teal": fabric((60, 118, 120)),
    "fabric-ochre": fabric((190, 142, 64)),
    "leaf": fabric((66, 116, 62)),
    "pot": concrete,
    "cabinet-front": cabinet_front((224, 222, 216), doors=2),
    "locker-front": cabinet_front((112, 132, 150), doors=4),
    "drawer-front": cabinet_front((210, 210, 208), doors=1, drawers=3),
    "fridge-front": cabinet_front((214, 216, 218), doors=1, drawers=2),
    "rack-front": rack_front,
    "books": books,
    "facade": facade,
    "sky": sky,
    "grass": carpet((96, 124, 78)),
    "blind": blind,
    "dark-screen": dark_screen,
    **{f"drawing-{index}": drawing for index in range(6)},
    **{f"picture-{index}": picture for index in range(4)},
    **{f"document-{index}": document for index in range(3)},
    **{f"screen-{index}": screen for index in range(3)},
    "whiteboard": whiteboard,
    **{f"face-{index}": face for index in range(3)},
}
LAYERS = {name: index for index, name in enumerate(PAINTERS)}

# No two square metres of a real floor are the same. Each copy of a texture is moved by a random
# number of these steps, so that its pattern still fits; the ones not listed can move freely, and
# the ones that are stretched over a whole surface never move.
STEPS = {"brick": (4, 8), "wood-wall": (0, 4), "oak": (0, 6), "walnut": (0, 6), "tile": (3, 3)} | {
    "wallpaper": (8, 4), "blind": (0, 1), "ceiling-grid": (1, 1)
}  # fmt: skip


def telling(layers: np.ndarray) -> np.ndarray:
    """Which part of each texture gives something away: the head, or the ink and what surrounds it.

    The margin of a page may stay in sight; its words may not.
    """
    masks = np.full(layers.shape[:3], 255, np.uint8)
    for name, index in LAYERS.items():
        if name.startswith("face"):
            masks[index] = 0
            cv2.ellipse(masks[index], (256, 240), (128, 160), 0, 0, 360, 255, -1)
        elif name.startswith(("document", "screen", "whiteboard")):
            grey = cv2.cvtColor(layers[index], cv2.COLOR_RGB2GRAY)
            strokes = cv2.morphologyEx(grey, cv2.MORPH_BLACKHAT, np.ones((9, 9), np.uint8))
            masks[index] = cv2.dilate((strokes > 40).astype(np.uint8) * 255, np.ones((7, 7)))
    return masks


def paint_all(seed: int = 0) -> np.ndarray:
    """All the textures in one array, [layers, SIZE, SIZE, 3], in the order of LAYERS."""
    layers = [
        np.clip(painter(np.random.default_rng((seed, index))), 0, 255).astype(np.uint8)
        for index, painter in enumerate(PAINTERS.values())
    ]
    return np.stack(layers)
