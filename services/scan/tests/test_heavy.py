"""What needs the models or minutes. Not in scan:check: `uv run pytest -m pesada`."""

import numpy as np
import pytest

from office_scan import depth, depth_net
from office_scan.models import model_file

pytestmark = pytest.mark.pesada

# What the authors' own code gives in PyTorch for the picture and the cameras of the test below, at
# rows 0, 45, 90 and 135 and columns 0, 83, 166 and 249.
FROM_THE_AUTHORS = {
    "depth-anything/DA3-SMALL": [
        [0.98076, 0.96376, 0.9418, 0.91628],
        [0.93791, 0.93805, 0.91421, 0.87781],
        [0.91267, 0.90831, 0.89223, 0.86587],
        [0.87449, 0.87552, 0.85971, 0.84677],
    ],
    "depth-anything/DA3-BASE": [
        [0.94124, 0.93355, 0.91781, 0.90582],
        [0.93974, 0.93136, 0.91844, 0.9026],
        [0.93531, 0.92417, 0.90982, 0.89015],
        [0.91878, 0.91805, 0.89792, 0.87843],
    ],
}


@pytest.mark.parametrize("name", FROM_THE_AUTHORS)
def test_the_network_is_the_one_of_the_authors(name: str) -> None:
    import openvino as ov

    rows, cols, views = 10, 18, 2
    height, width = rows * depth_net.PATCH, cols * depth_net.PATCH
    y, x = np.mgrid[:height, :width].astype(np.float32)
    image = [
        [np.sin(x / (17 + 3 * c) + v) * np.cos(y / (23 - 4 * c) - v) for c in range(3)]
        for v in range(views)
    ]
    poses = np.tile(np.eye(4), (views, 1, 1))
    sine, cosine = np.sin(0.2), np.cos(0.2)
    poses[1, :3, :3] = [[cosine, 0, sine], [0, 1, 0], [-sine, 0, cosine]]
    poses[1, :3, 3] = (0.5, 0.1, -0.2)
    lenses = np.full((views, 2), 0.8 * width)
    camera, _ = depth_net.encode_cameras(poses, lenses, (width, height))
    weights = depth_net.Weights(model_file(name, "model.safetensors"))
    network = ov.Core().compile_model(depth_net.build(weights, views, rows, cols), "CPU")
    result = network({"image": np.array(image, np.float32), "camera": camera})["depth"]
    assert np.allclose(result[0, ::45, ::83], FROM_THE_AUTHORS[name], atol=2e-4)


def test_the_depth_of_a_group_comes_out_with_the_size_of_the_frames() -> None:
    network = depth.Network()
    gray = np.full((depth.HEIGHT, depth.WIDTH, 3), 120, np.uint8)
    poses = [np.eye(4) for _ in range(network.views)]
    for number, pose in enumerate(poses):
        pose[0, 3] = 0.3 * number
    some = [depth.View(f"{number}", pose, np.zeros((0, 3))) for number, pose in enumerate(poses)]
    maps, trust = network.look([gray] * network.views, some, 400.0)
    assert maps.shape == trust.shape == (network.views, depth.HEIGHT, depth.WIDTH)
    assert np.isfinite(maps).all() and maps.min() > 0
