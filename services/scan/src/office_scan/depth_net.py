"""Depth Anything 3 for views whose cameras are known, built straight from the official weights.

It follows github.com/ByteDance-Seed/Depth-Anything-3 (Apache-2.0), keeping only the path this
service uses. Building it on OpenVINO avoids PyTorch, which takes ten times more room and does not
load on a Windows with an old Visual C++ runtime, and lets the lock check the authors' own file.
"""

import json
import math
from pathlib import Path

import numpy as np
import openvino as ov
from openvino import opset13 as ops

PATCH = 14
PIXEL_MEAN = np.array([0.485, 0.456, 0.406], np.float32)
PIXEL_STD = np.array([0.229, 0.224, 0.225], np.float32)

_BLOCKS = 12
_CROSS_VIEW_FROM = 4  # from here on, odd blocks look at every view at once
_TAPS = (5, 7, 9, 11)


class Weights:
    """The tensors of a .safetensors file, read from disk only when they are used."""

    def __init__(self, path: Path, prefix: str = "model.") -> None:
        with path.open("rb") as file:
            header_size = int.from_bytes(file.read(8), "little")
            self._entries = json.loads(file.read(header_size))
        self._data = np.memmap(path, np.uint8, "r", offset=8 + header_size)
        self._prefix = prefix

    def __contains__(self, name: str) -> bool:
        return self._prefix + name in self._entries

    def __getitem__(self, name: str) -> np.ndarray:
        entry = self._entries[self._prefix + name]
        start, end = entry["data_offsets"]
        return np.asarray(self._data[start:end]).view(np.float32).reshape(entry["shape"])


def build(weights: Weights, views: int, rows: int, cols: int) -> ov.Model:
    """A network for a fixed number of views of `rows` × `cols` patches of 14 pixels.

    Inputs: `image` [views, 3, 14·rows, 14·cols], normalised; `camera` [views, 9], from
    `encode_cameras`. Outputs: `depth` and `confidence` [views, 14·rows, 14·cols], and
    `translation` [views, 3], where the network itself would place each camera: comparing it with
    the known one gives the scale of the depth.
    """
    net = _Net(weights)
    height, width = rows * PATCH, cols * PATCH
    image = ops.parameter([views, 3, height, width], np.float32, name="image")
    camera = ops.parameter([views, 9], np.float32, name="camera")

    levels, camera_token = net.backbone(image, net.camera_tokens(camera), views, rows, cols)
    depth, confidence = net.head(levels, views, rows, cols)
    hidden = ops.relu(net.linear(camera_token, "cam_dec.backbone.0"))
    hidden = ops.relu(net.linear(hidden, "cam_dec.backbone.2"))
    translation = net.linear(hidden, "cam_dec.fc_t")

    results = []
    for name, node in (("depth", depth), ("confidence", confidence), ("translation", translation)):
        result = ops.result(node)
        result.output(0).get_tensor().set_names({name})
        results.append(result)
    image.output(0).get_tensor().set_names({"image"})
    camera.output(0).get_tensor().set_names({"camera"})
    return ov.Model(results, [image, camera], "depth-anything-3")


def encode_cameras(world_to_camera: np.ndarray, focal: np.ndarray, size: tuple[int, int]):
    """How the network wants its cameras: centre, quaternion and field of view, [views, 9].

    The first view is the origin and the median distance to it is the unit, as in training. Returns
    the encoding and that unit, in the units of the input.
    """
    camera_to_world = np.linalg.inv(world_to_camera)
    camera_to_world = np.linalg.inv(camera_to_world[0]) @ camera_to_world
    centers = camera_to_world[:, :3, 3]
    distances = np.linalg.norm(centers, axis=1)
    unit = max(float(np.quantile(distances, 0.5, method="lower")), 0.1)
    width, height = size
    fov = 2 * np.arctan(np.stack([height / 2 / focal[:, 1], width / 2 / focal[:, 0]], axis=1))
    quaternions = np.stack([_quaternion(rotation) for rotation in camera_to_world[:, :3, :3]])
    return np.hstack([centers / unit, quaternions, fov]).astype(np.float32), unit


