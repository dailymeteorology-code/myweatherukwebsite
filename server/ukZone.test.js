/* The UK's clock in the admin's date fields: what is typed there is UK time wherever the computer stands, and what is kept is the moment. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fromUkInput, toUkInput, ukZone } from '../src/lib/ukZone.js';

test('a time typed into a date field is UK time, winter and summer', () => {
  assert.equal(fromUkInput('2026-12-29T09:30'), '2026-12-29T09:30:00.000Z');
  assert.equal(fromUkInput('2026-07-01T09:30'), '2026-07-01T08:30:00.000Z');
  assert.equal(toUkInput('2026-12-29T09:30:00Z'), '2026-12-29T09:30');
  assert.equal(toUkInput('2026-07-01T08:30:00Z'), '2026-07-01T09:30');
  assert.equal(toUkInput('2026-07-31T23:30:00Z'), '2026-08-01T00:30');                       // the next day, and the next month, by the UK's clock
});

test('what is read out of a field goes back in as the same moment, over both nights the clocks change', () => {
  for (const [from, hours] of [['2027-03-27T12:00:00Z', 30], ['2026-10-24T12:00:00Z', 30]]) {
    for (let m = 0; m <= hours * 60; m += 15) {
      const at = new Date(Date.parse(from) + m * 60e3), back = new Date(fromUkInput(toUkInput(at)));
      /* 01:00 to 01:59 comes twice on the October night: the field cannot tell the two apart, so the second reading is allowed there */
      const twice = at >= new Date('2026-10-25T00:00:00Z') && at < new Date('2026-10-25T02:00:00Z');
      assert.ok(+back === +at || (twice && Math.abs(back - at) === 3600e3), `${at.toISOString()} came back as ${back.toISOString()}`);
      assert.equal(toUkInput(back), toUkInput(at), at.toISOString());
    }
  }
  assert.equal(ukZone('2027-03-28T00:59:00Z') + ukZone('2027-03-28T01:00:00Z'), 'GMTBST');
  assert.equal(ukZone('2026-10-25T00:59:00Z') + ukZone('2026-10-25T01:00:00Z'), 'BSTGMT');
});

test('an hour that does not exist (the March night) still becomes a moment, and an empty field none', () => {
  const at = fromUkInput('2027-03-28T01:30');
  assert.ok(['2027-03-28T00:30:00.000Z', '2027-03-28T01:30:00.000Z'].includes(at), at);
  assert.deepEqual([fromUkInput(''), fromUkInput(null), fromUkInput('soon'), toUkInput(null), toUkInput(''), toUkInput('soon')], [null, null, null, '', '', '']);
});
