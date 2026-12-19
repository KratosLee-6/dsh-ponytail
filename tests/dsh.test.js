const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const moduleUrl = pathToFileURL(path.join(__dirname, '..', 'dsh', 'index.mjs')).href;
const load = () => import(moduleUrl);

function makeCtx() {
  const sections = new Map();
  const commands = new Map();
  const skills = new Map();
  const listeners = new Map();
  const disposers = [];
  const ctx = {
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
      return dispose;
    },
    inject(_deps, cb) {
      cb(ctx);
    },
    on(event, handler) {
      listeners.set(event, handler);
      return () => listeners.delete(event);
    },
    systemPrompt: {
      getSectionOrder: () => 500,
      section(definition) {
        sections.set(definition.name, definition);
        return () => sections.delete(definition.name);
      },
    },
    commands: {
      register(definition) {
        commands.set(definition.name, definition);
        return () => commands.delete(definition.name);
      },
    },
    skills: {
      register(definition) {
        skills.set(definition.name, definition);
        return () => skills.delete(definition.name);
      },
    },
  };
  return {
    ctx, sections, commands, skills, listeners,
    emit(event, ...args) { return listeners.get(event)?.(...args); },
    disposeAll: () => { for (const d of disposers.splice(0)) d(); },
  };
}

function sectionText(section, session) {
  return section.text({ agent: { session } });
}

test('loads all seven bundled skills with upstream frontmatter', async () => {
  const { loadSkills } = await load();
  const skills = loadSkills();
  assert.deepEqual(skills.map(s => s.name), [
    'ponytail', 'ponytail-audit', 'ponytail-debt', 'ponytail-gain',
    'ponytail-help', 'ponytail-review', 'ponytail-task-to-pr',
  ]);
  const byName = Object.fromEntries(skills.map(s => [s.name, s]));
  assert.match(byName['ponytail-review'].description, /Quality review of a change/);
  assert.match(byName['ponytail-review'].content, /^Review a change like the senior developer/);
  assert.deepEqual(byName['ponytail-task-to-pr'].invocation, { modelInvocable: false, userInvocable: true });
  assert.deepEqual(byName['ponytail'].invocation, { modelInvocable: false, userInvocable: false });
  assert.deepEqual(byName['ponytail-review'].invocation, { modelInvocable: true, userInvocable: true });
});

test('injects the active level instructions and drops them when off', async () => {
  const { apply } = await load();
  const mock = makeCtx();
  apply(mock.ctx, {});
  const section = mock.sections.get('ponytail:instructions');
  assert.ok(section, 'section registered');
  const session = {};
  const full = sectionText(section, session);
  assert.match(full, /PONYTAIL MODE ACTIVE — level: full/);
  assert.match(full, /\*\*full\*\*/);
  assert.doesNotMatch(full, /\*\*ultra\*\*/);

  const command = mock.commands.get('ponytail');
  assert.equal(command.handler({ agent: { session }, rawInput: ' lite ' }).kind, 'success');
  const lite = sectionText(section, session);
  assert.match(lite, /level: lite/);
  assert.match(lite, /\*\*lite\*\*/);
  assert.doesNotMatch(lite, /\*\*full\*\*/);

  command.handler({ agent: { session }, rawInput: 'off' });
  assert.equal(sectionText(section, session), '');
  mock.disposeAll();
  assert.equal(mock.sections.size, 0);
  assert.equal(mock.commands.size, 0);
  assert.equal(mock.skills.size, 0);
});

test('/ponytail grammar, status, default persistence, and errors', async () => {
  const { apply } = await load();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ponytail-dsh-'));
  const previous = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = tmp;
  try {
    const mock = makeCtx();
    apply(mock.ctx, {});
    const command = mock.commands.get('ponytail');
    const session = {};
    assert.equal(command.handler({ agent: { session }, rawInput: 'status' }).text, 'Ponytail: current full • default full');
    assert.equal(command.handler({ agent: { session }, rawInput: '' }).text, 'Ponytail: current full • default full');
    assert.equal(command.handler({ agent: { session }, rawInput: 'ultra' }).text, 'Ponytail mode set to ultra.');
    assert.equal(command.handler({ agent: { session }, rawInput: 'bogus' }).kind, 'error');
    assert.equal(command.handler({ agent: { session }, rawInput: 'default bogus' }).kind, 'error');
    assert.equal(command.handler({ agent: { session }, rawInput: 'default lite' }).text, 'Default Ponytail mode set to lite.');
    const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'ponytail', 'config.json'), 'utf8'));
    assert.equal(saved.defaultMode, 'lite');
    const fresh = {};
    assert.equal(command.handler({ agent: { session: fresh }, rawInput: 'status' }).text, 'Ponytail: current lite • default lite');
    mock.disposeAll();
  } finally {
    if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previous;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('config validation accepts pinned defaultMode and rejects unknown keys or modes', async () => {
  const { apply } = await load();
  const mock = makeCtx();
  apply(mock.ctx, { defaultMode: 'ultra' });
  const section = mock.sections.get('ponytail:instructions');
  assert.match(sectionText(section, {}), /level: ultra/);
  assert.throws(() => apply(makeCtx().ctx, { defaultMode: 'review' }), /defaultMode must be one of/);
  assert.throws(() => apply(makeCtx().ctx, { mode: 'full' }), /unknown key "mode"/);
  mock.disposeAll();
});

test('a standalone "stop ponytail" or "normal mode" user message turns the level off', async () => {
  const { apply } = await load();
  const mock = makeCtx();
  apply(mock.ctx, {});
  const section = mock.sections.get('ponytail:instructions');
  const session = {};
  const userMessage = (text) => ({
    type: 'user/message',
    source: { kind: 'user' },
    content: [{ type: 'text', text }],
  });
  assert.match(sectionText(section, session), /level: full/);
  mock.emit('session/event', session, userMessage('add a normal mode toggle'));
  assert.match(sectionText(section, session), /level: full/);
  mock.emit('session/event', session, userMessage('Stop ponytail.'));
  assert.equal(sectionText(section, session), '');
  mock.disposeAll();
});
