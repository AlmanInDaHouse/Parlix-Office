"""Draws the synthetic office as a phone would see it, and what each pixel really is.

Everything is a rectangle, drawn with OpenGL 3.3, which works without a window and without a
dedicated graphics card.
"""

import zlib
from dataclasses import dataclass
from pathlib import Path

import moderngl
import numpy as np

from office_scan.synthetic.scene import Scene
from office_scan.synthetic.textures import LAYERS, STEPS, paint_all, telling

LIGHTMAP = 2048
TEXEL = 0.07
NEAR, FAR = 0.05, 200.0

_SHARED = """
#version 330
const float NEAR = 0.05, FAR = 200.0;
vec4 project(vec3 point, mat3 to_camera, vec3 eye, vec4 lens, vec2 size) {
    // OpenCV camera: x right, y down, z forward. The first row of the image is the first one read.
    vec3 p = to_camera * (point - eye);
    vec2 ndc = 2.0 * (lens.xy * p.xy + lens.zw * p.z) / size - p.z;
    return vec4(ndc, (FAR + NEAR) / (FAR - NEAR) * p.z - 2.0 * FAR * NEAR / (FAR - NEAR), p.z);
}
"""
_SURFACE_VERTEX = (
    _SHARED
    + """
in vec3 corner, right, down;
in vec4 paint;    // layer, metres per copy, glow, private
in vec3 tint;
in vec4 patch_;   // where its light is kept
in vec2 steps;
uniform mat3 to_camera; uniform vec3 eye; uniform vec4 lens; uniform vec2 size;
out vec2 uv, light_uv; out vec3 color, world;
flat out vec4 what; flat out vec2 move; flat out float seed;
void main() {
    vec2 at = vec2(gl_VertexID % 2, gl_VertexID / 2);
    world = corner + right * at.x + down * at.y;
    uv = paint.y > 0.0 ? at * vec2(length(right), length(down)) / paint.y : at;
    light_uv = (patch_.xy + 0.5 + at * (patch_.zw - 1.0)) / LIGHTMAP;
    color = tint; what = paint; move = steps; seed = float(gl_InstanceID);
    gl_Position = project(world, to_camera, eye, lens, size);
}
""".replace("LIGHTMAP", f"{LIGHTMAP}.0")
)
_SURFACE_FRAGMENT = """
#version 330
in vec2 uv, light_uv; in vec3 color, world;
flat in vec4 what; flat in vec2 move; flat in float seed;
uniform sampler2DArray textures; uniform sampler2D lightmap;
out vec4 result;
vec3 dice(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
}
void main() {
    vec2 at = uv;
    if (what.y > 0.0) {
        vec3 random = dice(vec3(floor(uv), seed));
        vec2 jump = vec2(move.x > 0.0 ? floor(random.x * move.x) / move.x : random.x,
                         move.y > 0.0 ? floor(random.y * move.y) / move.y : random.y);
        if (move == vec2(1.0)) at = mix(at, -at, step(0.5, random.xy));
        at += jump;
    }
    vec3 albedo = textureGrad(textures, vec3(at, what.x), dFdx(uv), dFdy(uv)).rgb;
    albedo = pow(albedo, vec3(2.2)) * color;
    vec3 light = what.z > 0.0 ? vec3(what.z) : texture(lightmap, light_uv).rgb;
    result = vec4(albedo * light, 1.0);
}
"""
_TRUTH_FRAGMENT = """
#version 330
in vec2 uv, light_uv; in vec3 color, world;
flat in vec4 what; flat in vec2 move; flat in float seed;
uniform mat3 to_camera; uniform vec3 eye; uniform sampler2DArray telling;
out vec4 result;
void main() {
    float tells = texture(telling, vec3(uv, what.x)).r;
    result = vec4((to_camera * (world - eye)).z, tells > 0.5 ? what.w : 0.0, seed, 1.0);
}
"""
_GLASS_VERTEX = (
    _SHARED
    + """
in vec3 corner, right, down;
uniform mat3 to_camera; uniform vec3 eye; uniform vec4 lens; uniform vec2 size;
out vec3 world, normal;
void main() {
    vec2 at = vec2(gl_VertexID % 2, gl_VertexID / 2);
    world = corner + right * at.x + down * at.y;
    normal = normalize(cross(right, down));
    gl_Position = project(world, to_camera, eye, lens, size);
}
"""
)
_GLASS_FRAGMENT = """
#version 330
in vec3 world, normal;
uniform vec3 eye;
out vec4 result;
void main() {
    float facing = abs(dot(normalize(world - eye), normal));
    float mirror = 0.05 + 0.6 * pow(1.0 - facing, 4.0);
    result = vec4(vec3(0.42, 0.45, 0.47) * mirror, mirror);
}
"""
# One texel of the light map: lights that reach it, with their shadows, plus the light of the room.
_BAKE_VERTEX = """
#version 330
in vec3 corner, right, down; in vec4 patch_;
out vec2 at; flat out vec3 origin, along, below; flat out vec2 cells;
void main() {
    vec2 unit = vec2(gl_VertexID % 2, gl_VertexID / 2);
    at = unit * patch_.zw; cells = patch_.zw;
    origin = corner; along = right; below = down;
    gl_Position = vec4((patch_.xy + at) / LIGHTMAP * 2.0 - 1.0, 0.0, 1.0);
}
""".replace("LIGHTMAP", f"{LIGHTMAP}.0")
_BAKE_FRAGMENT = """
#version 330
in vec2 at; flat in vec3 origin, along, below; flat in vec2 cells;
uniform sampler2D solids, lights; uniform int solid_count, light_count;
out vec4 result;
bool blocked(vec3 from, vec3 way, float reach) {
    for (int i = 0; i < solid_count; i++) {
        vec4 a = texelFetch(solids, ivec2(0, i), 0), b = texelFetch(solids, ivec2(1, i), 0);
        vec3 p = from - a.xyz, d = way;
        p.xz = vec2(a.w * p.x - b.w * p.z, b.w * p.x + a.w * p.z);
        d.xz = vec2(a.w * d.x - b.w * d.z, b.w * d.x + a.w * d.z);
        vec3 inverse = 1.0 / (d + vec3(1e-7));
        vec3 t0 = (-b.xyz - p) * inverse, t1 = (b.xyz - p) * inverse;
        vec3 low = min(t0, t1), high = max(t0, t1);
        float enter = max(max(low.x, low.y), low.z), leave = min(min(high.x, high.y), high.z);
        if (leave > max(enter, 0.0) && enter < reach) return true;
    }
    return false;
}
void main() {
    vec2 unit = clamp((floor(at) ) / max(cells - 1.0, 1.0), 0.0, 1.0);
    vec3 normal = normalize(cross(below, along));
    vec3 point = origin + along * unit.x + below * unit.y + normal * 0.006;
    if (blocked(point, normal, 0.004)) { result = vec4(0.0); return; }
    vec3 sum = vec3(0.0);
    for (int i = 0; i < light_count; i++) {
        vec4 o = texelFetch(lights, ivec2(0, i), 0);
        vec3 u = texelFetch(lights, ivec2(1, i), 0).xyz, v = texelFetch(lights, ivec2(2, i), 0).xyz;
        vec3 facing = cross(u, v);
        float area = length(facing);
        if (distance(o.xyz + 0.5 * (u + v), point) > 9.0) continue;
        float part = 0.0;
        for (int k = 0; k < 12; k++) {
            vec2 s = (vec2(k % 4, k / 4) + 0.5) / vec2(4.0, 3.0);
            vec3 way = o.xyz + u * s.x + v * s.y - point;
            float far = length(way);
            way /= far;
            float cosines = max(dot(way, normal), 0.0) * abs(dot(way, facing) / area);
            if (cosines > 0.0 && !blocked(point, way, far - 0.05)) part += cosines / (far * far);
        }
        sum += o.w * area * part / 12.0 / 3.1416;
    }
    // The light that has bounced: the same all over the room, less in the corners.
    vec3 side = normalize(abs(normal.y) > 0.9 ? vec3(1, 0, 0) : vec3(0, 1, 0));
    vec3 across = normalize(cross(normal, side)), up = cross(across, normal);
    float open = 0.0;
    for (int k = 0; k < 32; k++) {
        float turn = 2.39996 * float(k), r = sqrt((float(k) + 0.5) / 32.0);
        vec3 way = across * r * cos(turn) + up * r * sin(turn) + normal * sqrt(1.0 - r * r);
        if (!blocked(point, way, 1.6)) open += 1.0 / 32.0;
    }
    result = vec4(sum * vec3(1.0, 0.985, 0.95) + 0.42 * (0.25 + 0.75 * open), 1.0);
}
"""
_FULL_VERTEX = """
#version 330
out vec2 uv;
void main() {
    uv = vec2(gl_VertexID % 2, gl_VertexID / 2);
    gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}
"""
# The lens and the sensor: distortion, softness, vignette, tone curve and noise.
_SENSOR_FRAGMENT = """
#version 330
in vec2 uv;
uniform sampler2D light; uniform vec2 size, canvas; uniform vec4 lens; uniform vec2 radial;
uniform vec2 canvas_middle; uniform float exposure, copies, noise; uniform int frame;
out vec3 result;
uvec3 scramble(uvec3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    return v;
}
vec3 bell(uvec3 key) {
    vec3 a = vec3(scramble(key)) / 4294967295.0, b = vec3(scramble(key + 77u)) / 4294967295.0;
    return sqrt(-2.0 * log(a + 1e-9)) * cos(6.28318 * b);
}
void main() {
    vec2 seen = (uv * size - lens.zw) / lens.xy, straight = seen;
    for (int i = 0; i < 5; i++) {
        float r2 = dot(straight, straight);
        straight = seen / (1.0 + radial.x * r2 + radial.y * r2 * r2);
    }
    vec2 at = (straight * lens.xy + canvas_middle) / canvas, pixel = 1.0 / canvas;
    vec3 sum = texture(light, at).rgb * 0.4;
    for (int i = 0; i < 4; i++) {
        vec2 way = vec2(i % 2 == 0 ? 0.9 : -0.9, i / 2 == 0 ? 0.9 : -0.9);
        sum += texture(light, at + way * pixel).rgb * 0.15;
    }
    vec3 raw = sum / copies * exposure * (1.0 - 0.22 * dot(seen, seen));
    raw += bell(uvec3(gl_FragCoord.xy, frame)) * noise * sqrt(raw * 0.0011 + 0.000004);
    raw = max(raw, 0.0);
    // Highlights roll off instead of clipping, like in any phone.
    vec3 curve = raw * (1.0 + raw * 0.18) / (1.0 + raw);
    result = pow(clamp(curve * 1.25, 0.0, 1.0), vec3(1.0 / 2.2));
}
"""


