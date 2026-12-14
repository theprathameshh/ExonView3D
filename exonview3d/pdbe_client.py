"""PDBe REST API (SIFTS): UniProt -> PDB entries and residue segments.

No sequence alignment is done here: PDBe/SIFTS provides the mapping, including
mappings to UniProt isoforms.
"""

from ._http import HttpClient


class PdbeClient:

    BASE_URL = "https://www.ebi.ac.uk/pdbe/api"

    def __init__(self, ca_bundle=None, timeout=30, session=None, store=None):

        self.http = HttpClient(
            "PDBe", ca_bundle=ca_bundle, timeout=timeout, session=session, store=store
        )
        self._best = {}
        self._segments = {}

    def best_structures(self, accession):
        """PDB entries/chains mapped to a UniProt accession (ranked by PDBe)."""

        accession = str(accession).strip()

        if accession in self._best:
            return self._best[accession]

        response = self.http.get(
            f"{self.BASE_URL}/mappings/best_structures/{accession}", allow_404=True
        )

        entries = []

        if response is not None:
            try:
                data = response.json()
            except ValueError:
                data = {}

            raw = data.get(accession)
            if raw is None and data:
                raw = next(iter(data.values()))

            for item in raw or []:
                entries.append({
                    "pdb_id": str(item.get("pdb_id", "")).upper(),
                    "chain_id": item.get("chain_id"),
                    "entity_id": item.get("entity_id"),
                    "method": item.get("experimental_method"),
                    "resolution": item.get("resolution"),
                    "unp_start": item.get("unp_start"),
                    "unp_end": item.get("unp_end"),
                    "coverage": item.get("coverage"),
                    "tax_id": item.get("tax_id"),
                })

        entries = [e for e in entries if e["pdb_id"]]
        self._best[accession] = entries

        return entries

    @staticmethod
    def _parse_segments(payload, pdb_id):
        """{accession: [segment, ...]} from a PDBe mappings payload."""

        out = {}

        block = payload.get(pdb_id.lower()) or payload.get(pdb_id.upper()) or {}
        uniprot = block.get("UniProt", {}) if isinstance(block, dict) else {}

        for accession, info in uniprot.items():
            segments = []
            for m in info.get("mappings", []):
                start, end = m.get("start", {}), m.get("end", {})
                segments.append({
                    "chain_id": m.get("chain_id"),
                    "struct_asym_id": m.get("struct_asym_id"),
                    "entity_id": m.get("entity_id"),
                    "unp_start": m.get("unp_start"),
                    "unp_end": m.get("unp_end"),
                    "label_start": start.get("residue_number"),
                    "label_end": end.get("residue_number"),
                    "auth_start": start.get("author_residue_number"),
                    "auth_end": end.get("author_residue_number"),
                })
            out[accession] = segments

        return out

    def uniprot_segments(self, pdb_id):
        """Residue-level UniProt segments of a PDB entry, keyed by UniProt accession
        exactly as PDBe reports it (canonical, or isoform such as P04637-2)."""

        pdb_id = str(pdb_id).lower()

        if pdb_id in self._segments:
            return self._segments[pdb_id]

        merged = {}

        for endpoint in ("uniprot", "all_isoforms"):

            response = self.http.get(
                f"{self.BASE_URL}/mappings/{endpoint}/{pdb_id}", allow_404=True
            )

            if response is None:
                continue

            try:
                parsed = self._parse_segments(response.json(), pdb_id)
            except ValueError:
                continue

            for accession, segments in parsed.items():
                merged.setdefault(accession, segments)

        self._segments[pdb_id] = merged

        return merged
