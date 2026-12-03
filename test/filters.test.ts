import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Environment } from '../src/index.ts';

const env = new Environment();
const r = (src: string, vars: Record<string, unknown> = {}) => env.renderString(src, vars);

describe('string filters', () => {
  test('case', () => assert.equal(r('{{ "hello world"|title }} {{ "hELLO"|capitalize }} {{ "a"|upper }}'), 'Hello World Hello A'));
  test('trim / replace / cut', () => assert.equal(r('{{ "  x  "|trim }}|{{ "aaa"|replace("a", "b", 2) }}|{{ "a-b-c"|cut("-") }}'), 'x|bba|abc'));
  test('split trims and drops empties like Jinjava', () => assert.equal(r('{{ "a, b,,c"|split(",") }}'), '[a, b, c]'));
  test('truncate', () => {
    assert.equal(r('{{ "The quick brown fox"|truncate(12) }}'), 'The quick ...');
    assert.equal(r('{{ "The quick brown fox"|truncate(12, true) }}'), 'The quick br...');
    assert.equal(r('{{ "Supercalifragilistic"|truncate(5) }}'), 'S...');
    assert.equal(r('{{ "short"|truncate(12) }}'), 'short');
  });
  test('truncatehtml keeps tags balanced', () => assert.equal(r('{{ "<p>Hello <b>big world</b></p>"|truncatehtml(9) }}'), '<p>Hello <b>...</b></p>'));
  test('striptags', () => assert.equal(r('{{ "<p>a  <b>b</b></p>"|striptags }}'), 'a b'));
  test('wordcount', () => assert.equal(r('{{ "one two  three"|wordcount }}'), '3'));
  test('format', () => assert.equal(r('{{ "%s is %d"|format("x", 4) }}'), 'x is 4'));
  test('indent', () => assert.equal(r('{{ "a\nb"|indent(2) }}'), 'a\n  b'));
  test('urlize', () => assert.equal(r('{{ "see https://x.io now"|urlize }}'), 'see <a href="https://x.io">https://x.io</a> now'));
  test('regex_replace', () => assert.equal(r('{{ "a1b22"|regex_replace("[0-9]+", "#") }}'), 'a#b#'));
});

describe('escaping', () => {
  test('escape / safe', () => assert.equal(r('{{ "<a>"|escape }}'), '&lt;a&gt;'));
  test('urlencode (Java URLEncoder rules)', () => assert.equal(r('{{ "a b&c/d"|urlencode }} {{ {"q": "x y"}|urlencode }}'), 'a+b%26c%2Fd q=x+y'));
  test('xmlattr (Jinjava joins with newlines and keeps nulls)', () => assert.equal(r('<a{{ {"href": "/x", "skip": none}|xmlattr }}>'), '<a href="/x"\nskip="">'));
  test('tojson / fromjson', () => assert.equal(r('{{ {"a": [1, "b"]}|tojson }} {{ (\'{"x": 2}\'|fromjson).x }}'), '{"a":[1,"b"]} 2'));
});

describe('numbers', () => {
  test('int / float', () => assert.equal(r('{{ "42"|int }} {{ "x"|int(7) }} {{ "1.5"|float + 1 }}'), '42 7 2.5'));
  test('round', () => assert.equal(r('{{ 2.5|round }} {{ 3.14159|round(2) }} {{ 2.1|round(0, "ceil") }}'), '3 3.14 3'));
  test('HubL math filters', () => assert.equal(r('{{ 5|add(3) }} {{ 4|multiply(2.5) }} {{ 9|divide(3) }} {{ 5|divide(2) }} {{ 10|divisible(5) }}'), '8 10.0 3 3 true'));
  test('filesizeformat', () => assert.equal(r('{{ 1500|filesizeformat }} {{ 2048|filesizeformat(true) }}'), '1.5 KB 2.0 KiB'));
  test('format_number', () => assert.equal(r('{{ 1234567.891|format_number }}'), '1,234,567.891'));
  test('format_currency_value', () => assert.equal(r('{{ 1234.5|format_currency_value("en-US", "USD") }}'), '$1,234.50'));
});

