"""Content-versioned public frontend assets, never academic responses.

All relative module imports inherit the same graph fingerprint. A mismatched
version is rejected instead of silently serving incompatible dependencies.
The immutable runtime snapshot stays in memory (only the explicit public files).
"""
import hashlib
from functools import lru_cache
from pathlib import Path

from django.conf import settings

PUBLIC_ASSETS = frozenset({
    'app.js', 'styles.css', 'documents.js', 'workflow.js', 'setup.js',
    'proposal.js', 'setup-policy.js', 'coordination.js',
    'offering-management.js', 'document-requirements.js', 'course-management.js',
    'faculty-reference.js', 'prc.js', 'student-home.js', 'workspace-request.js',
})


def graph_fingerprint(assets):
    digest = hashlib.sha256()
    for name, content in sorted(assets.items()):
        digest.update(name.encode('utf-8') + b'\0')
        digest.update(hashlib.sha256(content).digest())
    return digest.hexdigest()


@lru_cache(maxsize=1)
def snapshot():
    directory = Path(settings.BASE_DIR) / 'frontend'
    assets = {name: (directory / name).read_bytes() for name in PUBLIC_ASSETS}
    return graph_fingerprint(assets), assets


def asset_url(name):
    if name not in PUBLIC_ASSETS:
        raise ValueError('Not a public frontend asset')
    version, _ = snapshot()
    return f'/demo-assets/{version}/{name}'
