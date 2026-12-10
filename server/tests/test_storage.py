import pytest

from structure_service.storage import (
    InvalidKey,
    check_key,
    read_structure,
    structure_path,
    write_structure,
)

KEY = "LFQSCWFLJHTTHZ-UHFFFAOYSA-N"


def test_a_key_must_be_an_inchikey():
    assert check_key(KEY) == KEY
    for bad in ["", "../../etc/passwd", "lfqscwfljhtthz-uhfffayn", "LFQSCWFLJHTTHZ"]:
        with pytest.raises(InvalidKey):
            check_key(bad)


def test_structure_path_stays_inside_its_directory(tmp_path):
    assert structure_path(tmp_path, KEY) == tmp_path / f"{KEY}.pdb"


def test_write_then_read_round_trips(tmp_path):
    pdb = b"ATOM      1  N   TYR A   1      0.000   0.000   0.000\n"
    assert read_structure(tmp_path, KEY) is None
    write_structure(tmp_path, KEY, pdb)
    assert read_structure(tmp_path, KEY) == pdb


def test_an_empty_file_is_a_miss(tmp_path):
    write_structure(tmp_path, KEY, b"")
    assert read_structure(tmp_path, KEY) is None


def test_a_bad_key_is_refused_before_any_io(tmp_path):
    with pytest.raises(InvalidKey):
        read_structure(tmp_path, "not-a-key")