describe('sequences', () => {
  const people = [{ n: 'b', age: 30, team: 'x' }, { n: 'a', age: 20, team: 'y' }, { n: 'c', age: 40, team: 'x' }];
  test('length / first / last', () => assert.equal(r('{{ l|length }} {{ l|first }} {{ l|last }}', { l: [1, 2, 3] }), '3 1 3'));
  test('join with attribute', () => assert.equal(r('{{ p|join(", ", "n") }}', { p: people }), 'b, a, c'));
  test('sort by attribute', () => assert.equal(r('{{ p|sort(false, false, "age")|map(attribute="n")|join }}', { p: people }), 'abc'));
  test('sort reverse', () => assert.equal(r('{{ [3,1,2]|sort(true) }}'), '[3, 2, 1]'));
  test('selectattr / rejectattr', () => {
    assert.equal(r('{{ p|selectattr("team", "equalto", "x")|map(attribute="n")|join }}', { p: people }), 'bc');
    assert.equal(r('{{ p|rejectattr("age", "gt", 25)|map(attribute="n")|join }}', { p: people }), 'a');
  });
  test('select / reject with tests', () => assert.equal(r('{{ range(6)|select("odd")|list }} {{ range(4)|reject("even")|list }}'), '[1, 3, 5] [1, 3]'));
  test('map with filter', () => assert.equal(r('{{ ["a","b"]|map("upper")|join }}'), 'AB'));
  test('groupby', () => assert.equal(r('{% for g in p|groupby("team") %}{{ g.grouper }}:{{ g.list|length }};{% endfor %}', { p: people }), 'x:2;y:1;'));
  test('batch pads with null; slice makes chunks of N (Jinjava)', () => assert.equal(r('{{ range(5)|batch(2) }} {{ range(5)|slice(2) }}'), '[[0, 1], [2, 3], [4, null]] [[0, 1], [2, 3], [4]]'));
  test('unique / sum', () => assert.equal(r('{{ [1,2,2,3]|unique }} {{ [1,2,3]|sum }} {{ [1.5, 2.5]|sum }}'), '[1, 2, 3] 6 4.0'));
  test('set operations', () => assert.equal(r('{{ [1,2]|union([2,3]) }} {{ [1,2]|intersect([2,3]) }} {{ [1,2]|difference([2,3]) }} {{ [1,2]|symmetric_difference([2,3]) }}'), '[1, 2, 3] [2] [1] [1, 3]'));
  test('dictsort', () => assert.equal(r('{% for k, v in {"b": 1, "a": 2}|dictsort %}{{ k }}{% endfor %}'), 'ab'));
  test('reverse', () => assert.equal(r('{{ "abc"|reverse }} {{ [1,2]|reverse }}'), 'cba [2, 1]'));
});

describe('data filters', () => {
  test('default', () => assert.equal(r('{{ x|default("d") }} {{ ""|default("d") }} {{ ""|default("d", true) }}'), 'd  d'));
  test('pprint', () => assert.equal(r('{{ "x"|pprint }} {{ 3|pprint }}'), '(String: x) (Long: 3)'));
  test('md5', () => assert.equal(r('{{ "hello"|md5 }}'), '5d41402abc4b2a76b9719d911017c592'));
  test('render', () => assert.equal(r('{{ "{{ 1 + 1 }}"|render }}'), '2'));
  test('unknown filter warns and renders nothing', () => {
    const res = env.fromString('[{{ "x"|nope }}]').renderWithDetails();
    assert.equal(res.output, '[]');
    assert.match(res.warnings[0].message, /Unknown filter/);
  });
});

describe('dates', () => {
  const ts = Date.UTC(2026, 11, 3, 17, 5, 9); // Thu 3 Dec 2026 17:05:09 UTC
  test('datetimeformat (strftime)', () => assert.equal(r('{{ t|datetimeformat("%Y-%m-%d %H:%M:%S %a %B") }}', { t: ts }), '2026-12-03 17:05:09 Thu December'));
  test('datetimeformat with timezone', () => assert.equal(r('{{ t|datetimeformat("%H:%M %z", "America/New_York") }}', { t: ts }), '12:05 -0500'));
  test('format_date styles', () => {
    assert.equal(r('{{ t|format_date }}', { t: ts }), 'Dec 3, 2026');
    assert.equal(r('{{ t|format_date("long") }}', { t: ts }), 'December 3, 2026');
    assert.equal(r('{{ t|format_date("yyyy/MM/dd EEEE") }}', { t: ts }), '2026/12/03 Thursday');
  });
  test('format_time', () => assert.equal(r('{{ t|format_time("h:mm a") }}', { t: ts }), '5:05 PM'));
  test('unixtimestamp and plus_time', () => assert.equal(r('{{ t|plus_time(1, "days")|unixtimestamp - t }}', { t: ts }), '86400000'));
  test('strtotime', () => assert.equal(r('{{ "2026-12-03 10:00 +0000"|strtotime("yyyy-MM-dd HH:mm Z")|unixtimestamp }}'), String(Date.UTC(2026, 11, 3, 10))));
  test('strtotime without a zone fails like HubSpot', () => {
    const res = env.fromString('[{{ "2026-12-03"|strtotime("yyyy-MM-dd")|unixtimestamp }}]').renderWithDetails();
    assert.equal(res.output, '[]');
    assert.match(res.warnings[0].message, /no timezone/);
  });
  test('between_times', () => assert.equal(r('{{ a|between_times(b, "days") }}', { a: ts, b: ts + 3 * 86400000 }), '3'));
});
