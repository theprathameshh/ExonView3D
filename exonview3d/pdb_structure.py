"""Download and read PDB mmCIF files (observed residues, entity sequences)."""

import os
import uuid
from collections import OrderedDict
from pathlib import Path

from Bio.PDB.MMCIF2Dict import MMCIF2Dict

from ._http import HttpClient
from .errors import DataError, StructureUnavailable, UpstreamError

SOURCES = (
    ("PDBe", "https://www.ebi.ac.uk/pdbe/entry-files/download/{lower}.cif"),
    ("RCSB PDB", "https://files.rcsb.org/download/{upper}.cif"),
)


class PdbEntry:
    """What the exon classification needs from one PDB entry."""

    def __init__(self, pdb_id, entity_sequences, asym_entity, asym_auth, observed, scheme=None):
        self.scheme = scheme or {}                   # label_asym_id -> {label_seq_id: (pdb_seq_num, ins_code)}
        self.pdb_id = pdb_id
        self.entity_sequences = entity_sequences     # entity id -> one-letter sequence
        self.asym_entity = asym_entity               # label_asym_id -> entity id
        self.asym_auth = asym_auth                   # label_asym_id -> auth_asym_id
        self.observed = observed                     # label_asym_id -> {label_seq_id}

    def residue(self, asym_id, label_seq_id):
        """(observed, one_letter) for an entity position of a chain."""

        entity = self.asym_entity.get(asym_id)
        sequence = self.entity_sequences.get(entity, "")
        letter = sequence[label_seq_id - 1] if 1 <= label_seq_id <= len(sequence) else None

        return label_seq_id in self.observed.get(asym_id, ()), letter


def _column(table, key):
    value = table.get(key, [])
    return value if isinstance(value, list) else [value]


def parse_entry(pdb_id, path):

    try:
        table = MMCIF2Dict(str(path))
    except Exception as error:  # noqa: BLE001 - malformed file
        raise DataError(f"The structure file for {pdb_id} could not be read: {error}") from error

    entity_sequences = {}
    for entity, kind, code in zip(
        _column(table, "_entity_poly.entity_id"),
        _column(table, "_entity_poly.type"),
        _column(table, "_entity_poly.pdbx_seq_one_letter_code_can"),
    ):
        if "polypeptide" in kind:
            entity_sequences[entity] = "".join(code.split()).upper()

    asym_entity = dict(zip(
        _column(table, "_struct_asym.id"), _column(table, "_struct_asym.entity_id")
    ))

    models = _column(table, "_atom_site.pdbx_PDB_model_num")
    asyms = _column(table, "_atom_site.label_asym_id")
    seqs = _column(table, "_atom_site.label_seq_id")
    auths = _column(table, "_atom_site.auth_asym_id")

    observed, asym_auth = {}, {}

    for i, asym in enumerate(asyms):
        if models and models[i] != models[0]:
            continue
        seq = seqs[i]
        if seq in (".", "?"):
            continue
        observed.setdefault(asym, set()).add(int(seq))
        asym_auth.setdefault(asym, auths[i])

    if not entity_sequences or not observed:
        raise DataError(f"No polypeptide data found in {pdb_id}.")

    # author numbering of every residue of the entity (observed or not)
    scheme = {}
    for asym, seq, num, ins in zip(
        _column(table, "_pdbx_poly_seq_scheme.asym_id"),
        _column(table, "_pdbx_poly_seq_scheme.seq_id"),
        _column(table, "_pdbx_poly_seq_scheme.pdb_seq_num"),
        _column(table, "_pdbx_poly_seq_scheme.pdb_ins_code"),
    ):
        try:
            scheme.setdefault(asym, {})[int(seq)] = (int(num), "" if ins in ("?", ".") else ins)
        except ValueError:
            continue

    return PdbEntry(pdb_id, entity_sequences, asym_entity, asym_auth, observed, scheme)


class PdbStructureStore:
    """Downloads PDB mmCIF files into a cache and parses them (LRU in memory)."""

    def __init__(self, cache_dir, ca_bundle=None, timeout=60, session=None, store=None):

        self.cache_dir = Path(cache_dir)
        self.clients = [
            (name, template, HttpClient(name, ca_bundle=ca_bundle, timeout=timeout,
                                        session=session, accept="*/*", store=None))
            for name, template in SOURCES
        ]
        self._entries = OrderedDict()

    def path(self, pdb_id):
        """Local mmCIF path for a PDB id (downloaded on first use)."""

        pdb_id = str(pdb_id).upper()

        if not pdb_id.isalnum() or not 4 <= len(pdb_id) <= 12:
            raise DataError(f"Invalid PDB id: {pdb_id!r}")

        output = self.cache_dir / f"{pdb_id}.cif"

        if output.is_file() and output.stat().st_size > 0:
            return output

        last_error = None

        for _name, template, client in self.clients:
            try:
                response = client.get(
                    template.format(lower=pdb_id.lower(), upper=pdb_id), allow_404=True, cache=False
                )
            except UpstreamError as error:
                last_error = error
                continue

            if response is not None and response.content:
                self.cache_dir.mkdir(parents=True, exist_ok=True)
                temporary = output.with_name(output.name + f".{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp")
                temporary.write_bytes(response.content)
                temporary.replace(output)
                return output

        if last_error:
            raise last_error

        raise StructureUnavailable(f"No mmCIF file could be downloaded for {pdb_id}.")

    def entry(self, pdb_id):

        pdb_id = str(pdb_id).upper()

        if pdb_id in self._entries:
            self._entries.move_to_end(pdb_id)
            return self._entries[pdb_id]

        entry = parse_entry(pdb_id, self.path(pdb_id))
        self._entries[pdb_id] = entry

        while len(self._entries) > 16:
            self._entries.popitem(last=False)

        return entry
