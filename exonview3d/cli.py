import argparse
import json
import logging
import sys
import threading
import webbrowser
from urllib.parse import urlencode

from . import __version__, banner
from .config import default_data_dir, resolve_ca_bundle
from .errors import ExonViewError, InvalidInput
from .server import _static_file, create_server
from .service import ExonViewService


# ----------------------------------------------------------------------
# Argument parsing
# ----------------------------------------------------------------------

class _Formatter(argparse.RawDescriptionHelpFormatter):
    """Keeps the epilog layout, wraps option help, and shows the long option name first."""

    def _format_action_invocation(self, action):
        if not action.option_strings or action.nargs == 0:
            return super()._format_action_invocation(action)
        flags = sorted(action.option_strings, key=lambda f: (not f.startswith("--"), len(f)))
        metavar = self._format_args(action, self._get_default_metavar_for_optional(action))
        return ", ".join(f"{f} {metavar}" for f in flags[:1]) + (
            "  (also " + ", ".join(flags[1:]) + ")" if flags[1:] else "")


DATA_NOTE = (
    "Everything that is downloaded is kept in the data directory (default: ./exonview3d_data in the "
    "folder you run the program from) and reused on the next run."
)


def _common_options(suppress=False):

    parent = argparse.ArgumentParser(add_help=False)

    data = parent.add_argument_group("data directory and downloads")

    data.add_argument(
        "--data-dir", "--cache-dir", dest="data_dir", metavar="DIR",
        help="Folder where all downloaded data is kept: API responses of ENACTdb, NCBI, UniProt, PDBe, "
             "TED, ECOD and AlphaFold DB, PDB and AlphaFold structure files, and the fixed SIFTS "
             "alignments, plus manifest.jsonl (a log of every download). Default: ./exonview3d_data "
             "in the current folder; environment variable EXONVIEW3D_DATA_DIR. "
             "(--cache-dir is the older name of this option.)",
    )
    data.add_argument(
        "--refresh", action="store_true",
        help="Ignore the saved files and download everything again (also rewrites the SIFTS "
             "alignments). Without this flag a saved file is always reused, so repeated runs give "
             "identical results.",
    )
    data.add_argument(
        "--offline", action="store_true",
        help="Never use the network: work only from the data directory. A download that is not "
             "there yet is reported as an error.",
    )

    net = parent.add_argument_group("network")

    net.add_argument(
        "--ca-bundle", metavar="FILE",
        help="PEM file with the CA certificates to trust for HTTPS (needed behind networks that "
             "inspect TLS or send incomplete certificate chains). Default: system certificates; "
             "environment variable EXONVIEW3D_CA_BUNDLE.",
    )
    net.add_argument(
        "--timeout", type=float, default=30.0, metavar="SECONDS",
        help="How long to wait for each server response (default: 30).",
    )

    misc = parent.add_argument_group("output")

    misc.add_argument(
        "-v", "--verbose", action="store_true",
        help="Print every request that is made and show the full traceback on errors.",
    )
    misc.add_argument(
        "--no-banner", action="store_true",
        help="Do not print the logo banner (it is only shown in an interactive terminal).",
    )

    if suppress:        # do not overwrite a value given before the command name
        for action in parent._actions:
            action.default = argparse.SUPPRESS

    return parent


