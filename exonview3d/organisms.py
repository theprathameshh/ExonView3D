"""Organisms offered in the interface (ENACTdb covers more; extend here)."""

ORGANISMS = {
    "Homo sapiens": 9606,
}

DEFAULT_ORGANISM = "Homo sapiens"


def organism_list():
    return [{"name": name, "taxid": taxid} for name, taxid in ORGANISMS.items()]
