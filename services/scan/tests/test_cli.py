"""The orders that a person types, without doing the heavy part."""

import pytest

from office_scan import cli, models


def test_the_order_that_downloads_the_models_names_them_all(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    asked: list[str] = []
    monkeypatch.setattr(models, "fetch", asked.append)
    assert cli.main(["modelos"]) == 0
    ids = [entry["id"] for entry in models.lock_entries()]
    assert asked == ids
    shown = capsys.readouterr().out
    assert all(name in shown for name in ids)