def _quaternion(rotation: np.ndarray) -> np.ndarray:
    """x, y, z, w with w ≥ 0. The eigenvector form is stable for any rotation."""
    m = rotation
    k = np.array(
        [
            [m[0, 0] - m[1, 1] - m[2, 2], 0, 0, 0],
            [m[1, 0] + m[0, 1], m[1, 1] - m[0, 0] - m[2, 2], 0, 0],
            [m[2, 0] + m[0, 2], m[2, 1] + m[1, 2], m[2, 2] - m[0, 0] - m[1, 1], 0],
            [m[2, 1] - m[1, 2], m[0, 2] - m[2, 0], m[1, 0] - m[0, 1], np.trace(m)],
        ]
    )
    _, vectors = np.linalg.eigh(k)  # only reads the lower triangle
    quaternion = vectors[:, -1]
    return quaternion if quaternion[3] >= 0 else -quaternion


class _Net:
    def __init__(self, weights: Weights) -> None:
        self.weights = weights

    # Layers, named after the ones in the weights file.

    def constant(self, value: np.ndarray):
        return ops.constant(np.ascontiguousarray(value, np.float32))

    def linear(self, x, name: str):
        y = ops.matmul(x, self.constant(self.weights[f"{name}.weight"]), False, True)
        return ops.add(y, self.constant(self.weights[f"{name}.bias"]))

    def norm(self, x, name: str, eps: float = 1e-5):
        y = ops.mvn(x, ops.constant(np.array([-1])), True, eps, "inside_sqrt")
        y = ops.multiply(y, self.constant(self.weights[f"{name}.weight"]))
        return ops.add(y, self.constant(self.weights[f"{name}.bias"]))

    def conv(self, x, name: str, stride: int = 1, pad: int = 0):
        filters = self.constant(self.weights[f"{name}.weight"])
        y = ops.convolution(x, filters, [stride] * 2, [pad] * 2, [pad] * 2, [1, 1])
        return self.channel_bias(y, name)

    def upconv(self, x, name: str, stride: int):
        filters = self.constant(self.weights[f"{name}.weight"])
        return self.channel_bias(ops.convolution_backprop_data(x, filters, [stride] * 2), name)

    def channel_bias(self, x, name: str):
        if f"{name}.bias" not in self.weights:
            return x
        return ops.add(x, self.constant(self.weights[f"{name}.bias"].reshape(1, -1, 1, 1)))

    def block(self, x, name: str, heads: int, eps: float, rotation=None):
        """Transformer block: attention and then a two-layer network, both residual."""
        batch, tokens, channels = x.get_output_shape(0)
        size = channels // heads
        qkv = self.linear(self.norm(x, f"{name}.norm1", eps), f"{name}.attn.qkv")
        qkv = ops.reshape(qkv, [batch, tokens, 3, heads, size], False)
        qkv = ops.transpose(qkv, [2, 0, 3, 1, 4])
        q, k, v = (ops.gather(qkv, np.int64(i), np.int64(0)) for i in range(3))
        if f"{name}.attn.q_norm.weight" in self.weights:
            q, k = self.norm(q, f"{name}.attn.q_norm"), self.norm(k, f"{name}.attn.k_norm")
        if rotation is not None:
            q, k = self.rotate(q, rotation), self.rotate(k, rotation)
        y = ops.scaled_dot_product_attention(q, k, v)
        y = ops.reshape(ops.transpose(y, [0, 2, 1, 3]), [batch, tokens, channels], False)
        y = self.linear(y, f"{name}.attn.proj")
        x = ops.add(x, ops.multiply(y, self.constant(self.weights[f"{name}.ls1.gamma"])))
        y = self.linear(self.norm(x, f"{name}.norm2", eps), f"{name}.mlp.fc1")
        y = self.linear(ops.gelu(y, "erf"), f"{name}.mlp.fc2")
        return ops.add(x, ops.multiply(y, self.constant(self.weights[f"{name}.ls2.gamma"])))

    def rotate(self, x, rotation):
        """Rotary position: turns each pair of features by an angle that depends on the place."""
        cos, signed_sin, partner = rotation
        turned = ops.multiply(ops.gather(x, partner, np.int64(3)), signed_sin)
        return ops.add(ops.multiply(x, cos), turned)

    # The three parts of the network.

    def camera_tokens(self, camera):
        """One token per view that says where its camera is."""
        x = ops.gelu(self.linear(camera, "cam_enc.pose_branch.fc1"), "erf")
        x = self.norm(self.linear(x, "cam_enc.pose_branch.fc2"), "cam_enc.token_norm")
        x = ops.unsqueeze(x, np.int64(0))
        for index in range(4):
            x = self.block(x, f"cam_enc.trunk.{index}", heads=16, eps=1e-5)
        x = self.norm(x, "cam_enc.trunk_norm")
        return ops.transpose(x, [1, 0, 2])

    def backbone(self, image, camera_tokens, views: int, rows: int, cols: int):
        name = "backbone.pretrained"
        x = self.conv(image, f"{name}.patch_embed.proj", stride=PATCH)
        channels = x.get_output_shape(0)[1]
        tokens = 1 + rows * cols
        x = ops.transpose(ops.reshape(x, [views, channels, rows * cols], False), [0, 2, 1])
        first = np.repeat(self.weights[f"{name}.cls_token"], views, axis=0)
        x = ops.concat([self.constant(first), x], 1)
        x = ops.add(x, self.constant(self.position_table(rows, cols)))

        size = 64  # features per head in every DA3 backbone
        heads = channels // size
        inside = self.rotation_table(_grid_places(rows, cols), size)
        across_places = np.tile(np.minimum(_grid_places(rows, cols), 1), (views, 1))
        across = self.rotation_table(across_places, size)
        levels, last, patches = [], None, ops.constant(np.arange(1, tokens))
        for index in range(_BLOCKS):
            rotation = None
            if index >= _CROSS_VIEW_FROM:
                rotation = inside
            if index == _CROSS_VIEW_FROM:
                x = ops.concat([camera_tokens, ops.gather(x, patches, np.int64(1))], 1)
            if index >= _CROSS_VIEW_FROM and index % 2 == 1:
                x = ops.reshape(x, [1, views * tokens, channels], False)
                x = self.block(x, f"{name}.blocks.{index}", heads, 1e-6, across)
                x = ops.reshape(x, [views, tokens, channels], False)
            else:
                x = self.block(x, f"{name}.blocks.{index}", heads, 1e-6, rotation)
                inside_view = x
            if index in _TAPS:
                level = ops.concat([inside_view, self.norm(x, f"{name}.norm")], 2)
                levels.append(ops.gather(level, patches, np.int64(1)))
                last = ops.concat([inside_view, x], 2)
        return levels, ops.gather(last, np.int64(0), np.int64(1))

    def head(self, levels, views: int, rows: int, cols: int):
        """Joins what four depths of the backbone saw into one full-size map."""
        height, width = rows * PATCH, cols * PATCH
        lateral = []
        for index, level in enumerate(levels):
            channels = level.get_output_shape(0)[2]
            x = ops.transpose(self.norm(level, "head.norm"), [0, 2, 1])
            x = ops.reshape(x, [views, channels, rows, cols], False)
            x = self.add_place(self.conv(x, f"head.projects.{index}"), width / height)
            if index < 2:
                x = self.upconv(x, f"head.resize_layers.{index}", stride=4 // (index + 1))
            elif index == 3:
                x = self.conv(x, "head.resize_layers.3", stride=2, pad=1)
            lateral.append(self.conv(x, f"head.scratch.layer{index + 1}_rn", pad=1))

        x = lateral[3]
        for level in (4, 3, 2, 1):
            name = f"head.scratch.refinenet{level}"
            if level < 4:
                x = ops.add(x, self.refine(lateral[level - 1], f"{name}.resConfUnit1"))
            x = self.refine(x, f"{name}.resConfUnit2")
            shape = (lateral[level - 2] if level > 1 else x).get_output_shape(0)
            scale = 1 if level > 1 else 2
            x = self.resize(x, shape[2] * scale, shape[3] * scale)
            x = self.conv(x, f"{name}.out_conv")
        x = self.resize(self.conv(x, "head.scratch.output_conv1", pad=1), height, width)
        x = self.add_place(x, width / height)
        x = ops.relu(self.conv(x, "head.scratch.output_conv2.0", pad=1))
        x = ops.exp(self.conv(x, "head.scratch.output_conv2.2"))
        depth, confidence = (ops.gather(x, np.int64(i), np.int64(1)) for i in range(2))
        return depth, ops.add(confidence, np.float32(1))

    def refine(self, x, name: str):
        y = self.conv(ops.relu(x), f"{name}.conv1", pad=1)
        return ops.add(x, self.conv(ops.relu(y), f"{name}.conv2", pad=1))

    def resize(self, x, height: int, width: int):
        return ops.interpolate(
            x,
            np.array([height, width], np.int64),
            "linear_onnx",
            "sizes",
            coordinate_transformation_mode="align_corners",
            axes=np.array([2, 3], np.int64),
        )

    # Tables that depend only on the size, worked out once with numpy.

    def add_place(self, x, aspect: float):
        _, channels, rows, cols = x.get_output_shape(0)
        diagonal = math.hypot(aspect, 1)
        u = np.linspace(-1, 1, cols) * aspect / diagonal * (cols - 1) / cols
        v = np.linspace(-1, 1, rows) / diagonal * (rows - 1) / rows
        quarter = channels // 4
        omega = 100.0 ** -(np.arange(quarter) / quarter)
        waves = [
            np.concatenate([np.sin(np.outer(axis, omega)), np.cos(np.outer(axis, omega))], axis=1)
            for axis in (u, v)
        ]
        table = np.empty((channels, rows, cols), np.float32)
        table[: channels // 2] = waves[0].T[:, None, :]
        table[channels // 2 :] = waves[1].T[:, :, None]
        return ops.add(x, self.constant(0.1 * table[None]))

    def position_table(self, rows: int, cols: int) -> np.ndarray:
        """The learnt 37 × 37 table of positions, stretched to this image."""
        table = self.weights["backbone.pretrained.pos_embed"][0]
        side = math.isqrt(len(table) - 1)
        grid = table[1:].reshape(side, side, -1)
        stretched = np.einsum(
            "ra,abc,sb->rsc", _cubic(rows, side), grid, _cubic(cols, side), optimize=True
        )
        return np.concatenate([table[:1], stretched.reshape(rows * cols, -1)])[None]

    def rotation_table(self, places: np.ndarray, size: int):
        half, quarter = size // 2, size // 4
        speed = 100.0 ** -(np.arange(0, half, 2) / half)
        angles = np.concatenate([np.tile(np.outer(axis, speed), 2) for axis in places.T], axis=1)
        sign = np.tile(np.repeat([-1.0, 1.0], quarter), 2)
        partner = np.arange(size) + np.tile(np.repeat([quarter, -quarter], quarter), 2)
        return (
            self.constant(np.cos(angles)[None, None]),
            self.constant((np.sin(angles) * sign)[None, None]),
            ops.constant(partner),
        )


def _grid_places(rows: int, cols: int) -> np.ndarray:
    """Row and column of every token, from 1. The first token is the camera and stays at 0."""
    row, col = np.divmod(np.arange(rows * cols), cols)
    return np.concatenate([[[0, 0]], np.stack([row + 1, col + 1], axis=1)])


def _cubic(size: int, source: int) -> np.ndarray:
    """Bicubic resampling as a matrix, with the 0.1 offset that DINOv2 was trained with."""
    a = -0.75
    at = (np.arange(size) + 0.5) * source / (size + 0.1) - 0.5
    left = np.floor(at).astype(int)
    t = at - left
    near = [
        ((a * (t + 1) - 5 * a) * (t + 1) + 8 * a) * (t + 1) - 4 * a,
        ((a + 2) * t - (a + 3)) * t * t + 1,
        ((a + 2) * (1 - t) - (a + 3)) * (1 - t) ** 2 + 1,
    ]
    matrix = np.zeros((size, source))
    for offset, share in enumerate([*near, 1 - sum(near)]):
        np.add.at(matrix, (np.arange(size), np.clip(left + offset - 1, 0, source - 1)), share)
    return matrix
