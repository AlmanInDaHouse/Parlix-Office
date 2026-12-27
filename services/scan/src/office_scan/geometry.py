"""Small pieces of geometry, without files or models. Axes of the plan: x right, y up, z near."""

import numpy as np

Similarity = tuple[float, np.ndarray, np.ndarray]


def apply(change: Similarity, points: np.ndarray) -> np.ndarray:
    scale, turn, move = change
    return scale * points @ turn.T + move


def similarity(source: np.ndarray, target: np.ndarray, with_scale: bool = True) -> Similarity:
    """Scale, turn and movement that best take `source` onto `target` (Umeyama, 1991)."""
    middle_s, middle_t = source.mean(axis=0), target.mean(axis=0)
    there, here = source - middle_s, target - middle_t
    left, strength, right = np.linalg.svd(here.T @ there / len(source))
    signs = np.ones(3)
    signs[2] = np.sign(np.linalg.det(left @ right))  # a mirror fits as well, but is another office
    turn = left @ np.diag(signs) @ right
    spread = np.mean(np.sum(there**2, axis=1))
    scale = float(strength @ signs / spread) if with_scale and spread > 0 else 1.0
    return scale, turn, middle_t - scale * turn @ middle_s


def turn_about_up(angle: float) -> np.ndarray:
    """Counter-clockwise seen from above, like the rotation of a piece in the plan."""
    sine, cosine = np.sin(angle), np.cos(angle)
    return np.array([[cosine, 0, sine], [0, 1, 0], [-sine, 0, cosine]])


def upright(up: np.ndarray) -> np.ndarray:
    """The shortest turn that takes `up` to the y axis."""
    up = up / np.linalg.norm(up)
    axis = np.cross(up, (0, 1, 0))
    sine, cosine = np.linalg.norm(axis), up[1]
    if sine < 1e-9:
        return np.eye(3) if cosine > 0 else np.diag([1.0, -1.0, -1.0])
    x, y, z = axis / sine
    cross = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return np.eye(3) + sine * cross + (1 - cosine) * cross @ cross


def level(points: np.ndarray, eyes: np.ndarray, up: np.ndarray) -> tuple[np.ndarray, float]:
    """The turn that lays the floor flat, and its height after it.

    `up` only has to be more or less right: people hold a phone almost upright. The floor is the
    lowest big flat thing under the eyes; a row of tables is flat too, but it is not the lowest.
    """
    turn = upright(up)
    height = 0.0
    for tolerance in (0.12, 0.05, 0.03):
        flat, above = points @ turn.T, eyes @ turn.T
        reach = float(np.median(above[:, 1])) - np.quantile(flat[:, 1], 0.002)
        tolerance *= (
            max(reach, 1e-6) / 1.4
        )  # not in metres yet: the height of the eyes is the ruler
        height = lowest_layer(flat, float(np.median(above[:, 1])), tolerance)
        for _ in range(3):
            near = np.abs(flat[:, 1] - height) < tolerance
            sides = np.column_stack([flat[near][:, [0, 2]], np.ones(near.sum())])
            (a, b, height), *_ = np.linalg.lstsq(sides, flat[near][:, 1], rcond=None)
            turn = upright(np.array([-a, 1.0, -b])) @ turn
            flat = points @ turn.T
            height = float(np.median(flat[np.abs(flat[:, 1] - height) < tolerance][:, 1]))
    return turn, height


def floor_under(flat: np.ndarray, eyes: np.ndarray) -> float:
    """Height of the floor in points that already lie flat, whatever their size. Nan: not seen."""
    middle = float(np.median(eyes[:, 1]))
    thickness = 0.05 * max(middle - np.quantile(flat[:, 1], 0.002), 1e-6) / 1.4
    try:
        height = lowest_layer(flat, middle, thickness)
    except ValueError:
        return np.nan
    return float(np.median(flat[np.abs(flat[:, 1] - height) < thickness][:, 1]))


def lowest_layer(points: np.ndarray, eyes: float, thickness: float) -> float:
    """Height of the lowest layer that covers a fair part of the ground.

    What counts is how much ground, not how many points: a table that is looked at a lot has more
    points than the floor under it.
    """
    below = points[points[:, 1] < eyes - 4 * thickness]
    if not len(below):
        raise ValueError("No se ve el suelo: no hay puntos por debajo de la cámara")
    layers = np.floor((below[:, 1] - below[:, 1].min()) / thickness).astype(int)
    cols, rows = np.floor(below[:, [0, 2]] / (4 * thickness)).astype(int).T
    cells = (cols - cols.min()) * (np.ptp(rows) + 1) + rows - rows.min()
    covered = np.zeros(layers.max() + 2)
    for layer in range(len(covered) - 1):
        both = cells[(layers == layer) | (layers == layer + 1)]
        covered[layer] = len(np.unique(both))
    first = int(np.argmax(covered > 0.3 * covered.max()))
    best = first + int(np.argmax(covered[first : first + 3]))
    return float(below[:, 1].min() + (best + 1) * thickness)


def square_turn(normals: np.ndarray, weights: np.ndarray) -> float:
    """The smallest turn, in radians, that lines up most walls with the axes.

    `normals` are the directions in which walls face, seen from above. Four times the angle makes
    the four sides of a room one single direction; doing it twice leaves out what is not square.
    """
    angles = np.arctan2(normals[:, 1], normals[:, 0])
    turn, trust = 0.0, weights
    for _ in range(4):
        total = np.sum(trust * np.exp(4j * (angles + turn)))
        turn -= float(np.angle(total)) / 4
        off = np.abs(np.angle(np.exp(4j * (angles + turn)))) / 4
        trust = weights * (off < np.radians(12))
    return float((turn + np.pi / 4) % (np.pi / 2) - np.pi / 4)
