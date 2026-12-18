import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';

// Exercise the registered Bases views, including updates from the Properties menu.
class Element {
  children = [];
  doc = {};
  style = {};
  constructor({ cls, attr, text } = {}) {
    this.cls = cls;
    this.attr = attr ?? {};
    this.textContent = text ?? '';
  }
  createEl(tag, opts) {
    const child = new Element(opts);
    child.remove = () => this.children.splice(this.children.indexOf(child), 1);
    this.children.push(child);
    return child;
  }
  createDiv(opts) { return this.createEl('div', opts); }
  createSpan(opts) { return this.createEl('span', opts); }
  empty() { this.children = []; }
  appendText(text) { this.textContent += text; }
  setText(text) { this.textContent = text; }
  setAttribute(name, value) { this.attr[name] = value; }
  classes = new Set();
  addClass(cls) { this.classes.add(cls); }
  toggleClass() {}
  querySelector() { return null; }
  querySelectorAll(selector) {
    return this.children.flatMap(el => [ ...('.' + el.cls === selector ? [el] : []), ...el.querySelectorAll(selector) ]);
  }
}
class ListValue {
  constructor(items) { this.items = items; }
  length() { return this.items.length; }
  get(i) { return this.items[i]; }
}
class LinkValue {
  static parseFromString() { return null; }
  renderTo(el) { el.appendText('Studio'); }
}
const views = new Map();
const obsidian = {
  Plugin: class {
    registerHoverLinkSource() {}
    registerBasesView(id, view) { views.set(id, view); }
  },
  BasesView: class {
    constructor(controller) { Object.assign(this, controller); }
    register() {}
    registerDomEvent() {}
  },
  Modal: class {}, Platform: {}, NullValue: class {}, StringValue: class {}, LinkValue, ListValue,
  parsePropertyId: id => ({ type: 'note', name: id.slice(5) }), setIcon() {},
};
const { outputFiles } = buildSync({
  entryPoints: [fileURLToPath(new URL('../main.ts', import.meta.url))],
  bundle: true, write: false, format: 'cjs', external: ['obsidian'],
});
const mod = {};
runInNewContext(outputFiles[0].text, { module: mod, require: () => obsidian });
new mod.exports.default().onload();

function fixture(suffix = '') {
  const values = {
    'note.title': 'Meeting', 'note.location': new LinkValue(), 'note.blank': '  ',
    'note.people': new ListValue(['Eva', 'Sam']), 'formula.count': { toString: () => '0' },
  };
  const settings = { dateProperty: 'note.date', titleProperty: 'note.title' };
  const entry = { file: { path: 'Event.md', basename: 'Event' }, getValue: id => values[id] ?? null };
  const root = new Element();
  const view = views.get('just-simple-calendar' + suffix).factory({
    config: {
      get: key => settings[key], getAsPropertyId: key => settings[key] ?? null,
      getOrder: () => settings.order, getDisplayName: id => id === 'note.location' ? 'Place' : id,
    },
    app: { metadataCache: { getFileCache: () => ({ frontmatter: { date: '2026-12-18' } }) } },
    data: { data: [entry] },
  }, root);
  view.shownMonth = new Date(2026, 11, 18, 12);
  return (order, showProperties) => {
    Object.assign(settings, { order, showProperties });
    view.onDataUpdated();
    const [note] = root.querySelectorAll('.jsc-note');
    const week = root.querySelectorAll('.jsc-week').find(row => row.children.includes(note));
    return { note, week, label: note.attr['aria-label'], tooltip: note.title, lines: note.querySelectorAll('.jsc-detail').map(el => el.textContent) };
  };
}

test('existing views do not expose stored properties until enabled', () => {
  const render = fixture();
  for (const enabled of [undefined, true, false]) {
    const { lines, tooltip } = render(['note.location'], enabled);
    assert.deepEqual(lines, enabled ? ['Studio'] : []);
    assert.equal(tooltip.includes('Place: Studio'), !!enabled);
  }
});

test('only visible details affect event and week layout when properties change', () => {
  const render = fixture();
  for (const [order, enabled, expected] of [
    [['note.location', 'note.blank'], true, true],
    [['note.blank', 'note.missing'], true, false],
    [['note.location'], false, false],
    [['formula.count'], true, true],
  ]) {
    const { note, week } = render(order, enabled);
    assert.equal(note.classes.has('jsc-with-details'), expected);
    assert.equal(week.classes.has('jsc-with-details'), expected);
  }
});

test('native order, lists, link labels, zero and empty values update without duplicating titles', () => {
  const render = fixture('-agenda');
  const { lines, label } = render(['file.name', 'note.title', 'note.people', 'note.blank', 'note.location', 'note.missing', 'formula.count'], true);
  assert.deepEqual(lines, ['Eva, Sam', 'Studio', '0']);
  assert.match(label, /Meeting.*\n.*Eva, Sam\nPlace: Studio/);
  assert.deepEqual(render(['note.location', 'note.people'], true).lines, ['Studio', 'Eva, Sam']);
  assert.deepEqual(render([], true).lines, []);
});

test('linear bars stay compact but retain property names and values for assistive technology', () => {
  const { note, week, lines, label, tooltip } = fixture('-linear')(['note.location'], true);
  assert.equal(note.classes.has('jsc-with-details'), false);
  assert.equal(week.classes.has('jsc-with-details'), false);
  assert.deepEqual(lines, []);
  assert.match(tooltip, /Place: Studio/);
  assert.equal(label, tooltip);
});
