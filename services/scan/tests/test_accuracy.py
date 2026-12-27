"""The ruler. Each thing that can go wrong in a plan has to show up in its number."""

import dataclasses

import pytest

from office_scan.accuracy import Line, compare, true_lines, turned

# Two rooms side by side, 8 × 5 m, with a door in the wall between them. In tiles of 0.5 m.
PLAN = {
    "floors": [
        {
            "rooms": [
                {"id": "a", "rects": [{"x": 0, "z": 0, "w": 9, "d": 10}]},
                {"id": "b", "rects": [{"x": 9, "z": 0, "w": 7, "d": 10}]},
            ],
            "walls": [
                {"id": "n", "a": {"x": 0, "z": 0}, "b": {"x": 16, "z": 0}, "material": "plaster"},
                {"id": "s", "a": {"x": 16, "z": 10}, "b": {"x": 0, "z": 10}, "material": "plaster"},
                {"id": "w", "a": {"x": 0, "z": 0}, "b": {"x": 0, "z": 10}, "material": "plaster"},
                {"id": "e", "a": {"x": 16, "z": 0}, "b": {"x": 16, "z": 10}, "material": "plaster"},
                {
                    "id": "m",
                    "a": {"x": 9, "z": 10},
                    "b": {"x": 9, "z": 0},
                    "material": "plaster",
                    "openings": [{"kind": "door", "offsetMeters": 1.0, "widthMeters": 1.0}],
                },
            ],
        }
    ]
}
for wall in PLAN["floors"][0]["walls"]:
    wall.setdefault("openings", [])
TOTAL = 8 + 8 + 5 + 5 + 4


def perfect() -> list[Line]:
    return true_lines(PLAN)


def moved(lines: list[Line], x: float = 0, z: float = 0) -> list[Line]:
    shift = {"x": (z, x), "z": (x, z)}
    return [
        dataclasses.replace(
            line,
            at=line.at + shift[line.along][0],
            start=line.start + shift[line.along][1],
            end=line.end + shift[line.along][1],
        )
        for line in lines
    ]


def test_the_hole_of_a_door_is_not_wall() -> None:
    assert sum(line.length for line in perfect()) == pytest.approx(TOTAL)
    middle = sorted((line.start, line.end) for line in perfect() if line.name == "m")
    assert middle == [pytest.approx((0, 3)), pytest.approx((4, 5))]  # a is at the far end


@pytest.mark.parametrize("quarters", [0, 1, 2, 3])
def test_where_the_plan_is_and_which_way_it_faces_do_not_matter(quarters: int) -> None:
    found = compare(moved(turned(perfect(), quarters), 3.3, -7.1), PLAN)
    assert found.recall == pytest.approx(1) and found.precision == pytest.approx(1)
    assert found.median_error == pytest.approx(0, abs=1e-6)


def test_a_wall_out_of_place_counts_only_within_25_cm() -> None:
    near = [dataclasses.replace(o, at=o.at + 0.2 * (o.name == "m")) for o in perfect()]
    far = [dataclasses.replace(o, at=o.at + 0.4 * (o.name == "m")) for o in perfect()]
    assert compare(near, PLAN).recall == pytest.approx(1)
    assert compare(far, PLAN).recall == pytest.approx((TOTAL - 4) / TOTAL, abs=0.01)
    assert compare(far, PLAN).precision == pytest.approx((TOTAL - 4) / TOTAL, abs=0.01)


def test_a_missing_wall_is_missed_by_its_length() -> None:
    found = compare([line for line in perfect() if line.name != "m"], PLAN)
    assert found.recall == pytest.approx((TOTAL - 4) / TOTAL, abs=0.02)
    assert found.precision == pytest.approx(1)


def test_invented_walls_lower_the_precision_and_not_the_recall() -> None:
    found = compare([*perfect(), Line("x", 2.5, 0, 6)], PLAN)
    assert found.recall == pytest.approx(1)
    assert found.precision == pytest.approx(TOTAL / (TOTAL + 6), abs=0.01)


def test_a_wrong_scale_is_not_forgiven() -> None:
    big = [
        dataclasses.replace(o, at=o.at * 1.1, start=o.start * 1.1, end=o.end * 1.1)
        for o in perfect()
    ]
    assert compare(big, PLAN).recall < 0.75


def test_rooms_where_nobody_went_do_not_count() -> None:
    only_a = [line for line in perfect() if line.name in "wm"] + [
        Line("x", 0, 0, 4.5),
        Line("x", 5, 0, 4.5),
    ]
    assert compare(only_a, PLAN).recall < 0.8
    assert compare(only_a, PLAN, visited={"a"}).recall == pytest.approx(1)


def test_an_empty_plan_finds_nothing() -> None:
    found = compare([], PLAN)
    assert (found.recall, found.precision) == (0, 0)


def test_each_kind_of_wall_has_its_own_number() -> None:
    kinds = {"n": "lisa", "s": "lisa", "w": "con detalle", "e": "con detalle", "m": "cristal"}
    found = compare([line for line in perfect() if line.name != "m"], PLAN, kinds=kinds)
    assert found.by_kind["cristal"].recall == pytest.approx(0, abs=0.1)
    assert found.by_kind["lisa"].recall == pytest.approx(1)
    assert found.by_kind["lisa"].meters == pytest.approx(16, abs=0.1)
