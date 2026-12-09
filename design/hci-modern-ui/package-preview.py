"""Package the exact reviewed static preview; credentials and source files are excluded."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
PROTOTYPE = HERE / 'prototype'


def source_fingerprint():
    checksum = hashlib.sha256()

    def visit(relative):
        path = PROTOTYPE / relative
        if path.is_dir():
            for child in sorted(path.iterdir(), key=lambda p: p.name):
                visit(relative / child.name)
        else:
            checksum.update((relative.as_posix() + '\n').encode())
            checksum.update(path.read_bytes().replace(b'\r\n', b'\n'))

    for relative in ['src', 'index.html', 'local-preview.tsx', 'vite.config.mjs', 'tsconfig.preview.json']:
        visit(Path(relative))
    return checksum.hexdigest()


def package():
    evidence = json.loads((HERE / 'verification.json').read_text())
    fingerprint = source_fingerprint()
    if evidence['sourceFingerprint'] != fingerprint or not evidence['verdict'].startswith('READY_FOR_'):
        raise SystemExit('The preview review does not match the current source.')
    if '/hci-preview/#/' not in evidence['target']:
        raise SystemExit('Verify the hosted build before packaging it.')
    for key in ['adminWorkflow', 'originalRegression', 'newDialogLayouts']:
        result = evidence[key]
        if result.get('failure') or not result.get('verdict', '').startswith('PASSED'):
            raise SystemExit('Required browser verification did not pass.')
    if subprocess.check_output(['git', 'status', '--porcelain', '--untracked-files=no'], cwd=REPO).strip():
        raise SystemExit('Commit the reviewed changes before packaging.')
    commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=REPO, text=True).strip()
    output = REPO / '.local-dev' / 'hci-preview-publication'
    output.mkdir(parents=True, exist_ok=True)
    dist = PROTOTYPE / 'dist'
    if '/hci-preview/assets/' not in (dist / 'index.html').read_text():
        raise SystemExit('Build the preview with --base /hci-preview/.')
    files = {}
    for path in sorted(dist.rglob('*')):
        if path.is_dir():
            continue
        relative = path.relative_to(dist).as_posix()
        if path.is_symlink() or path.suffix not in {'.html', '.css', '.js', '.png'}:
            raise SystemExit('An unexpected file is present in the public build.')
        files[relative] = hashlib.sha256(path.read_bytes()).hexdigest()
    manifest = {'commit': commit, 'sourceFingerprint': fingerprint,
                'builderSource': evidence['source'], 'previewOnly': True,
                'review': {'status': 'PASSED', **evidence['summary']}, 'files': files}
    archive = output / (commit[:12] + '.tar.gz')
    with tempfile.TemporaryDirectory(prefix='preview-package-', dir=output) as temporary:
        staging = Path(temporary)
        shutil.copytree(dist, staging, dirs_exist_ok=True)
        (staging / 'release.json').write_text(json.dumps(manifest, indent=2))
        with tarfile.open(archive, 'w:gz') as package_file:
            for path in sorted(staging.rglob('*')):
                if path.is_file():
                    package_file.add(path, arcname=path.relative_to(staging).as_posix(), recursive=False)
    result = {'archive': str(archive), 'sha256': hashlib.sha256(archive.read_bytes()).hexdigest(),
              'commit': commit, 'sourceFingerprint': fingerprint, 'files': len(files)}
    (output / 'package.json').write_text(json.dumps(result, indent=2))
    print(json.dumps(result))


if __name__ == '__main__':
    package()
