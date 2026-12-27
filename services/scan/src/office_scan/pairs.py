"""Which frames are worth comparing, and which comparisons to believe."""

from collections import defaultdict
from collections.abc import Callable, Hashable, Iterable, Iterator, Mapping, Sequence

import cv2
import numpy as np

FOLLOWING, LOOKALIKES = 8, 6
WORDS = 64
# In degrees: how far the way through a third frame may be from the direct one. And how many of
# those ways have to agree: in number, and as a part of all that there are, for frames that follow
# each other and for frames far apart in time.
AGREES, WAYS, SHARE, FAR_SHARE = 3, 2, 0.3, 0.5


def neighbours(count: int, following: int = FOLLOWING) -> list[tuple[int, int]]:
    return [(a, b) for a in range(count) for b in range(a + 1, min(a + 1 + following, count))]


def summaries(details: Callable[[], Iterable[np.ndarray]], seed: int = 0) -> np.ndarray:
    """One vector per frame that says what kind of details it has (VLAD).

    The vocabulary comes from the video itself, instead of downloading one learnt somewhere else.
    `details` goes through the frames, and is called twice: all at once they take half a giga.
    """
    rng = np.random.default_rng(seed)
    some = [one[rng.permutation(len(one))[:80]] for one in details() if len(one)]
    if not some:  # the lens was covered, or it was dark
        return np.zeros((sum(1 for _ in details()), 1), np.float32)
    sample = np.concatenate(some).astype(np.float32)
    words = min(WORDS, len(sample))
    stop = (cv2.TERM_CRITERIA_MAX_ITER, 12, 0)
    cv2.setRNGSeed(seed)
    _, _, centers = cv2.kmeans(sample, words, None, stop, 1, cv2.KMEANS_PP_CENTERS)
    result = []
    for one in details():
        result.append(np.zeros(words * sample.shape[1], np.float32))
        if not len(one):
            continue
        data = one.astype(np.float32)
        near = np.argmax(data @ centers.T - (centers**2).sum(axis=1) / 2, axis=1)
        total = np.zeros_like(centers)
        np.add.at(total, near, data - centers[near])
        flat = np.sign(total) * np.sqrt(np.abs(total))
        result[-1] = (flat / max(np.linalg.norm(flat), 1e-9)).reshape(-1)
    return np.array(result)


def lookalikes(
    vectors: np.ndarray, count: int = LOOKALIKES, apart: int = FOLLOWING
) -> list[tuple[int, int]]:
    """Pairs far apart in time that look the same: they close the laps."""
    alike = vectors @ vectors.T
    rows, cols = np.indices(alike.shape)
    alike[np.abs(rows - cols) <= apart] = -np.inf
    pairs = set()
    for here, scores in enumerate(alike):
        for there in np.argsort(-scores)[:count]:
            if np.isfinite(scores[there]):
                pairs.add((min(here, int(there)), max(here, int(there))))
    return sorted(pairs)


def confirmed(turns: Mapping[tuple[int, int], np.ndarray]) -> set[tuple[int, int]]:
    """The pairs whose turn is the same going through some other frame.

    `turns[a, b]` is from a to b, the earlier one first. A flat wall can be seen turned in two ways,
    and two desks that are alike, as the same one. The pair itself does not show it.
    """
    near: dict[int, dict[int, np.ndarray]] = defaultdict(dict)
    for (a, b), turn in turns.items():
        near[a][b], near[b][a] = turn, turn.T
    good, far = set(), {}
    for (a, b), turn in turns.items():
        thirds = np.array(list(near[a].keys() & near[b].keys()), int)
        around = np.array([near[c][b] @ near[a][c] for c in thirds]).reshape(-1, 3, 3)
        cosines = (np.einsum("nij,ij->n", around, turn) - 1) / 2
        agree = thirds[cosines > np.cos(np.radians(AGREES))]
        if b - a <= FOLLOWING and len(agree) >= max(WAYS, SHARE * len(thirds)):
            good.add((a, b))
        elif b - a > FOLLOWING and len(agree) >= max(WAYS, FAR_SHARE * len(thirds)):
            far[a, b] = agree.tolist()
    # Who comes back to a place sees it in several frames, both times. One frame alone that looks
    # like another place agrees with all those of that place.
    for visit in groups(_same_visit(far)):
        if all(len(set(frames)) >= WAYS for frames in zip(*visit, strict=True)):
            good |= visit
    return good


def _same_visit(far: Mapping[tuple[int, int], Sequence[int]]) -> Iterator[tuple]:
    """Two pairs that back each other and only change a frame for another one of the same moment."""
    for (a, b), agree in far.items():
        yield (a, b), (a, b)
        for third in agree:
            if abs(third - b) <= FOLLOWING and (a, third) in far:
                yield (a, b), (a, third)
            if abs(third - a) <= FOLLOWING and (third, b) in far:
                yield (a, b), (third, b)


def groups(ties: Iterable[tuple]) -> list[set]:
    """What is tied together, even in a chain, the biggest first. Alone: tied to itself."""
    head: dict = {}

    def find(one: Hashable) -> Hashable:
        head.setdefault(one, one)
        while head[one] != one:
            head[one] = head[head[one]]
            one = head[one]
        return one

    for one, other in ties:
        head[find(one)] = find(other)
    result = defaultdict(set)
    for one in head:
        result[find(one)].add(one)
    return sorted(result.values(), key=len, reverse=True)
