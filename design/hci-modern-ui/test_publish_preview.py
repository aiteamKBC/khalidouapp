"""Linux-only publication failure checks; every filesystem target is temporary."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('publisher', Path(__file__).with_name('publish-preview.py'))
publisher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(publisher)


class PublicationRecovery(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='khaliduo-preview-test-')
        self.addCleanup(self.temporary.cleanup)
        self.folder = Path(self.temporary.name)
        self.root = self.folder / 'previews'
        self.old = self.root / 'releases' / 'old'
        self.old.mkdir(parents=True)
        (self.root / 'current').symlink_to(self.old, target_is_directory=True)
        self.vhost = self.folder / 'vhost.conf'
        self.original = b'context / {\n type proxy\n handler existing-app\n}\n'
        self.vhost.write_bytes(self.original)
        self.vhost.chmod(0o640)
        self.commit = 'a' * 40
        payload = b'<!doctype html><title>Preview</title>'
        manifest = {'commit': self.commit, 'sourceFingerprint': 'b' * 64,
                    'review': {'status': 'PASSED'},
                    'files': {'index.html': hashlib.sha256(payload).hexdigest()}}
        staging = self.folder / 'package'
        staging.mkdir()
        (staging / 'index.html').write_bytes(payload)
        (staging / 'release.json').write_text(json.dumps(manifest))
        self.archive = self.folder / 'preview.tar.gz'
        with tarfile.open(self.archive, 'w:gz') as package:
            for path in staging.iterdir():
                package.add(path, arcname=path.name)
        self.checksum = hashlib.sha256(self.archive.read_bytes()).hexdigest()
        for name, value in [('ROOT', self.root), ('VHOST', self.vhost),
                            ('BACKUPS', self.folder / 'backups')]:
            scope = patch.object(publisher, name, value)
            scope.start()
            self.addCleanup(scope.stop)

    def assert_restored(self):
        self.assertEqual(self.vhost.read_bytes(), self.original)
        self.assertEqual(self.vhost.stat().st_mode & 0o777, 0o640)
        self.assertEqual((self.root / 'current').resolve(), self.old)

    def test_checksum_rejection_does_not_touch_site(self):
        with self.assertRaisesRegex(ValueError, 'checksum'):
            publisher.publish(self.archive, '0' * 64, self.commit)
        self.assert_restored()

    @patch.object(publisher, 'health')
    @patch.object(publisher, 'service_identity', return_value='unchanged')
    def test_failed_configuration_restores_without_reload(self, *_):
        with patch.object(publisher.subprocess, 'run', return_value=subprocess.CompletedProcess([], 1, b'', b'bad config')) as run:
            with self.assertRaisesRegex(RuntimeError, 'configuration'):
                publisher.publish(self.archive, self.checksum, self.commit)
        self.assert_restored()
        self.assertEqual(run.call_count, 1)

    @patch.object(publisher, 'health')
    @patch.object(publisher, 'service_identity', return_value='unchanged')
    def test_failed_artifact_probe_restores_after_reload(self, *_):
        def response(url):
            return (self.root / 'current' / ('release.json' if 'release.json' in url else 'index.html')).read_bytes()
        with patch.object(publisher, 'get', side_effect=response), \
             patch.object(publisher.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, b'', b'')) as run:
            with patch.object(publisher, 'digest', wraps=publisher.digest) as checksum:
                # The actual extraction and manifest hashes run; only the HTTP bytes differ.
                with patch.object(publisher, 'get', side_effect=lambda u: response(u) if 'release.json' in u else b'wrong generation'):
                    with self.assertRaisesRegex(RuntimeError, 'Served artifact'):
                        publisher.publish(self.archive, self.checksum, self.commit)
        self.assert_restored()
        self.assertEqual([call.args[0] for call in run.call_args_list].count(['systemctl', 'reload', 'lsws']), 2)


if __name__ == '__main__':
    unittest.main(verbosity=2)
