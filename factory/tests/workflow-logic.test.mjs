// Unit tests for the Code-node logic in the n8n workflows.
// The JavaScript is read straight from factory/workflows/*.json, so these tests
// check exactly what is deployed in n8n. HTTP and LLM nodes are not exercised.
//
// Run from the repo root:  node factory/tests/workflow-logic.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const rd = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
const workflow = (f) => JSON.parse(rd(`factory/workflows/${f}.json`));
const WF = { refine: workflow('refine'), start: workflow('start'), 'track-prs': workflow('track-prs') };

// [workflow, Code node name]
const NODES = {
  'config.js': ['start', 'Config'],
  'refine_pick.js': ['refine', 'Pick candidates'],
  'refine_decide.js': ['refine', 'Decide'],
  'refine_build.js': ['refine', 'Build prompts'],
  'refine_comment.js': ['refine', 'Build comment'],
  'refine_strip.js': ['refine', 'Strip think'],
  'start_pick.js': ['start', 'Pick oldest Approved'],
  'track_compute.js': ['track-prs', 'Compute label changes'],
};
const src = (key) => {
  const [wf, name] = NODES[key];
  const node = WF[wf].nodes.find((n) => n.name === name);
  if (!node) throw new Error(`node "${name}" not found in ${wf}.json`);
  return node.parameters.jsCode;
};
const items = (arr) => arr.map((json) => ({ json }));
function run(file, nodes, input = [], extra = {}) {
  const $ = (n) => { if (!(n in nodes)) throw new Error('unknown node ' + n);
    const it = items(nodes[n]); return { all: () => it, first: () => it[0], item: it[0] }; };
  const fn = new Function('$', '$input', '$json', src(file));
  return fn($, { all: () => items(input) }, extra.$json);
}
const cfg = run('config.js', {})[0].json;
const L = (...n) => n.map((name) => ({ name }));
const issue = (number, labels, extra = {}) => ({ number, title: `T${number}`, body: `body ${number}`, labels: L(...labels), state: 'open', created_at: `2026-01-${String(number).padStart(2,'0')}T00:00:00Z`, ...extra });
const cmt = (id, n, body, t) => ({ id, issue_url: `https://api.github.com/repos/Niinyah/Soft-Ware-Factory/issues/${n}`, body, created_at: t });
let pass = 0; const ok = (name, f) => { f(); pass++; console.log('ok -', name); };

// ---------- refine ----------
const openIssues = [issue(1, ['Ideas', 'Flagged']), issue(2, ['Ready for approval']), issue(3, ['Ready for approval']),
  issue(4, ['Building']), issue(5, ['Ready for approval']), { ...issue(6, ['Ideas']), pull_request: {} }];
const doneIssues = [issue(9, ['Done'], { state: 'closed' })];
const nodes = { Config: [cfg], 'List open issues': openIssues, 'List closed Done issues': doneIssues };
const picked = run('refine_pick.js', nodes).map((i) => i.json);
ok('pick: Ideas + Ready for approval, no PRs, sorted', () => assert.deepEqual(picked.map((p) => [p.number, p.kind]), [[1,'Ideas'],[2,'Ready for approval'],[3,'Ready for approval'],[5,'Ready for approval']]));
nodes['Pick candidates'] = picked;
const comments = [
  cmt(10, 2, '<!-- factory -->\n\nspec v1', '2026-02-01T00:00:00Z'), cmt(11, 2, 'Use brown/beige', '2026-02-02T00:00:00Z'), // human replied -> refine
  cmt(12, 3, 'question?', '2026-02-01T00:00:00Z'), cmt(13, 3, '<!-- factory -->\nspec', '2026-02-03T00:00:00Z'),          // factory newest -> skip
  cmt(14, 1, 'extra info from human', '2026-02-01T00:00:00Z'), {} /* empty item from alwaysOutputData */];
const decided = run('refine_decide.js', nodes, comments).map((i) => i.json);
ok('decide: Ideas always; RfA only when newest comment is human; RfA w/o comments skipped', () => assert.deepEqual(decided.map((d) => d.number), [1, 2]));
ok('decide: labels replace state label, keep others', () => { assert.deepEqual(decided[0].labelsRefining, ['Flagged', 'Refining']); assert.deepEqual(decided[0].labelsReady, ['Flagged', 'Ready for approval']); assert.deepEqual(decided[0].labelsOriginal, ['Ideas', 'Flagged']); assert.deepEqual(decided[1].labelsReady, ['Ready for approval']); });
ok('decide: discussion oldest first with FACTORY/HUMAN prefixes', () => assert.equal(decided[1].discussion, 'FACTORY:\n<!-- factory -->\n\nspec v1\n\n---\n\nHUMAN:\nUse brown/beige'));
ok('decide: no candidates when only empty comment item', () => assert.deepEqual(run('refine_decide.js', { ...nodes, 'Pick candidates': [picked[2]] }, [{}]), []));

