import assert from 'node:assert/strict';
import test from 'node:test';
import { races } from '../sail/race-profiles.js';
import { comparison, editions, sources } from '../sail/race-rules/rules.js';

test('matrix columns match the named editions in the race planner', () => {
  assert.deepEqual(
    editions.map(({ id }) => id),
    Object.keys(races).filter((id) => id !== 'other')
  );
  for (const { id, name, year, route, list } of editions) {
    assert.equal(name + ' ' + year, races[id].name);
    assert.equal(route.replace(' → ', ' to '), races[id].route);
    assert.equal(new URL(list).protocol, 'https:');
  }
});

for (const hull of ['mono', 'multi']) {
  test(hull + ' comparison has official page references for all three races in every row', () => {
    const rows = comparison(hull);
    assert.equal(new Set(rows.map((r) => r.title)).size, 9);
    assert.deepEqual([...new Set(rows.map((r) => r.topic))], ['Power', 'Navigation', 'Communications']);
    const documents = [
      [sources.tp, hull === 'multi' ? sources.oceanMulti : sources.ocean, sources.rrs],
      [sources.si, hull === 'multi' ? sources.pcerMulti : sources.pcer],
      [sources.solo, sources.soloNotice, sources.rrs]
    ];
    for (const row of rows) {
      assert.equal(row.cells.length, editions.length);
      row.cells.forEach(({ lead, detail, refs }, i) => {
        assert.ok(lead && detail && refs.length, row.title + ' ' + editions[i].name);
        for (const { rule, document, page, href } of refs) {
          assert.match(rule, /^(NOR|SER|PCER|SI|RRS) \d/);
          assert.ok(Number.isInteger(page) && page > 0);
          const source = documents[i].find(([title]) => title === document);
          assert.ok(source, document + ' for ' + editions[i].name);
          assert.equal(href, source[1] + '#page=' + page);
          assert.equal(new URL(href).protocol, 'https:');
        }
      });
    }
  });
}

test('hull selection changes the equipment rules and keeps the two battery thresholds distinct', () => {
  const entry = (hull, icon, col) => comparison(hull).find((r) => r.icon === icon).cells[col];
  for (const [hull, section, page] of [
    ['mono', '3.9.4', 8],
    ['multi', '3.9.d', 10]
  ]) {
    const backup = entry(hull, 'battery', 1);
    assert.equal(backup.refs[0].rule, 'PCER ' + section);
    assert.equal(backup.refs[0].page, page);
    assert.match(backup.detail, /starting battery.*12 Ah/);
    assert.match(entry(hull, 'battery', 2).lead, /120 Ah total/);
    assert.equal(entry(hull, 'charge', 0).refs[0].page, hull === 'multi' ? 2 : 3);
  }
  assert.match(entry('multi', 'phone', 1).detail, /Iridium.*Inmarsat.*Starlink/);
  assert.notEqual(entry('multi', 'phone', 1).detail, entry('mono', 'phone', 1).detail);
  assert.deepEqual(
    comparison('mono').map((r) => r.cells[2]),
    comparison('multi').map((r) => r.cells[2])
  );
});