def build_parser():

    common = _common_options(suppress=True)

    def add(sub, name, summary, description, epilog=None, parents=True):
        return sub.add_parser(
            name, parents=[common] if parents else [], help=summary, description=description,
            epilog=epilog, formatter_class=_Formatter)

    parser = argparse.ArgumentParser(
        prog="exonview3d",
        parents=[_common_options()],
        formatter_class=_Formatter,
        description=(
            "ExonView3D: gene search, stepwise RefSeq -> UniProt -> PDBe -> AlphaFold DB mapping, exon "
            "status on structures, and domain annotation (ECOD, TED, Pfam) in an interactive Mol* "
            "viewer or in the terminal.\n\n" + DATA_NOTE),
        epilog=(
            "Commands:\n"
            "  serve    start the interactive viewer\n"
            "  map      stepwise isoform mapping, structures and exon table\n"
            "  domains  ECOD / TED / Pfam domains of an isoform and the exons that form them\n"
            "  sifts    the fixed SIFTS UniProt-to-PDB residue alignment of a PDB entry\n"
            "  enact    everything ENACTdb provides for a gene (JSON and tables)\n"
            "  verify   run the whole pipeline on a gene, check every number, write the report files\n"
            "  gene     transcripts of a gene with AlphaFold availability\n"
            "  data     show what is stored in the data directory\n"
            "  check    test the connection to every service\n\n"
            "Run 'exonview3d <command> --help' for the options of a command."),
    )
    parser.add_argument("--version", action="version", version=f"exonview3d {__version__}")

    sub = parser.add_subparsers(dest="command", metavar="<command>")

    # ---- serve -----------------------------------------------------------
    serve = add(
        sub, "serve", "Start the interactive Mol* viewer in your browser.",
        "Start the local web viewer (Mol*, with the ExonView3D panel on its left) and "
        "open it in your browser. Press Ctrl+C to stop.",
        "Examples:\n  exonview3d serve\n  exonview3d serve --gene TP53 --isoform NP_000537.3\n"
        "  exonview3d serve --port 0 --no-browser")
    serve.add_argument(
        "--gene", metavar="GENE",
        help="Gene symbol (TP53) or NCBI Gene ID (7157) to search as soon as the page opens.")
    serve.add_argument(
        "--isoform", "--transcript", "-t", dest="isoform", metavar="REFSEQ",
        help="RefSeq isoform (for example NP_000537.3) to open first; needs --gene.")
    serve.add_argument(
        "--host", default="127.0.0.1", metavar="ADDRESS",
        help="Network interface to listen on (default: 127.0.0.1, this computer only). Use 0.0.0.0 to "
             "let other computers on your network connect.")
    serve.add_argument(
        "--port", type=int, default=8765, metavar="PORT",
        help="Port to listen on (default: 8765). 0 picks a free port.")
    serve.add_argument(
        "--no-browser", action="store_true",
        help="Do not open a browser window; only print the address.")
    serve.add_argument(
        "--no-echo", action="store_true",
        help="Do not print the mapping, structure and domain tables in this terminal for every search "
             "(by default everything the viewer shows is also printed here).")
    serve.add_argument(
        "--pdb-eval", type=int, default=3, metavar="N",
        help="Number of PDB candidates evaluated automatically per isoform (default: 3). Each one needs "
             "a structure file and a SIFTS alignment; the others can be evaluated in the viewer.")
    serve.set_defaults(func=cmd_serve)

    # ---- map -------------------------------------------------------------
    mapc = add(
        sub, "map", "Stepwise RefSeq -> UniProt -> PDBe -> AlphaFold mapping; exon table of one isoform.",
        "Map every RefSeq isoform of a gene to UniProt isoforms (pairwise alignment; 100% identity and "
        "100% coverage required), then to PDB entries (PDBe/SIFTS, no re-alignment) and, as a fallback, "
        "to AlphaFold DB. With --isoform it also evaluates the PDB candidates of that isoform and prints "
        "its exon table (complete / partial / missing).\n\n" + DATA_NOTE,
        "Examples:\n  exonview3d map TP53\n  exonview3d map TP53 --isoform NP_000537.3\n"
        "  exonview3d map 7157 -t NP_000537.3 --pdb 1TUP --chain A\n"
        "  exonview3d map TP53 --tsv tp53_steps.tsv --json > tp53.json")
    mapc.add_argument("gene", metavar="GENE", help="Gene symbol (TP53) or NCBI Gene ID (7157).")
    mapc.add_argument(
        "--organism", default="Homo sapiens", metavar="NAME",
        help="Organism used to resolve a gene symbol (default: Homo sapiens, currently the only one).")
    mapc.add_argument(
        "--isoform", "--transcript", "-t", dest="isoform", metavar="REFSEQ",
        help="RefSeq isoform to analyse in detail, for example NP_000537.3: evaluates its PDB "
             "candidates and prints the exon table for the chosen structure.")
    mapc.add_argument(
        "--pdb", metavar="PDB_ID",
        help="With --isoform: evaluate this PDB entry (for example 1TUP) instead of the best candidate.")
    mapc.add_argument(
        "--chain", metavar="CHAIN",
        help="With --pdb: author chain identifier of the entry (for example A).")
    mapc.add_argument(
        "--evaluate", default="3", metavar="N|all",
        help="With --isoform: how many PDB candidates to evaluate, best PDBe coverage first (default: 3); "
             "'all' evaluates every chain PDBe lists (downloads each entry).")
    mapc.add_argument(
        "--json", action="store_true",
        help="Print everything as one JSON document instead of tables.")
    mapc.add_argument(
        "--tsv", metavar="FILE",
        help="Also write the three step tables (one row per isoform) to FILE as tab-separated values.")
    mapc.set_defaults(func=cmd_map)

    # ---- domains -----------------------------------------------------------
    dom = add(
        sub, "domains", "ECOD / TED / Pfam domains of an isoform and the exons that form them.",
        "Show the domains of one RefSeq isoform in three tracks and how exons take part in each domain: "
        "which exons overlap a domain, how many residues each contributes, whether the domain lies "
        "within one exon or spans several, and how much of it is observed in the structure.\n"
        "  ECOD  PDB-based domains (author numbering carried through the fixed SIFTS alignment)\n"
        "  TED   The Encyclopedia of Domains (AlphaFold DB models)\n"
        "  Pfam  ENACTdb Pfam annotation of the isoform\n\n"
        + DATA_NOTE,
        "Examples:\n  exonview3d domains TP53 --isoform NP_000537.3\n"
        "  exonview3d domains TP53 -t NP_000537.3 --pdb 1TUP --chain A --tsv domains.tsv\n"
        "  exonview3d domains 7157 -t NP_000537.3 --no-structure")
    dom.add_argument("gene", metavar="GENE", help="Gene symbol (TP53) or NCBI Gene ID (7157).")
    dom.add_argument(
        "--isoform", "--transcript", "-t", dest="isoform", metavar="REFSEQ", required=True,
        help="RefSeq isoform to annotate, for example NP_000537.3 (required).")
    dom.add_argument(
        "--organism", default="Homo sapiens", metavar="NAME",
        help="Organism used to resolve a gene symbol (default: Homo sapiens).")
    dom.add_argument(
        "--pdb", metavar="PDB_ID",
        help="PDB entry whose structure-based annotation (ECOD) is used. Default: the best "
             "evaluated candidate.")
    dom.add_argument(
        "--chain", metavar="CHAIN", help="Author chain identifier of --pdb (for example A).")
    dom.add_argument(
        "--no-structure", action="store_true",
        help="Do not use a structure: show TED, AlphaFold-based ECOD and the ENACTdb Pfam annotation only.")
    dom.add_argument("--json", action="store_true", help="Print everything as one JSON document.")
    dom.add_argument(
        "--tsv", metavar="FILE",
        help="Also write the domain-exon table to FILE as tab-separated values.")
    dom.set_defaults(func=cmd_domains)

    # ---- sifts -------------------------------------------------------------
    sif = add(
        sub, "sifts", "The fixed SIFTS UniProt-to-PDB residue alignment of a PDB entry.",
        "Fetch the residue-level alignment between a UniProt sequence (canonical or isoform) and a PDB "
        "entry from SIFTS (PDBe). The alignment is taken as given, saved once in <data dir>/sifts/ as a "
        "TSV file with a provenance JSON (source URL, time, checksum) and reused unchanged afterwards. "
        "It is the alignment all exon and domain mapping is based on.\n\n"
        "Columns: UniProt accession, UniProt position and residue, PDB id, author chain, label asym id, "
        "label_seq_id (entity position), author residue number and insertion code, PDB residue, "
        "observed (1 = coordinates present), identical (1 = same residue).",
        "Examples:\n  exonview3d sifts 1TUP --chain A\n"
        "  exonview3d sifts 1TUP --chain A --accession P04637 --tsv 1tup_A.tsv\n"
        "  exonview3d sifts 1TUP --chain A --source api --show all\n"
        "  exonview3d sifts 1TUP --chain A --refresh")
    sif.add_argument("pdb_id", metavar="PDB_ID", help="PDB entry, for example 1TUP.")
    sif.add_argument(
        "--chain", metavar="CHAIN",
        help="Author chain identifier (for example A). Without it, all chains mapped to the accession are included.")
    sif.add_argument(
        "--accession", metavar="UNIPROT",
        help="UniProt accession as UniProt gives it: P04637 (canonical) or P04637-2 (isoform). Needed "
             "when the entry maps to more than one UniProt entry; otherwise it is taken from SIFTS.")
    sif.add_argument(
        "--source", choices=("auto", "xml", "api"), default="auto",
        help="Where the alignment comes from. xml: the SIFTS XML file of the entry (residue by residue, "
             "includes the not-observed annotation). api: the PDBe REST segments combined with the "
             "structure file. auto (default): xml, and api if the XML cannot be used.")
    sif.add_argument(
        "--show", default="20", metavar="N|all",
        help="How many alignment rows to print (default: 20; 0 prints only the summary; 'all' prints every row).")
    sif.add_argument("--tsv", metavar="FILE", help="Also copy the alignment to FILE as tab-separated values.")
    sif.add_argument("--json", action="store_true", help="Print the alignment and its provenance as JSON.")
    sif.set_defaults(func=cmd_sifts)

    # ---- enact -------------------------------------------------------------
    en = add(
        sub, "enact", "Everything ENACTdb provides for a gene (JSON and tables).",
        "Decode the complete ENACTdb record of a gene without dropping a field: the gene, every transcript "
        "(counts, Pfam domains, secondary structure, disorder, every exon region including UTR and "
        "intron-retention entries), every exon (EUID blocks, amino acids, genomic and coding coordinates, "
        "weighted inclusion frequency, the transcripts it belongs to, and its domain / disorder / secondary-structure "
        "sequences in each transcript). The untouched record is included as 'raw'.\n\n"
        "With --out DIR the result is written as enactdb_full.json plus one tab-separated table per topic "
        "(gene, domain_codes, transcripts, transcript_exon_regions, exons, exon_sequences_per_transcript, "
        "transcript_domains, transcript_secondary_structure), which is the easy way to extract information later.\n\n"
        + DATA_NOTE,
        "Examples:\n  exonview3d enact TP53 --out tp53_enact\n"
        "  exonview3d enact TP53 --isoform NP_000537.3 --json > np_000537.json")
    en.add_argument("gene", metavar="GENE", help="Gene symbol (TP53) or NCBI Gene ID (7157).")
    en.add_argument("--organism", default="Homo sapiens", metavar="NAME",
                    help="Organism used to resolve a gene symbol (default: Homo sapiens).")
    en.add_argument("--isoform", "--transcript", "-t", dest="isoform", metavar="REFSEQ",
                    help="Only this RefSeq isoform (and the exons it contains).")
    en.add_argument("--out", metavar="DIR", help="Write enactdb_full.json and the tables to DIR.")
    en.add_argument("--json", action="store_true", help="Print the whole result as JSON.")
    en.set_defaults(func=cmd_enact)

    # ---- verify ------------------------------------------------------------
    ver = add(
        sub, "verify", "Run the pipeline on a gene, check every number, write the report files.",
        "Runs the complete analysis of a gene on live data (ENACTdb, NCBI, UniProt, PDBe, SIFTS, AlphaFold DB, "
        "TED, ECOD) and recomputes every reported number by a second route: exon status counts, chain and "
        "entry counts, residue totals, domain G/A/F counts and frequencies, and ENACTdb's own exon counts. "
        "Everything is written to --out: a plain-text log, JSON of every result, the ENACTdb tables and "
        "tab-separated tables of the mapping, exons and domains. Nothing is generated or invented: every file "
        "is made from the services' responses (kept in the data directory).\n\n" + DATA_NOTE,
        "Example:\n  exonview3d verify TP53 --out tp53_verify\n"
        "  exonview3d verify TP53 --isoform NP_000537.3 --out tp53_verify --evaluate all")
    ver.add_argument("gene", metavar="GENE", help="Gene symbol (TP53) or NCBI Gene ID (7157).")
    ver.add_argument("--organism", default="Homo sapiens", metavar="NAME",
                     help="Organism used to resolve a gene symbol (default: Homo sapiens).")
    ver.add_argument("--isoform", "--transcript", "-t", dest="isoform", metavar="REFSEQ",
                     help="Isoform to analyse in detail (default: the first isoform with a structure).")
    ver.add_argument("--evaluate", default="3", metavar="N|all",
                     help="How many PDB chains to evaluate for that isoform (default: 3; 'all' evaluates every chain).")
    ver.add_argument("--out", metavar="DIR", default="exonview3d_verify",
                     help="Folder for the report files (default: ./exonview3d_verify).")
    ver.set_defaults(func=cmd_verify)

    # ---- gene ---------------------------------------------
    gene = add(
        sub, "gene", "Transcripts of a gene with AlphaFold availability.",
        "List the transcripts of a gene and whether an AlphaFold model matches each protein exactly, or show "
        "exon, UniProt and structure details for one transcript. For the stepwise mapping use 'map'.",
        "Examples:\n  exonview3d gene 7157\n  exonview3d gene TP53 --isoform NP_000537.3")
    gene.add_argument("gene_id", metavar="GENE", help="NCBI Gene ID (7157) or gene symbol (TP53).")
    gene.add_argument(
        "--isoform", "--transcript", "-t", dest="transcript", metavar="REFSEQ",
        help="Show exon, UniProt and structure details for this transcript.")
    gene.add_argument("--json", action="store_true", help="Print machine-readable JSON.")
    gene.set_defaults(func=cmd_gene)

    # ---- data ----------------------------------------------------------------
    data = add(
        sub, "data", "Show what is stored in the data directory.",
        "Print the location of the data directory, how many files and how much space each part uses, and "
        "optionally the most recent downloads from manifest.jsonl.",
        "Examples:\n  exonview3d data\n  exonview3d data --list 20\n  exonview3d data --data-dir /scratch/ev3d")
    data.add_argument(
        "--list", type=int, nargs="?", const=10, default=0, metavar="N",
        help="Also list the N most recent downloads (default N: 10).")
    data.set_defaults(func=cmd_data)

    # ---- check -----------------------------------------------------------------
    check = add(
        sub, "check", "Test the connection to ENACTdb, NCBI, UniProt, PDBe, SIFTS, TED, ECOD and AlphaFold DB.",
        "Make one small request to every service ExonView3D uses and report which ones are reachable. Run "
        "this first if something does not work; the output tells which service or certificate is the problem.")
    check.set_defaults(func=cmd_check)

    return parser