@dataclass(frozen=True)
class Lens:
    """Focal length and centre in pixels, and how much it bends straight lines."""

    width: int = 1920
    height: int = 1080
    focal: float = 1552.0
    center_x: float = 966.0
    center_y: float = 535.0
    k1: float = 0.024
    k2: float = -0.031

    def scaled(self, factor: float) -> "Lens":
        return Lens(
            round(self.width * factor),
            round(self.height * factor),
            self.focal * factor,
            self.center_x * factor,
            self.center_y * factor,
            self.k1,
            self.k2,
        )


@dataclass(frozen=True)
class Shot:
    """How a frame is exposed: the time each row is open and how late the last row is."""

    exposure: float = 1 / 100
    readout: float = 0.012
    copies: int = 4
    bands: int = 5
    noise: float = 1.0


class Renderer:
    """Keep one for the whole video: painting the textures and the light takes a while."""

    def __init__(self, scene: Scene, lens: Lens, cache: Path | None = None) -> None:
        self.ctx = moderngl.create_context(standalone=True, require=330)
        self.lens = lens
        # The lens bends the image, so a little more than what is seen has to be drawn.
        self.canvas = (round(lens.width * 1.04), round(lens.height * 1.04))
        margin = [
            (big - small) / 2
            for big, small in zip(self.canvas, (lens.width, lens.height), strict=False)
        ]
        self.middle = (lens.center_x + margin[0], lens.center_y + margin[1])
        self.count = len(scene.corners)
        self._upload(scene)
        self._programs()
        self._targets()
        self._light(scene, cache)

    def _upload(self, scene: Scene) -> None:
        corners = np.array(scene.corners, np.float32)
        paint = np.array(
            [(LAYERS[look.texture], look.repeat, look.glow, look.private) for look in scene.looks],
            np.float32,
        )
        tint = np.array([look.tint for look in scene.looks], np.float32)
        steps = np.array([STEPS.get(look.texture, (0, 0)) for look in scene.looks], np.float32)
        self.patches = pack(corners, scene.outdoors)
        rows = np.concatenate(
            [corners.reshape(-1, 9), paint, tint, self.patches.astype(np.float32), steps], axis=1
        )
        self.surfaces = self.ctx.buffer(rows.astype(np.float32).tobytes())
        glass = np.array(scene.glass, np.float32).reshape(-1, 9)
        self.panes, self.pane_count = self.ctx.buffer(glass.tobytes()), len(glass)
        layers = paint_all()
        shape = (layers.shape[2], layers.shape[1], layers.shape[0])
        self.textures = self.ctx.texture_array(shape, 3, layers.tobytes())
        self.textures.build_mipmaps()
        self.textures.anisotropy = 8.0
        self.telling = self.ctx.texture_array(shape, 1, telling(layers).tobytes())

    def _programs(self) -> None:
        def surface(fragment: str) -> tuple[moderngl.Program, moderngl.VertexArray]:
            program = self.ctx.program(vertex_shader=_SURFACE_VERTEX, fragment_shader=fragment)
            names = ("corner", "right", "down", "paint", "tint", "patch_", "steps")
            sizes = ("3f", "3f", "3f", "4f", "3f", "4f", "2f")
            used = [(n, s) for n, s in zip(names, sizes, strict=False) if n in program]
            layout = " ".join(
                s if n in program else f"{int(s[0]) * 4}x"
                for n, s in zip(names, sizes, strict=False)
            )
            content = [(self.surfaces, layout + "/i", *(n for n, _ in used))]
            return program, self.ctx.vertex_array(program, content)

        self.color, self.color_array = surface(_SURFACE_FRAGMENT)
        self.truth, self.truth_array = surface(_TRUTH_FRAGMENT)
        self.glass = self.ctx.program(vertex_shader=_GLASS_VERTEX, fragment_shader=_GLASS_FRAGMENT)
        self.glass_array = self.ctx.vertex_array(
            self.glass, [(self.panes, "3f 3f 3f/i", "corner", "right", "down")]
        )
        self.sensor = self.ctx.program(vertex_shader=_FULL_VERTEX, fragment_shader=_SENSOR_FRAGMENT)
        self.sensor_array = self.ctx.vertex_array(self.sensor, [])

    def _targets(self) -> None:
        self.light = self.ctx.texture(self.canvas, 4, dtype="f2")
        self.light_target = self.ctx.framebuffer(
            [self.light], self.ctx.depth_renderbuffer(self.canvas)
        )
        self.total = self.ctx.texture(self.canvas, 4, dtype="f2")
        self.total_target = self.ctx.framebuffer([self.total])
        size = (self.lens.width, self.lens.height)
        self.picture_target = self.ctx.framebuffer([self.ctx.renderbuffer(size, 3)])
        self.truth_target = self.ctx.framebuffer(
            [self.ctx.renderbuffer(size, 4, dtype="f4")], self.ctx.depth_renderbuffer(size)
        )
        self.copy = self.ctx.program(
            vertex_shader=_FULL_VERTEX,
            fragment_shader="""
            #version 330
            in vec2 uv; uniform sampler2D light; out vec4 result;
            void main() { result = texelFetch(light, ivec2(gl_FragCoord.xy), 0); }""",
        )
        self.copy_array = self.ctx.vertex_array(self.copy, [])

    def _light(self, scene: Scene, cache: Path | None) -> None:
        """The light does not change during the video: it is painted once and kept in `cache`."""
        solids = np.array(scene.solids, np.float32).reshape(-1, 2, 4)
        lights = np.array(
            [[[*quad[0], power], [*quad[1], 0], [*quad[2], 0]] for quad, power in scene.lights],
            np.float32,
        )
        key = zlib.crc32(b"".join((self.surfaces.read(), solids.tobytes(), lights.tobytes())))
        if cache and cache.exists():
            with np.load(cache) as saved:
                texels = saved["texels"] if saved["key"] == key else None
        else:
            texels = None
        if texels is None:
            texels = spread(self._bake(solids, lights)).astype(np.float16)
            if cache:
                np.savez_compressed(cache, key=key, texels=texels)
        self.lightmap = self.ctx.texture((LIGHTMAP, LIGHTMAP), 4, texels.tobytes(), dtype="f2")
        self.lightmap.repeat_x = self.lightmap.repeat_y = False

    def _bake(self, solids: np.ndarray, lights: np.ndarray) -> np.ndarray:
        """In short turns: Windows resets a card that is busy too long."""
        ctx = self.ctx
        program = ctx.program(vertex_shader=_BAKE_VERTEX, fragment_shader=_BAKE_FRAGMENT)
        solid_map = ctx.texture((2, len(solids)), 4, solids.tobytes(), dtype="f4")
        light_map = ctx.texture((3, len(lights)), 4, lights.tobytes(), dtype="f4")
        program["solids"], program["lights"] = 0, 1
        program["solid_count"], program["light_count"] = len(solids), len(lights)
        layout = "3f 3f 3f 28x 4f 8x/i"
        array = ctx.vertex_array(
            program, [(self.surfaces, layout, "corner", "right", "down", "patch_")]
        )
        baked = ctx.texture((LIGHTMAP, LIGHTMAP), 4, dtype="f4")
        target = ctx.framebuffer([baked])
        target.use()
        target.clear()
        solid_map.use(0)
        light_map.use(1)
        ctx.disable(moderngl.DEPTH_TEST | moderngl.BLEND)
        # Bands of a few thousand texels; a big floor is cut in several.
        for x, y, w, h in turns(self.patches):
            target.scissor = (x, y, w, h)
            array.render(moderngl.TRIANGLE_STRIP, vertices=4, instances=self.count)
            ctx.finish()
        target.scissor = None
        texels = np.frombuffer(baked.read(), np.float32).reshape(LIGHTMAP, LIGHTMAP, 4)
        for thing in (array, target, baked, solid_map, light_map, program):
            thing.release()
        return texels

    def _look(self, program: moderngl.Program, pose: np.ndarray, middle, size) -> None:
        """`pose` is camera to world, 3×4, with OpenCV axes."""
        if "to_camera" in program:
            # GLSL reads matrices by columns: the rotation goes in as it is and arrives transposed.
            program["to_camera"].write(pose[:, :3].astype(np.float32).tobytes())
        program["eye"] = tuple(pose[:, 3].astype(float))
        program["lens"] = (self.lens.focal, self.lens.focal, *middle)
        program["size"] = size

    def frame(self, poses, time: float, shot: Shot, exposure: float, number: int) -> np.ndarray:
        """The picture at `time`, RGB. `poses(times)` gives where the camera was at each moment."""
        ctx = self.ctx
        width, height = self.canvas
        self.total_target.use()
        self.total_target.clear()
        dice = np.random.default_rng(number)
        for copy in range(shot.copies):
            when = time + shot.exposure * ((copy + 0.5) / shot.copies - 0.5)
            nudge = np.array(self.middle) + dice.uniform(-0.5, 0.5, 2)
            shift = (copy + 0.5) / shot.copies / shot.bands
            edges = np.clip(np.arange(shot.bands + 2) / shot.bands - shift, 0, 1)
            middles = (edges[1:] + edges[:-1]) / 2
            bands = poses(when + shot.readout * (middles - 0.5))
            self.light_target.use()
            self.light_target.clear(depth=1.0)
            for low, high, pose in zip(edges[:-1], edges[1:], bands, strict=True):
                first, last = round(low * height), round(high * height)
                if last > first:
                    self.light_target.scissor = (0, first, width, last - first)
                    self._draw(pose, nudge)
            self.light_target.scissor = None
            self.total_target.use()
            ctx.disable(moderngl.DEPTH_TEST)
            ctx.enable(moderngl.BLEND)
            ctx.blend_func = moderngl.ONE, moderngl.ONE
            self.light.use(0)
            self.copy_array.render(moderngl.TRIANGLE_STRIP, vertices=4)
            ctx.disable(moderngl.BLEND)
        self.picture_target.use()
        self.total.use(0)
        sensor = self.sensor
        sensor["size"], sensor["canvas"] = (self.lens.width, self.lens.height), self.canvas
        sensor["lens"] = (self.lens.focal, self.lens.focal, self.lens.center_x, self.lens.center_y)
        sensor["radial"], sensor["canvas_middle"] = (self.lens.k1, self.lens.k2), self.middle
        sensor["exposure"], sensor["copies"] = exposure, float(shot.copies)
        sensor["noise"], sensor["frame"] = shot.noise, number
        self.sensor_array.render(moderngl.TRIANGLE_STRIP, vertices=4)
        raw = self.picture_target.read(components=3, alignment=1)
        return np.frombuffer(raw, np.uint8).reshape(self.lens.height, self.lens.width, 3)

    def _draw(self, pose: np.ndarray, middle: np.ndarray) -> None:
        ctx = self.ctx
        ctx.enable(moderngl.DEPTH_TEST)
        self.textures.use(0)
        self.lightmap.use(1)
        self.color["textures"], self.color["lightmap"] = 0, 1
        size = tuple(float(value) for value in self.canvas)
        self._look(self.color, pose, middle, size)
        self.color_array.render(moderngl.TRIANGLE_STRIP, vertices=4, instances=self.count)
        if self.pane_count:
            self.light_target.depth_mask = False
            ctx.enable(moderngl.BLEND)
            ctx.blend_func = moderngl.ONE, moderngl.ONE_MINUS_SRC_ALPHA
            self._look(self.glass, pose, middle, size)
            self.glass_array.render(moderngl.TRIANGLE_STRIP, vertices=4, instances=self.pane_count)
            ctx.disable(moderngl.BLEND)
            self.light_target.depth_mask = True

    def answer(self, pose: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        """Depth in metres, private kind and surface number of each pixel, without distortion.

        The kind is only given where there is something to read or a head: not on the margins.
        """
        self.truth_target.use()
        self.truth_target.clear(depth=1.0)
        self.ctx.enable(moderngl.DEPTH_TEST)
        size = (float(self.lens.width), float(self.lens.height))
        self.telling.use(0)
        self.truth["telling"] = 0
        self._look(self.truth, pose, (self.lens.center_x, self.lens.center_y), size)
        self.truth_array.render(moderngl.TRIANGLE_STRIP, vertices=4, instances=self.count)
        raw = np.frombuffer(self.truth_target.read(components=4, dtype="f4"), np.float32)
        pixels = raw.reshape(self.lens.height, self.lens.width, 4)
        return pixels[..., 0], pixels[..., 1].astype(np.uint8), pixels[..., 2].astype(np.int32)

    def close(self) -> None:
        self.ctx.release()


def pack(corners: np.ndarray, outdoors: int) -> np.ndarray:
    """A place in the light map for each rectangle, [n, 4]: x, y, width and height in texels."""
    sizes = np.linalg.norm(corners[:, 1:], axis=2) / TEXEL
    cells = np.clip(np.ceil(sizes).astype(int) + 1, 2, 250)
    cells[outdoors:] = 2
    patches = np.zeros((len(corners), 4), int)
    x = y = shelf = 0
    for index in np.argsort(-cells[:, 1], kind="stable"):
        w, h = cells[index]
        if x + w + 2 > LIGHTMAP:
            x, y, shelf = 0, y + shelf, 0
        shelf = max(shelf, h + 2)
        patches[index] = (x + 1, y + 1, w, h)
        x += w + 2
    if y + shelf > LIGHTMAP:
        raise ValueError("La oficina no cabe en el mapa de luces")
    return patches


def turns(patches: np.ndarray, side: int = 64) -> list[tuple[int, int, int, int]]:
    """Squares of the light map with something to paint."""
    taken = np.zeros((LIGHTMAP // side + 1, LIGHTMAP // side + 1), bool)
    for x, y, w, h in patches:
        taken[y // side : (y + h) // side + 1, x // side : (x + w) // side + 1] = True
    return [(int(col) * side, int(row) * side, side, side) for row, col in np.argwhere(taken)]


def spread(texels: np.ndarray, rounds: int = 6) -> np.ndarray:
    """Fills the texels that are inside of something with the light next to them."""
    color, known = texels[..., :3].copy(), texels[..., 3] > 0
    for _ in range(rounds):
        total, count = np.zeros_like(color), np.zeros(known.shape, np.float32)
        for axis in (0, 1):
            for step in (-1, 1):
                near = np.roll(known, step, axis)
                total += np.roll(color, step, axis) * near[..., None]
                count += near
        fill = ~known & (count > 0)
        color[fill] = total[fill] / count[fill][:, None]
        known |= fill
    color[~known] = 0.4
    return np.concatenate([color, np.ones((*known.shape, 1), np.float32)], axis=2)
