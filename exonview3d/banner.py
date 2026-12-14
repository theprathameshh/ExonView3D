"""Terminal banner built from the ExonView3D logo."""

import os
import sys
from importlib import resources

from . import __version__

NAVY = (13, 43, 94)
GREEN = (107, 198, 70)
TAGLINE = "exon-resolved protein structures  |  ENACTdb + UniProt + PDBe + Mol*"


def _color_mode():
    """'truecolor', '256' or None (no colour)."""

    if os.environ.get("NO_COLOR") or os.environ.get("TERM") == "dumb":
        return None
    if os.environ.get("COLORTERM", "").lower() in ("truecolor", "24bit"):
        return "truecolor"
    return "256"


def _fg(rgb, mode):
    if mode == "truecolor":
        return "\x1b[38;2;%d;%d;%dm" % rgb
    r, g, b = (round(c / 255 * 5) for c in rgb)
    return "\x1b[38;5;%dm" % (16 + 36 * r + 6 * g + b)


def _bg(rgb, mode):
    if mode == "truecolor":
        return "\x1b[48;2;%d;%d;%dm" % rgb
    r, g, b = (round(c / 255 * 5) for c in rgb)
    return "\x1b[48;5;%dm" % (16 + 36 * r + 6 * g + b)


def _rgb(text):
    return tuple(int(text[i:i + 2], 16) for i in (0, 2, 4))


def _cells():
    try:
        data = resources.files("exonview3d").joinpath("assets", "logo_cells.txt").read_text()
    except (FileNotFoundError, OSError):
        return []
    return [line.split("|") for line in data.splitlines()]


def render(color=None):
    """The banner as text. color=None decides from the terminal."""

    mode = _color_mode() if color is None else ("truecolor" if color is True else None)
    reset = "\x1b[0m"

    wordmark_plain = f"ExonView3D {__version__}"

    if mode is None:
        return f"\n  {wordmark_plain}\n  {TAGLINE}\n"

    lines = []
    for row in _cells():
        out = []
        for cell in row:
            top, bottom = cell.split(" ")
            if top == "-" and bottom == "-":
                out.append(" ")
            elif bottom == "-":
                out.append(_fg(_rgb(top), mode) + "\u2580" + reset)
            elif top == "-":
                out.append(_fg(_rgb(bottom), mode) + "\u2584" + reset)
            else:
                out.append(_fg(_rgb(top), mode) + _bg(_rgb(bottom), mode) + "\u2580" + reset)
        lines.append("  " + "".join(out))

    bold = "\x1b[1m"
    title = ("  " + bold + _fg(NAVY, mode) + "Exon" + "View" + reset + bold + _fg(GREEN, mode) + "3D" + reset
             + "  " + _fg((110, 110, 110), mode) + f"v{__version__}" + reset)
    return "\n" + "\n".join(lines + [title, "  " + _fg((110, 110, 110), mode) + TAGLINE + reset]) + "\n"


def show(file=None, force=False):
    """Print the banner when attached to a terminal (or when forced)."""

    file = file or sys.stderr
    if force or (hasattr(file, "isatty") and file.isatty()):
        print(render(), file=file)
