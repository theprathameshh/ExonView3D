import re

from ._http import HttpClient
from .errors import UpstreamError

ACCESSION_PATTERN = re.compile(r"^[A-Za-z0-9]{6,10}(-[0-9]+)?$")


class UniProtClient:
    """Retrieves UniProt reference sequences for validation."""

    BASE_URL = "https://rest.uniprot.org/uniprotkb"

    def __init__(self, ca_bundle=None, timeout=30, session=None, store=None):

        self.http = HttpClient(
            "UniProt",
            ca_bundle=ca_bundle,
            timeout=timeout,
            session=session,
            accept="text/plain",
            store=store,
        )

        self.json_http = HttpClient(
            "UniProt",
            ca_bundle=ca_bundle,
            timeout=timeout,
            session=session,
            accept="application/json",
            store=store,
        )

        self.cache = {}
        self._sequences = {}
        self._xrefs = {}
        self._gene_entries = {}

    @staticmethod
    def is_valid_accession(accession):

        if accession is None:
            return False

        text = str(accession).strip()

        if text.lower() in {"", "false", "none", "null"}:
            return False

        return bool(ACCESSION_PATTERN.match(text))

    @staticmethod
    def parse_fasta(text):
        """Return (header, sequence) from FASTA text."""

        header = ""
        sequence = []

        for line in text.splitlines():

            line = line.strip()

            if not line:
                continue

            if line.startswith(">"):
                if not header:
                    header = line[1:]
                continue

            sequence.append(line)

        return header, "".join(sequence).upper()

    @staticmethod
    def protein_name(header):
        """Extract the protein name from a UniProt FASTA header."""

        if not header:
            return None

        parts = header.split(" ", 1)

        if len(parts) < 2:
            return None

        name = parts[1].split(" OS=")[0].strip()

        return name or None

    def get_record(self, accession):
        """Return {'accession', 'sequence', 'protein_name'} or None."""

        if not self.is_valid_accession(accession):
            return None

        accession = str(accession).strip()

        if accession in self.cache:
            return self.cache[accession]

        response = self.http.get(
            f"{self.BASE_URL}/{accession}.fasta",
            allow_404=True,
        )

        if response is None:
            self.cache[accession] = None
            return None

        header, sequence = self.parse_fasta(response.text)

        if not sequence:
            raise UpstreamError(
                f"UniProt returned an empty sequence for {accession}."
            )

        record = {
            "accession": accession,
            "sequence": sequence,
            "protein_name": self.protein_name(header),
        }

        self.cache[accession] = record

        return record

    @staticmethod
    def compare_sequences(query_sequence, reference_sequence):

        query_sequence = query_sequence.upper()
        reference_sequence = reference_sequence.upper()

        common_length = min(len(query_sequence), len(reference_sequence))

        mismatches = [
            {
                "position": i + 1,
                "query": query_sequence[i],
                "reference": reference_sequence[i],
            }
            for i in range(common_length)
            if query_sequence[i] != reference_sequence[i]
        ]

        return {
            "query_length": len(query_sequence),
            "reference_length": len(reference_sequence),
            "length_difference": len(query_sequence) - len(reference_sequence),
            "identical_positions": common_length - len(mismatches),
            "mismatches": mismatches,
            "number_of_mismatches": len(mismatches),
            "exact_match": query_sequence == reference_sequence,
        }

    def validate_sequence(self, accession, query_sequence):
        """Compare a transcript protein with the UniProt sequence."""

        record = self.get_record(accession)

        if record is None:
            return {
                "status": "unavailable",
                "accession": accession,
                "reference_length": None,
                "exact_match": None,
                "protein_name": None,
            }

        comparison = self.compare_sequences(
            query_sequence, record["sequence"]
        )

        return {
            "status": "identical" if comparison["exact_match"] else "different",
            "accession": record["accession"],
            "reference_length": comparison["reference_length"],
            "exact_match": comparison["exact_match"],
            "number_of_mismatches": comparison["number_of_mismatches"],
            "length_difference": comparison["length_difference"],
            "protein_name": record["protein_name"],
        }


    # ------------------------------------------------------------------
    # Isoform-aware lookups (v0.3)
    # ------------------------------------------------------------------

    @staticmethod
    def base_accession(accession):
        """P04637-2 -> P04637."""

        return str(accession).strip().split("-")[0]

    @staticmethod
    def normalise(accession):
        """P04637-1 and P04637 are the same (canonical) sequence."""

        text = str(accession).strip()

        return text[:-2] if text.endswith("-1") else text

    @classmethod
    def same_isoform(cls, first, second):
        return cls.normalise(first) == cls.normalise(second)

    @staticmethod
    def parse_multi_fasta(text):
        """Yield dicts {accession, entry_name, description, reviewed, sequence}."""

        records = []
        header, chunks = None, []

        def flush():
            if header is None:
                return
            parts = header.split(" ", 1)
            ids = parts[0].split("|")
            if len(ids) >= 3:
                db, accession, entry_name = ids[0], ids[1], ids[2]
            else:
                db, accession, entry_name = "", parts[0], ""
            description = parts[1].split(" OS=")[0].strip() if len(parts) > 1 else ""
            records.append({
                "accession": accession,
                "entry_name": entry_name,
                "description": description,
                "reviewed": db == "sp",
                "sequence": "".join(chunks).upper(),
            })

        for line in text.splitlines():
            line = line.strip()
            if not line:
                continue
            if line.startswith(">"):
                flush()
                header, chunks = line[1:], []
            else:
                chunks.append(line)

        flush()

        return [r for r in records if r["sequence"]]

    def gene_entries(self, gene_id, taxid):
        """UniProtKB entries for an NCBI Gene ID: [{accession, reviewed}], reviewed first."""

        key = (str(gene_id), int(taxid))

        if key in self._gene_entries:
            return self._gene_entries[key]

        response = self.json_http.get(
            f"{self.BASE_URL}/search",
            params={
                "query": f"xref:geneid-{gene_id} AND organism_id:{taxid}",
                "fields": "accession",
                "format": "json",
                "size": 100,
            },
            allow_404=True,
        )

        entries = []

        if response is not None:
            try:
                for item in response.json().get("results", []):
                    entries.append({
                        "accession": item["primaryAccession"],
                        "reviewed": "reviewed" in item.get("entryType", "").lower()
                        and "unreviewed" not in item.get("entryType", "").lower(),
                    })
            except (ValueError, KeyError, AttributeError) as error:
                raise UpstreamError("UniProt returned an unexpected response.") from error

        entries.sort(key=lambda e: (not e["reviewed"], e["accession"]))
        self._gene_entries[key] = entries

        return entries

    def entry_sequences(self, accession):
        """Canonical sequence plus every isoform of an entry, accessions as UniProt gives them."""

        accession = self.base_accession(accession)

        if accession in self._sequences:
            return self._sequences[accession]

        response = self.http.get(
            f"{self.BASE_URL}/search",
            params={
                "query": f"accession:{accession}",
                "includeIsoform": "true",
                "format": "fasta",
                "size": 500,
            },
            allow_404=True,
        )

        records = self.parse_multi_fasta(response.text) if response is not None else []
        records = [r for r in records if self.base_accession(r["accession"]) == accession]

        if not records:
            single = self.get_record(accession)
            if single:
                records = [{
                    "accession": accession, "entry_name": "",
                    "description": single["protein_name"] or "", "reviewed": None,
                    "sequence": single["sequence"],
                }]

        self._sequences[accession] = records

        return records

    def entry_xrefs(self, accession):
        """RefSeq (with UniProt isoform id) and PDB cross-references of an entry."""

        accession = self.base_accession(accession)

        if accession in self._xrefs:
            return self._xrefs[accession]

        response = self.json_http.get(
            f"{self.BASE_URL}/{accession}",
            params={"fields": "accession,xref_refseq,xref_pdb"},
            allow_404=True,
        )

        refseq, pdb = {}, []

        if response is not None:
            try:
                entry = response.json()
            except ValueError as error:
                raise UpstreamError("UniProt returned malformed JSON.") from error

            for xref in entry.get("uniProtKBCrossReferences", []):
                if xref.get("database") == "RefSeq":
                    protein_id = xref.get("id", "")
                    refseq.setdefault(protein_id.split(".")[0], []).append({
                        "refseq_id": protein_id,
                        "uniprot_isoform": xref.get("isoformId") or accession,
                    })
                elif xref.get("database") == "PDB":
                    pdb.append(xref.get("id"))

        result = {"refseq": refseq, "pdb": pdb}
        self._xrefs[accession] = result

        return result
