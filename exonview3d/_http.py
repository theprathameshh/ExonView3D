"""Thin wrapper around requests that raises ExonViewError subclasses.

When a DataStore is attached, every successful response is kept on disk and reused
(see datastore.py).
"""

import requests

from .errors import CertificateError, UpstreamError

from . import __version__

USER_AGENT = f"ExonView3D/{__version__}"

SSL_HINT = (
    "The TLS certificate of the remote server could not be verified. "
    "If your network uses a custom or incomplete certificate chain, pass "
    "--ca-bundle /path/to/bundle.pem (or set EXONVIEW3D_CA_BUNDLE). "
    "See the 'Troubleshooting' section of the README."
)


class StoredResponse:
    """A response replayed from the data directory."""

    def __init__(self, status_code, content):
        self.status_code = status_code
        self.content = content
        head = content.lstrip()[:5]
        kind = ("application/json" if head[:1] in (b"{", b"[") else
                "application/xml" if head[:5] == b"<?xml" else "text/plain")
        self.headers = {"Content-Type": kind}
        self.from_cache = True

    @property
    def text(self):
        return self.content.decode("utf-8", errors="replace")

    def json(self):
        import json
        return json.loads(self.content)


class HttpClient:

    def __init__(self, service, ca_bundle=None, timeout=30, session=None,
                 accept="application/json", store=None):

        self.service = service
        self.ca_bundle = ca_bundle
        self.timeout = timeout
        self.store = store

        self.session = session or requests.Session()
        self.session.headers.update({
            "Accept": accept,
            "User-Agent": USER_AGENT,
        })

    def get(self, url, params=None, allow_404=False, cache=True):
        """GET a URL. Returns None for 404 when allow_404 is set.

        cache=False skips the data directory (used for files the caller stores itself).
        """

        use_store = self.store is not None and cache

        if use_store:
            hit = self.store.lookup(self.service, url, params)
            if hit is not None:
                status, content = hit
                if status == 404:
                    if allow_404:
                        return None
                    raise UpstreamError(f"{self.service} returned HTTP 404.")
                return StoredResponse(status, content)
            if self.store.offline:
                raise UpstreamError(
                    f"{self.service}: {url} is not in the data directory and --offline is set.",
                    hint="Run once without --offline to download it.",
                )

        kwargs = {"params": params, "timeout": self.timeout}

        # Leave verify unset by default so REQUESTS_CA_BUNDLE is honoured.
        if self.ca_bundle:
            kwargs["verify"] = self.ca_bundle

        try:
            response = self.session.get(url, **kwargs)

        except requests.exceptions.SSLError as error:
            raise CertificateError(
                f"Could not verify the {self.service} server certificate.",
                hint=SSL_HINT,
            ) from error

        except requests.exceptions.Timeout as error:
            raise UpstreamError(
                f"{self.service} did not respond in time.",
                hint="Check your connection and try again.",
            ) from error

        except requests.exceptions.RequestException as error:
            raise UpstreamError(
                f"Could not connect to {self.service}.",
                hint="Check your internet connection and try again.",
            ) from error

        if use_store and response.status_code in (200, 404):
            headers = getattr(response, "headers", None) or {}
            self.store.save(self.service, url, params, response.status_code,
                            response.content if response.status_code == 200 else b"",
                            headers.get("Content-Type", ""))

        if response.status_code == 404 and allow_404:
            return None

        if response.status_code >= 400:
            raise UpstreamError(
                f"{self.service} returned HTTP {response.status_code}."
            )

        return response
