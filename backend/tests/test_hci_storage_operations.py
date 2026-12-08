"""Recovery expectations use synthetic binary sources, never company documents."""

import hashlib
import importlib.util
import tarfile
from pathlib import Path

import pytest

module_path = Path(__file__).resolve().parents[2] / "scripts" / "operations" / "hci_storage.py"
spec = importlib.util.spec_from_file_location("hci_storage_operations_fixture", module_path)
storage = importlib.util.module_from_spec(spec)
spec.loader.exec_module(storage)


def test_private_figure_backup_restores_exact_bytes_and_skips_incomplete_uploads(tmp_path):
    source = tmp_path / "private"
    figure = source / "company" / "instrument" / "figure.bin"
    figure.parent.mkdir(parents=True)
    expected = b"synthetic-source-figure\x00\xff"
    figure.write_bytes(expected)
    (figure.parent / "upload.pending").write_bytes(b"unfinished")
    archive_path = tmp_path / "hci-figures.tar.gz"
    summary = storage.archive_figures(source, archive_path)
    assert summary["file_count"] == 1 and summary["source_bytes"] == len(expected)
    assert summary["sha256"] == hashlib.sha256(archive_path.read_bytes()).hexdigest()
    with tarfile.open(archive_path, "r:gz") as archive:
        assert archive.getnames() == ["company/instrument/figure.bin"]
        recovered = tmp_path / "restored"
        archive.extractall(recovered, filter="data")
    assert (recovered / "company/instrument/figure.bin").read_bytes() == expected
    assert source.exists() and figure.read_bytes() == expected


def test_empty_hci_storage_has_a_valid_empty_archive(tmp_path):
    destination = tmp_path / "empty.tar.gz"
    assert storage.archive_figures(tmp_path / "not-created", destination)["file_count"] == 0
    with tarfile.open(destination) as archive:
        assert archive.getnames() == []


def test_private_backup_refuses_external_symlinks_when_platform_supports_them(tmp_path):
    private = tmp_path / "private"
    private.mkdir()
    external = tmp_path / "outside"
    external.write_text("synthetic external content")
    link = private / "link.bin"
    try:
        link.symlink_to(external)
    except OSError:
        # Windows commonly denies symlink creation. Exercise the same refusal
        # path via a controlled Path result, without claiming native coverage.
        from unittest.mock import patch

        with patch.object(Path, "is_symlink", return_value=True):
            with pytest.raises(ValueError, match="symbolic link"):
                storage.archive_figures(private, tmp_path / "blocked.tar.gz")
    else:
        with pytest.raises(ValueError, match="unsupported link"):
            storage.archive_figures(private, tmp_path / "blocked.tar.gz")
    assert external.read_text() == "synthetic external content"