nodes['Decide'] = decided;
nodes['Get repo tree'] = [{ tree: [{ path: 'README.md', type: 'blob' }, { path: 'factory', type: 'tree' }, { path: 'factory/prompts/spec-template.md', type: 'blob' }], truncated: false }];
nodes['Get spec template'] = [{ data: rd('factory/prompts/spec-template.md') }];
nodes['Get spec example'] = [{ data: rd('factory/prompts/spec-example.md') }];
nodes['Get refine prompt'] = [{ data: rd('factory/prompts/refine-prompt.md') }];
// adversarial body containing placeholder text
nodes['Decide'][0] = { ...decided[0], body: 'please {{template}} literally' };
const built = run('refine_build.js', nodes).map((i) => i.json);
const p = built[0].prompt;
ok('build: header comment stripped, rest of prompt kept', () => { assert.ok(!p.includes('Inputs n8n fills in')); assert.ok(p.startsWith('# Refinement prompt')); assert.ok(p.includes('You are the refinement step')); });
ok('build: all placeholders filled, none left', () => { const q = p.replace('please {{template}} literally', ''); for (const k of ['issue_number','title','body','discussion','other_issues','repo_tree','template','example']) assert.ok(!q.includes(`{{${k}}}`), k); });
ok('build: issue fields', () => { assert.ok(p.includes('Issue #1: T1')); assert.ok(p.includes('please {{template}} literally')); });
ok('build: template + example inserted', () => { assert.ok(p.includes('<short imperative title>')); assert.ok(p.includes('Castling, kingside and queenside')); });
ok('build: other issues exclude self and PRs, include Done', () => { assert.ok(p.includes('#2 [Ready for approval] T2')); assert.ok(p.includes('#9 [Done] T9')); assert.ok(!p.includes('#1 [')); assert.ok(!p.includes('#6 [')); });
ok('build: repo tree lists blobs only', () => { assert.ok(p.includes('README.md\nfactory/prompts/spec-template.md')); });
ok('build: discussion inserted for issue 2', () => assert.ok(built[1].prompt.includes('HUMAN:\nUse brown/beige')));

const loopItem = decided[0];
const c = run('refine_comment.js', { Config: [cfg], 'Loop Over Items': [loopItem] }, [], { $json: { text: '  <!-- spec:start v1 -->\nX\n' } }).json;
ok('comment: marker prepended by n8n', () => { assert.ok(c.comment.startsWith('<!-- factory -->\n\n<!-- spec:start v1 -->')); assert.equal(c.number, 1); });
ok('comment: empty LLM output throws', () => assert.throws(() => run('refine_comment.js', { Config: [cfg], 'Loop Over Items': [loopItem] }, [], { $json: { text: '  ' } })));

// ---------- start ----------
const sp = (input) => run('start_pick.js', { Config: [cfg] }, input).map((i) => i.json);
ok('start: nothing while something is Building', () => assert.deepEqual(sp([issue(1, ['Approved']), issue(2, ['Building'])]), []));
ok('start: nothing when none Approved', () => assert.deepEqual(sp([issue(1, ['Ideas']), {}]), []));
ok('start: empty list', () => assert.deepEqual(sp([{}]), []));
ok('start: oldest Approved (by created_at), PRs ignored, other labels kept', () => {
  const r = sp([issue(7, ['Approved']), { ...issue(3, ['Approved', 'Flagged']), created_at: '2026-01-20T00:00:00Z' }, { ...issue(1, ['Approved']), pull_request: {} }, issue(5, ['Approved', 'Flagged'])]);
  assert.deepEqual(r, [{ number: 5, title: 'T5', labels: ['Flagged', 'Building'] }]); });
ok('start: a PR labelled Building does not block', () => assert.equal(sp([{ ...issue(1, ['Building']), pull_request: {} }, issue(2, ['Approved'])])[0].number, 2));

