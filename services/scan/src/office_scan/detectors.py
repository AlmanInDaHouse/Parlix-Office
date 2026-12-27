"""What finds faces, screens and papers. It would rather cover too much than too little."""

from collections.abc import Callable

import cv2
import numpy as np
import openvino as ov

from office_scan.models import model_file
from office_scan.redact import Detector, Region

FACES = ("opencv/face_detection_yunet", "face_detection_yunet_2023mar.onnx")
THINGS = ("opencv/object_detection_yolox", "object_detection_yolox_2022nov.onnx")
WRITING = ("PaddlePaddle/PP-OCRv6_tiny_det_onnx", "inference.onnx")
USED = (FACES[0], THINGS[0], WRITING[0])

# The classes of COCO that can show something private, and how sure to be of each one.
PRIVATE = {0: ("person", 0.35), 62: ("screen", 0.2), 63: ("screen", 0.2)}
PRIVATE |= {67: ("screen", 0.25), 73: ("paper", 0.3)}


# In pixels of the video. A letter bigger than this has no small print around it.
WIDEST_MARGIN = 36


def faces() -> Detector:
    cv2.utils.logging.setLogLevel(cv2.utils.logging.LOG_LEVEL_ERROR)
    finder = cv2.FaceDetectorYN.create(str(model_file(*FACES)), "", (320, 320), 0.5)

    def detect(image: np.ndarray) -> list[Region]:
        scale = min(1.0, 1280 / max(image.shape[:2]))
        small = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        finder.setInputSize(small.shape[1::-1])
        _, found = finder.detect(small)
        return [
            Region.box("face", x, y, x + w, y + h, margin=6 + 0.3 * max(w, h))
            for x, y, w, h in (found[:, :4] / scale if found is not None else ())
        ]

    return detect


def compiled(core: ov.Core, model: tuple[str, str]) -> Callable[[np.ndarray], np.ndarray]:
    network = core.compile_model(core.read_model(model_file(*model)), "CPU")
    return lambda picture: next(iter(network(picture).values()))


def things(core: ov.Core) -> Detector:
    """Screens, phones, books, and the head of any person whose face has not been seen."""
    network, side = compiled(core, THINGS), 640
    grids = []
    for stride in (8, 16, 32):
        rows, cols = np.indices((side // stride, side // stride))
        grids.append(np.stack([cols, rows, np.full_like(rows, stride)], axis=2).reshape(-1, 3))
    grid = np.concatenate(grids).astype(np.float32)

    def detect(image: np.ndarray) -> list[Region]:
        scale = side / max(image.shape[:2])
        small = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        square = np.full((side, side, 3), 114, np.float32)
        square[: small.shape[0], : small.shape[1]] = small[..., ::-1]
        raw = network(square.transpose(2, 0, 1)[None])[0]
        center = (raw[:, :2] + grid[:, :2]) * grid[:, 2:]
        half = np.exp(raw[:, 2:4]) * grid[:, 2:] / 2
        boxes = np.concatenate([center - half, center + half], axis=1) / scale
        regions = []
        for number, (kind, least) in PRIVATE.items():
            scores = raw[:, 4] * raw[:, 5 + number]
            sure = scores > least
            kept = cv2.dnn.NMSBoxes(
                [(x0, y0, x1 - x0, y1 - y0) for x0, y0, x1, y1 in boxes[sure].tolist()],
                scores[sure].tolist(),
                least,
                0.5,
            )
            for left, top, right, bottom in boxes[sure][np.array(kept, int).reshape(-1)]:
                margin = 6 + 0.06 * max(right - left, bottom - top)
                if kind == "person":  # only its head
                    bottom = top + 0.3 * (bottom - top)
                what = "face" if kind == "person" else kind
                regions.append(Region.box(what, left, top, right, bottom, margin))
        return regions

    return detect


def writing(core: ov.Core) -> Detector:
    """Anything with letters: sheets, notes, boards, and what the screens show.

    It has to see the video at its own size: with the frames already reduced it misses half of the
    papers, and a bigger network does not make up for it.
    """
    network = compiled(core, WRITING)

    def detect(image: np.ndarray) -> list[Region]:
        size = [max(1, round(side / 32)) * 32 for side in image.shape[1::-1]]
        small = cv2.resize(image, size, interpolation=cv2.INTER_AREA).astype(np.float32)
        small = (small - (123.675, 116.28, 103.53)) / (58.395, 57.12, 57.375)
        odds = network(small.transpose(2, 0, 1)[None].astype(np.float32)).reshape(size[1], size[0])
        there = (odds > 0.2).astype(np.uint8)
        inside = cv2.distanceTransform(there, cv2.DIST_L2, 3)
        lines, _ = cv2.findContours(there, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        back = np.array([image.shape[1] / size[0], image.shape[0] / size[1]])
        regions = []
        for line in lines:
            left, top, width, height = cv2.boundingRect(line)
            if max(width, height) < 8:
                continue
            # What it marks is thinner than the letters, and the lines above and below are
            # usually part of the same page, seen or not.
            thick = 2 * float(inside[top : top + height, left : left + width].max())
            shape = cv2.approxPolyDP(line, 1.5, True).reshape(-1, 2) * back
            corners = tuple(map(tuple, shape.tolist()))
            regions.append(Region("paper", corners, margin=min(6 + 1.1 * thick, WIDEST_MARGIN)))
        return regions

    return detect


def all_detectors() -> list[Detector]:
    core = ov.Core()
    core.set_property({"CACHE_DIR": ""})
    return [faces(), things(core), writing(core)]
