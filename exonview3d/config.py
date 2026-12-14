"""Locations and environment-variable configuration."""

import os
import sys
from pathlib import Path

ENV_DATA_DIR = "EXONVIEW3D_DATA_DIR"
ENV_CACHE_DIR = "EXONVIEW3D_CACHE_DIR"      # older name, still honoured
ENV_CA_BUNDLE = "EXONVIEW3D_CA_BUNDLE"


def default_data_dir():
    """./exonview3d_data in the folder the program is run from."""

    override = os.environ.get(ENV_DATA_DIR) or os.environ.get(ENV_CACHE_DIR)
    if override:
        return Path(override).expanduser()

    return Path.cwd() / "exonview3d_data"


default_cache_dir = default_data_dir      # name used by version 0.2 / 0.3 code


def resolve_ca_bundle(explicit=None):
    """Return a CA bundle path from the argument or the environment."""

    value = explicit or os.environ.get(ENV_CA_BUNDLE)

    if not value:
        return None

    path = Path(value).expanduser()

    if not path.is_file():
        from .errors import InvalidInput

        raise InvalidInput(f"CA certificate bundle not found: {path}")

    return str(path)