// ---------- track-prs ----------
const pr = (num, ref, extra = {}) => ({ number: num, head: { ref, repo: { full_name: 'Niinyah/Soft-Ware-Factory' } }, merged_at: null, ...extra });
const tn = {
  Config: [cfg],
  'List open issues': [issue(1, ['Building']), issue(2, ['Your QA']), issue(3, ['Building', 'Flagged']), issue(4, ['Approved']), issue(5, ['Your QA']), issue(6, ['Building']), { ...issue(20, []), pull_request: {} }],
  'List recently closed issues': [issue(7, ['Your QA'], { state: 'closed' }), issue(8, ['Done'], { state: 'closed' }), issue(10, [], { state: 'closed' })],
  'List open PRs': [pr(20, 'issue-1'), pr(21, 'issue-2'), pr(22, 'issue-3'), pr(23, 'issue-6', { head: { ref: 'issue-6', repo: { full_name: 'evil/fork' } } }), pr(24, 'feature-x'), pr(25, 'issue-99'), pr(26, 'issue-4x')],
  'List recently closed PRs': [pr(30, 'issue-5', { merged_at: '2026-03-01T00:00:00Z' }), pr(31, 'issue-4', { merged_at: null }), pr(32, 'issue-3', { merged_at: '2026-03-01T00:00:00Z' })],
};
const tr = run('track_compute.js', tn).map((i) => i.json);
ok('track: expected transitions', () => assert.deepEqual(tr.map((t) => [t.number, t.to]), [[1, 'Your QA'], [3, 'Your QA'], [5, 'Done'], [7, 'Done'], [10, 'Done']]));
ok('track: replaces state label, keeps others', () => assert.deepEqual(tr.find((t) => t.number === 3).labels, ['Flagged', 'Your QA']));
ok('track: no-op when nothing listed', () => assert.deepEqual(run('track_compute.js', { Config: [cfg], 'List open issues': [{}], 'List recently closed issues': [{}], 'List open PRs': [{}], 'List recently closed PRs': [{}] }), []));
ok('track: issue with two state labels gets cleaned up', () => assert.deepEqual(run('track_compute.js', { ...tn, 'List open issues': [issue(2, ['Your QA', 'Building'])], 'List recently closed issues': [] }).map((i) => i.json.labels), [['Your QA']]));

// ---------- refine: strip <think> ----------
const strip = (text) => run('refine_strip.js', {}, [], { $json: { text } }).json.text;
ok('strip: removes think block and trims', () => assert.equal(strip('<think>\nplan...\n</think>\n\n<!-- spec:start v1 -->\nX'), '<!-- spec:start v1 -->\nX'));
ok('strip: removes several think blocks, keeps text between', () => assert.equal(strip('<think>a</think>A<think>b</think> B '), 'A B'));
ok('strip: text without think is only trimmed', () => assert.equal(strip('  spec  '), 'spec'));
ok('strip: missing text becomes empty string', () => assert.equal(strip(undefined), ''));
ok('strip: keeps other fields', () => assert.deepEqual(run('refine_strip.js', {}, [], { $json: { text: 'x', other: 1 } }).json, { text: 'x', other: 1 }));
ok('strip + comment: marker prepended to stripped text', () => {
  const c = run('refine_comment.js', { Config: [cfg], 'Loop Over Items': [loopItem] }, [], { $json: { text: strip('<think>secret</think>\n\nSPEC') } }).json;
  assert.equal(c.comment, '<!-- factory -->\n\nSPEC');
});
ok('strip + comment: output that is only a think block counts as empty', () =>
  assert.throws(() => run('refine_comment.js', { Config: [cfg], 'Loop Over Items': [loopItem] }, [], { $json: { text: strip('<think>only</think>') } })));
ok('refine wiring: LLM -> Strip think -> Build comment; errors -> Restore previous labels', () => {
  const c = WF.refine.connections;
  const targets = (n, i) => (c[n].main[i] || []).map((x) => x.node);
  assert.deepEqual(targets('LLM: refine spec', 0), ['Strip think']);
  assert.deepEqual(targets('Strip think', 0), ['Build comment']);
  assert.deepEqual(targets('Strip think', 1), ['Restore previous labels']);
});

// The Config node is duplicated in each workflow; keep the copies identical.
ok('config: identical in all three workflows', () => {
  const cfgs = Object.values(WF).map((w) => w.nodes.find((n) => n.name === 'Config').parameters.jsCode);
  assert.equal(new Set(cfgs).size, 1);
});
// No workflow may be committed active.
ok('workflows: none active', () => Object.entries(WF).forEach(([k, w]) => assert.equal(w.active, false, k)));
console.log(`\n${pass} checks passed`);
