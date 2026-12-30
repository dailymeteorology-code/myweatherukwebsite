/* What an update restarts the site for (deploy/oracle/needs-restart.mjs): not for the page alone. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { callsForRestart, used } from '../deploy/oracle/needs-restart.mjs';

const files = used('server/index.js');

test('a change of the page, its words and the version number needs no restart', () => {
  assert.deepEqual(callsForRestart(['version.json', 'VERSIONS.md', 'package.json', 'package-lock.json', 'tools/i18n/strings.json', 'src/lib/i18n/strings/de.json',
    'src/pages/ModelData.jsx', 'src/components/location/glance/glance.css', 'server/runWatch.test.js', 'tools/tcm-nova/route_ci.py'], files), []);
});
test('what the running site has read does', () => {
  const real = ['server/index.js', 'server/modelData.js', 'server/runWatch.js', 'src/lib/modelGrids.js', 'src/lib/warningRules.js', 'src/lib/ukvLocation.js', 'tools/modeldata/mdata/worker.py', 'server/runClock.first.json'];
  assert.deepEqual(callsForRestart(real, files), real);
});