def make_service(args):

    from .datastore import DataStore

    store = DataStore(args.data_dir or default_data_dir(), refresh=args.refresh, offline=args.offline)
    store.prepare()

    return ExonViewService(
        cache_dir=store.root,
        ca_bundle=resolve_ca_bundle(args.ca_bundle),
        timeout=args.timeout,
        store=store,
    )


def make_pipeline(args, echo=True):

    from .pipeline import MappingService

    return MappingService(
        data_dir=args.data_dir or default_data_dir(),
        ca_bundle=resolve_ca_bundle(args.ca_bundle),
        timeout=args.timeout,
        pdb_eval=getattr(args, "pdb_eval", 3),
        echo=(lambda text: print(text, flush=True)) if echo else None,
        refresh=args.refresh,
        offline=args.offline,
    )


def _resolve_gene(pipeline, text, organism="Homo sapiens"):
    return pipeline.resolve(text, organism)["gene_id"]


def _data_note(pipeline):
    print(f"\nDownloaded data is kept in {pipeline.data_dir}", file=sys.stderr)


# ----------------------------------------------------------------------
# serve
# ----------------------------------------------------------------------

def cmd_serve(args):

    if args.isoform and not args.gene:
        print("--isoform needs --gene, for example: exonview3d serve --gene TP53 --isoform NP_000537.3", file=sys.stderr)
        return 2

    if _static_file("molstar.js") is None or _static_file("index.html") is None:
        raise ExonViewError(
            "The bundled web interface (exonview3d/web/static/molstar.js) is "
            "missing.",
            hint="Reinstall the package, or build it from a source checkout: "
                 "see 'Developing' in the README.",
        )

    service = make_service(args)
    pipeline = make_pipeline(args, echo=not args.no_echo)

    try:
        server = create_server(service, args.host, args.port, pipeline=pipeline)
    except OSError as error:
        raise ExonViewError(
            f"Could not listen on {args.host}:{args.port} ({error.strerror}).",
            hint="Choose another port with --port, or use --port 0.",
        ) from error

    port = server.server_address[1]
    shown_host = "localhost" if args.host in ("0.0.0.0", "::") else args.host

    query = {}

    if args.gene:
        query["gene"] = args.gene
    if args.isoform:
        query["isoform"] = args.isoform

    url = f"http://{shown_host}:{port}/"

    if query:
        url += "?" + urlencode(query)

    print(f"ExonView3D {__version__} is running at {url}")
    print(f"Data directory: {pipeline.data_dir}")

    if args.host not in ("127.0.0.1", "localhost", "::1"):
        print(
            f"Warning: listening on {args.host}; other computers on your "
            "network can reach this viewer.",
            file=sys.stderr,
        )

    print("Press Ctrl+C to stop.")

    if not args.no_browser:
        threading.Timer(0.8, webbrowser.open, args=(url,)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping.")
    finally:
        server.server_close()

    return 0


# ----------------------------------------------------------------------
# gene
# ----------------------------------------------------------------------

def _table(headers, rows):

    widths = [len(header) for header in headers]

    for row in rows:
        for i, cell in enumerate(row):
            widths[i] = max(widths[i], len(str(cell)))

    def line(cells):
        return "  ".join(
            str(cell).ljust(widths[i]) for i, cell in enumerate(cells)
        ).rstrip()

    print(line(headers))
    print(line(["-" * width for width in widths]))

    for row in rows:
        print(line(row))


def _segments_text(segments):

    if not segments:
        return "-"

    return ", ".join(
        f"{s['chain_id']}:{s['start']}-{s['end']}" for s in segments
    )


def cmd_gene(args):

    service = make_service(args)

    if not str(args.gene_id).isdigit():
        args.gene_id = _resolve_gene(make_pipeline(args, echo=False), args.gene_id)

    if args.transcript:

        detail = service.get_transcript(args.gene_id, args.transcript)

        if args.json:
            print(json.dumps(detail, indent=2))
            return 0

        _print_transcript(service, args, detail)
        return 0

    summary = service.search_gene(args.gene_id)

    if args.json:
        print(json.dumps(summary, indent=2))
        return 0

    gene = summary["gene"]

    print(f"{gene['symbol']}  {gene['description']}")
    print(f"NCBI Gene ID {gene['gene_id']}  |  {gene['organism']}")
    print(
        f"{summary['summary']['transcripts']} transcripts, "
        f"{summary['summary']['with_structure']} with an AlphaFold structure\n"
    )

    rows = []

    for item in summary["transcripts"]:

        availability = item["alphafold"]

        rows.append((
            item["transcript_id"],
            item["uniprot_id"] or "-",
            item["protein_length"] if item["protein_length"] is not None else "-",
            item["number_of_exons"] if item["number_of_exons"] is not None else "-",
            "available" if item["structure_available"]
            else availability["status"],
        ))

    _table(("TRANSCRIPT", "UNIPROT", "AA", "EXONS", "ALPHAFOLD"), rows)

    unavailable = [
        item for item in summary["transcripts"]
        if not item["structure_available"]
    ]

    if unavailable:
        print("\nReasons for unavailable structures:")

        for status in sorted({i["alphafold"]["message"] for i in unavailable}):
            print(f"  - {status}")

    print(
        f"\nShow exon details:  exonview3d gene {gene['gene_id']} "
        "--transcript <TRANSCRIPT>"
    )
    print(f"Open the 3D viewer: exonview3d serve --gene {gene['gene_id']}")

    return 0


def _print_transcript(service, args, detail):

    gene = detail["gene"]
    transcript = detail["transcript"]
    uniprot = detail["uniprot"]
    structure = detail["structure"]
    mapping = detail["mapping"]

    print(f"{gene['symbol']} ({gene['gene_id']})  {gene['organism']}")
    print(f"Transcript : {transcript['transcript_id']}")
    print(
        f"Protein    : {detail['protein']['name'] or 'unknown name'}, "
        f"{transcript['protein_length']} aa, "
        f"{transcript['number_of_exons']} coding exons"
    )

    if uniprot["accession"]:

        validation = uniprot["validation"] or {}

        print(
            f"UniProt    : {uniprot['accession']} (from {uniprot['source']}); "
            f"sequence check: {validation.get('status', 'unavailable')}"
        )

    else:
        print("UniProt    : no accession available")

    if structure["status"] == "available":

        print(
            f"Structure  : {structure['model_id']} v{structure['model_version']}, "
            f"chain {structure['chain_id']}"
        )
        print(
            f"Mapping    : {mapping['mapped_residues']}/"
            f"{mapping['protein_length']} residues "
            f"({mapping['coverage_percent']}%)"
        )

        try:
            print(
                "File       : "
                f"{service.structure_file(gene['gene_id'], transcript['transcript_id'])}"
            )
        except ExonViewError:
            pass

    else:
        print(f"Structure  : unavailable ({structure['message']})")

    print()

    rows = [
        (
            exon["exon_id"],
            f"{exon['protein_start']}-{exon['protein_end']}",
            exon["protein_length"],
            _segments_text(exon["structure_residue_segments"]),
            "-" if exon["coverage_percent"] is None
            else f"{exon['coverage_percent']}%",
            exon["colour"],
        )
        for exon in detail["exons"]
    ]

    _table(
        ("EXON", "PROTEIN", "AA", "STRUCTURE", "COVERAGE", "COLOUR"), rows
    )


# ----------------------------------------------------------------------
# map
# ----------------------------------------------------------------------

def cmd_map(args):

    from .report import format_exons, format_gene_mapping, format_structures

    pipeline = make_pipeline(args, echo=False)

    mapping = pipeline.gene_mapping(args.gene, args.organism)

    structures = detail = evaluation = None

    if args.isoform:

        gene_id = mapping["gene"]["gene_id"]
        evaluate = args.evaluate if args.evaluate == "all" else int(args.evaluate)

        detail = pipeline.isoform_detail(gene_id, args.isoform)
        structures = pipeline.structures(gene_id, args.isoform, evaluate=evaluate, best_only=False)

        if args.pdb:
            evaluation = pipeline.evaluate(gene_id, args.isoform, "pdb", args.pdb, args.chain)
        elif structures["selected"]:
            sel = structures["selected"]
            evaluation = pipeline.evaluate(
                gene_id, args.isoform,
                "pdb" if sel["source"] == "pdb" else "alphafold", sel["id"], sel["chain"])

    if args.json:
        print(json.dumps({"mapping": mapping, "structures": structures,
                          "isoform": detail, "evaluation": evaluation}, indent=2))
    else:
        print(format_gene_mapping(mapping))
        if structures:
            print(format_structures(structures))
        if detail:
            print(format_exons(detail, evaluation))
        else:
            print("\nExon table for one isoform:  exonview3d map "
                  f"{args.gene} --isoform <REFSEQ>")

    if not args.json:
        _data_note(pipeline)

    if args.tsv:
        import csv

        with open(args.tsv, "w", newline="") as handle:
            writer = csv.writer(handle, delimiter="\t")
            writer.writerow(["refseq", "aa", "exons", "enactdb_uniprot", "uniprot_declared", "uniprot_best",
                             "step1_identity", "step1_coverage", "step1", "pdb_chains", "pdb_entries", "best_pdb",
                             "best_pdb_method", "step2", "af_model", "af_identity", "af_coverage", "step3", "structure"])
            for r in mapping["isoforms"]:
                s1, s2, s3 = r["step1"], r["step2"], r["step3"]
                b1, b2, b3 = s1.get("best") or {}, s2.get("best") or {}, s3.get("best") or {}
                writer.writerow([
                    r["transcript_id"], r["protein_length"], r["number_of_exons"],
                    r.get("enact_uniprot_id") or "", (s1.get("declared") or {}).get("uniprot_isoform", ""),
                    b1.get("accession", ""), b1.get("identity", ""), b1.get("coverage", ""), s1["status"],
                    s2.get("count", ""), s2.get("entries", ""), f"{b2['pdb_id']}:{b2['chain_id']}" if b2 else "",
                    b2.get("method", ""), s2["status"],
                    b3.get("model_id", ""), b3.get("identity", ""), b3.get("coverage", ""), s3["status"],
                    r["structure"]["source"] or "none"])
        print(f"\nWrote {args.tsv}")

    return 0


# ----------------------------------------------------------------------
# domains
# ----------------------------------------------------------------------

def cmd_domains(args):

    from .report import format_domains

    pipeline = make_pipeline(args, echo=False)
    mapping = pipeline.gene_mapping(args.gene, args.organism)
    gene_id = mapping["gene"]["gene_id"]

    source, structure_id, chain = "pdb", None, args.chain

    if args.no_structure:
        source = None
    elif args.pdb:
        structure_id = args.pdb
        if chain is None:
            candidates = pipeline.structures(gene_id, args.isoform, evaluate=0, best_only=False)["pdb"]
            chain = next((c["chain_id"] for c in candidates if c["pdb_id"].upper() == args.pdb.upper()), None)
    else:
        selected = pipeline.structures(gene_id, args.isoform)["selected"]
        if selected:
            source = "pdb" if selected["source"] == "pdb" else "alphafold"
            structure_id, chain = selected["id"], selected["chain"]

    result = pipeline.domains(gene_id, args.isoform, source or "none", structure_id, chain)

    if args.json:
        print(json.dumps(result, indent=2))
    else:
        print(format_domains(result))
        _data_note(pipeline)

    if args.tsv:
        import csv
        with open(args.tsv, "w", newline="") as handle:
            writer = csv.writer(handle, delimiter="\t")
            writer.writerow(["track", "domain", "name", "residues", "length", "relation", "exons(overlap_aa)",
                             "observed_percent", "exons_total", "G_count", "A_count", "F_count",
                             "other_count", "G_frequency", "A_frequency", "F_frequency"])
            for d in result["domains"]:
                p = d["prevalence"]
                writer.writerow([
                    d["source"], d["id"], d["label"], ",".join(f"{a}-{b}" for a, b in d["segments"]),
                    d["length"], d["relation"],
                    ";".join(f"{e['exon_id']}({e['overlap']})" for e in d["exons"]),
                    d.get("observed_percent", ""), p["total"], p["G"]["count"], p["A"]["count"], p["F"]["count"],
                    p["other"], "" if p["G"]["frequency"] is None else p["G"]["frequency"],
                    "" if p["A"]["frequency"] is None else p["A"]["frequency"],
                    "" if p["F"]["frequency"] is None else p["F"]["frequency"]])
        print(f"Wrote {args.tsv}")

    return 0


# ----------------------------------------------------------------------
# enact
# ----------------------------------------------------------------------

def cmd_enact(args):

    from .enact_export import tables, write_tables
    from .report import format_checks, table

    pipeline = make_pipeline(args, echo=False)
    mapping = pipeline.gene_mapping(args.gene, args.organism)
    export = pipeline.enact_full(mapping["gene"]["gene_id"], args.isoform)

    if args.json:
        print(json.dumps(export, indent=2, ensure_ascii=False))
        return 0

    g = export["gene"]
    print(f"{g['symbol']}  {g['description']}  (ENACTdb gene {g['enact_gene_id']}, NCBI Gene {g['ncbi_gene_id']}, "
          f"{g['organism']}, taxid {g['taxid']})")
    print(f"{g['transcripts']} transcript(s), {g['exon_records']} exon record(s)\n")

    for name, (headers, rows) in tables(export).items():
        print(f"{name}: {len(rows)} row(s), {len(headers)} column(s)")
    print()
    print(table(("TRANSCRIPT", "AA", "EXON_ENTRIES", "G", "A", "F", "U", "D", "T", "M", "R"),
                [(t["transcript_id"], t["protein_length"], len(t["regions"]),
                  *[t["exon_prevalence_counts"].get(k, "-") for k in "GAF"],
                  *[t["exon_scope_counts"].get(k, "-") for k in "UDTMR"]) for t in export["transcripts"]]))
    print()
    print(format_checks(export["checks"], "ENACTdb checks"))

    if args.out:
        for path in write_tables(export, args.out):
            print(f"Wrote {path}")
    else:
        print("\nUse --out DIR to save the tables and enactdb_full.json.")

    return 0


# ----------------------------------------------------------------------
# verify
# ----------------------------------------------------------------------

def cmd_verify(args):

    import csv
    from pathlib import Path

    from .enact_export import write_tables
    from .report import format_checks, format_domains, format_exons, format_gene_mapping, format_structures
    from .verify import failures

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    log = []

    def say(text=""):
        print(text)
        log.append(text)

    pipeline = make_pipeline(args, echo=False)

    say(f"ExonView3D {__version__}  verify {args.gene}")
    mapping = pipeline.gene_mapping(args.gene, args.organism)
    gene_id = mapping["gene"]["gene_id"]
    say(format_gene_mapping(mapping))
    say(format_checks(mapping["checks"], "Mapping checks"))

    export = pipeline.enact_full(gene_id)
    say("\n" + format_checks(export["checks"], "ENACTdb checks"))
    write_tables(export, out / "enactdb")

    isoform = args.isoform
    if not isoform:
        isoform = next((r["transcript_id"] for r in mapping["isoforms"] if r["structure"]["source"]),
                       mapping["isoforms"][0]["transcript_id"])

    evaluate = args.evaluate if args.evaluate == "all" else int(args.evaluate)
    detail = pipeline.isoform_detail(gene_id, isoform)
    structures = pipeline.structures(gene_id, isoform, evaluate=evaluate, best_only=False)
    selected = structures["selected"]
    evaluation = None
    if selected:
        evaluation = pipeline.evaluate(gene_id, isoform, "pdb" if selected["source"] == "pdb" else "alphafold",
                                       selected["id"], selected["chain"])

    say("\n" + format_structures(structures))
    say(format_exons(detail, evaluation))

    source = (selected or {}).get("source") or "none"
    domains = pipeline.domains(gene_id, isoform, source if source != "none" else "none",
                               (selected or {}).get("id"), (selected or {}).get("chain"))
    say(format_domains(domains))

    # every structure of every isoform that has one: AFDB models are checked as well
    all_checks = {"mapping": mapping["checks"], "enactdb": export["checks"], "isoform": detail["checks"],
                  "structures": structures["checks"], "domains": domains["checks"]}
    if evaluation and evaluation.get("checks"):
        all_checks["evaluation"] = evaluation["checks"]

    for tid in [r["transcript_id"] for r in mapping["isoforms"]]:
        models = pipeline.structures(gene_id, tid, evaluate=0)["alphafold_models"]
        for m in models[:1]:
            ev = pipeline.evaluate(gene_id, tid, "alphafold", m["model_id"], "A")
            if ev.get("checks"):
                all_checks[f"alphafold {tid} {m['model_id']}"] = ev["checks"]

    total_passed = sum(c["passed"] for c in all_checks.values())
    total_failed = sum(c["failed"] for c in all_checks.values())
    say(f"\nTOTAL: {total_passed} checks passed, {total_failed} failed")
    for name, c in all_checks.items():
        for item in failures(c):
            say(f"  FAILED [{name}] {item['check']}  ({item['message']})")

    (out / "mapping.json").write_text(json.dumps(mapping, indent=2))
    (out / f"{isoform}_structures.json").write_text(json.dumps(structures, indent=2))
    (out / f"{isoform}_isoform.json").write_text(json.dumps(detail, indent=2))
    if evaluation:
        (out / f"{isoform}_evaluation.json").write_text(json.dumps(evaluation, indent=2))
    (out / f"{isoform}_domains.json").write_text(json.dumps(domains, indent=2))
    (out / "checks.json").write_text(json.dumps(all_checks, indent=2))

    with open(out / f"{isoform}_exons.tsv", "w", newline="") as handle:
        w = csv.writer(handle, delimiter="\t", lineterminator="\n")
        w.writerow(["exon_id", "prevalence", "protein_start", "protein_end", "length", "status", "observed_residues",
                    "identical_residues", "coverage_percent", "identity_percent"])
        status = {e["exon_id"]: e for e in (evaluation or {}).get("exons", [])}
        for e in detail["exons"]:
            ev = status.get(e["exon_id"], {})
            w.writerow([e["exon_id"], e["euid"].get("prevalence", ""), e["protein_start"], e["protein_end"],
                        e["protein_length"], ev.get("status", ""), ev.get("observed_residues", ""),
                        ev.get("identical_residues", ""), ev.get("coverage_percent", ""), ev.get("identity_percent", "")])

    with open(out / f"{isoform}_domains.tsv", "w", newline="") as handle:
        w = csv.writer(handle, delimiter="\t", lineterminator="\n")
        w.writerow(["track", "domain", "name", "residues", "length", "relation", "exons(overlap_aa)", "exons_total",
                    "G_count", "A_count", "F_count", "other_count", "G_frequency", "A_frequency", "F_frequency"])
        for d in domains["domains"]:
            p = d["prevalence"]
            w.writerow([d["source"], d["id"], d["label"], ",".join(f"{a}-{b}" for a, b in d["segments"]), d["length"],
                        d["relation"], ";".join(f"{e['exon_id']}({e['overlap']})" for e in d["exons"]), p["total"],
                        p["G"]["count"], p["A"]["count"], p["F"]["count"], p["other"],
                        *["" if p[k]["frequency"] is None else p[k]["frequency"] for k in "GAF"]])

    (out / "report.txt").write_text("\n".join(log) + "\n")
    manifest = Path(pipeline.data_dir) / "manifest.jsonl"
    if manifest.is_file():
        (out / "downloads_manifest.jsonl").write_text(manifest.read_text())

    say(f"\nWrote {len(list(out.rglob('*')))} files under {out}/  (report.txt is the full log)")
    return 1 if total_failed else 0


# ----------------------------------------------------------------------
# sifts
# ----------------------------------------------------------------------

def cmd_sifts(args):

    from .report import table

    pipeline = make_pipeline(args, echo=False)
    alignment = pipeline.sifts_alignment(args.pdb_id, args.accession, args.chain, args.source)

    if args.json:
        print(json.dumps(alignment.as_dict(), indent=2))
    else:
        meta = alignment.meta
        print(f"SIFTS alignment  {meta['pdb_id']}  chain {meta['chain'] or 'all'}  UniProt {meta['accession']}")
        print(f"source: {meta['source']}   built: {meta['built']}   SIFTS release: {meta.get('sifts_release') or '-'}")
        print(f"rows: {meta['rows']}   observed: {meta['observed']}   identical: {meta['identical']}")
        print(f"file: {alignment.path}")
        print("Fixed: this file is reused as it is; use --refresh to download and write it again.")

        shown = len(alignment.rows) if args.show == "all" else int(args.show)
        if shown and alignment.rows:
            print()
            print(table(
                ("UNP_POS", "UNP_RES", "PDB", "CHAIN", "ASYM", "LABEL_SEQ", "AUTH", "INS", "PDB_RES", "OBS", "SAME"),
                [(r["unp_position"], r["unp_residue"], r["pdb_id"], r["chain_auth"], r["struct_asym_id"],
                  r["label_seq_id"], r["auth_seq_id"], r["ins_code"] or "-", r["pdb_residue"],
                  int(r["observed"]), int(r["identical"])) for r in alignment.rows[:shown]]))
            if shown < len(alignment.rows):
                print(f"... {len(alignment.rows) - shown} more rows (use --show all or --tsv FILE)")
        elif not alignment.rows:
            print("\nNo residues: SIFTS does not map this chain to that UniProt accession.")
        _data_note(pipeline)

    if args.tsv:
        with open(args.tsv, "w") as handle:
            handle.write(alignment.to_tsv())
        print(f"Wrote {args.tsv}", file=sys.stderr)

    return 0


# ----------------------------------------------------------------------
# data
# ----------------------------------------------------------------------

def cmd_data(args):

    from pathlib import Path

    root = Path(args.data_dir or default_data_dir()).expanduser().resolve()
    print(f"Data directory: {root}")

    if not root.is_dir():
        print("It does not exist yet; it is created the first time something is downloaded.")
        return 0

    def size(n):
        for unit in ("B", "KB", "MB", "GB"):
            if n < 1024 or unit == "GB":
                return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
            n /= 1024

    parts = {}
    for path in root.rglob("*"):
        if path.is_file():
            rel = path.relative_to(root).parts
            key = "/".join(rel[:2]) if rel[0] in ("api", "structures") and len(rel) > 2 else rel[0]
            count, total = parts.get(key, (0, 0))
            parts[key] = (count + 1, total + path.stat().st_size)

    print(f"\n{'folder':<28}{'files':>7}{'size':>12}")
    for key in sorted(parts):
        count, total = parts[key]
        print(f"{key:<28}{count:>7}{size(total):>12}")

    manifest = root / "manifest.jsonl"
    if args.list and manifest.is_file():
        lines = manifest.read_text().splitlines()[-args.list:]
        print(f"\nLast {len(lines)} downloads:")
        for line in lines:
            r = json.loads(line)
            print(f"  {r['time']}  {r['service']:<10} HTTP {r['status']}  {size(r['bytes']):>9}  {r['url'][:90]}")

    return 0


# ----------------------------------------------------------------------
# check
# ----------------------------------------------------------------------

def cmd_check(args):

    service = make_service(args)

    checks = [
        ("ENACTdb", lambda: service.enact.get_gene(7157)),
        ("UniProt", lambda: service.uniprot.get_record("P04637")),
        ("AlphaFold DB", lambda: service.alphafold.http.get(
            f"{service.alphafold.BASE_URL}/P04637"
        )),
        ("PDBe", lambda: make_pipeline(args, echo=False).pdbe.best_structures("P04637")),
        ("NCBI Gene", lambda: make_pipeline(args, echo=False).resolve("TP53")),
        ("SIFTS (PDBe)", lambda: make_pipeline(args, echo=False).sifts.http.get(
            "https://www.ebi.ac.uk/pdbe/files/sifts/1tup.xml.gz")),
        ("TED", lambda: make_pipeline(args, echo=False).domain_service.sources.ted("P04637")),
        ("ECOD", lambda: make_pipeline(args, echo=False).domain_service.sources.ecod_pdb("1tup")),
    ]

    failures = 0

    for name, action in checks:

        try:
            action()
            print(f"  ok      {name}")

        except ExonViewError as error:
            failures += 1
            print(f"  FAILED  {name}: {error.message}")

            if error.hint:
                print(f"          {error.hint}")

    if failures:
        print(f"\n{failures} service(s) unreachable.")
        return 1

    print("\nAll services reachable.")
    return 0


# ----------------------------------------------------------------------
# Entry point
# ----------------------------------------------------------------------

def main(argv=None):

    parser = build_parser()
    args = parser.parse_args(argv)

    if not getattr(args, "func", None):
        parser.print_help()
        return 2

    if not args.no_banner and not getattr(args, "json", False):
        banner.show()

    logging.basicConfig(
        level=logging.INFO if args.verbose else logging.WARNING,
        format="%(asctime)s %(name)s: %(message)s",
    )

    try:
        return args.func(args)

    except ExonViewError as error:

        print(f"error: {error.message}", file=sys.stderr)

        if error.hint:
            print(f"hint:  {error.hint}", file=sys.stderr)

        if args.verbose:
            raise

        return 1

    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
