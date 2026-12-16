// Unit tests for the Code-node logic that connects the n8n workflows to the runner
// (factory: start, factory: collect, and the "Waiting for you" part of factory: refine).
// Like workflow-logic.test.mjs, the JavaScript is read straight from factory/workflows/*.json.
// HTTP nodes are not exercised; their wiring is checked.
//
// Run from the repo root:  node factory/tests/runner-workflows.test.mjs
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workflow = (f) => JSON.parse(fs.readFileSync(path.join(REPO, `factory/workflows/${f}.json`), 'utf8'));
const WF = { refine: workflow('refine'), start: workflow('start'), 'track-prs': workflow('track-prs'), collect: workflow('collect') };
const node = (wf, name) => {
  const n = WF[wf].nodes.find((x) => x.name === name);
  if (!n) throw new Error(`node "${name}" not found in ${wf}.json`);
  return n;
};
const items = (arr) => arr.map((json) => ({ json }));
function run(wf, name, nodes, input = []) {
  const $ = (n) => { if (!(n in nodes)) throw new Error('unknown node ' + n);
    const it = items(nodes[n]); return { all: () => it, first: () => it[0], item: it[0] }; };
  const out = new Function('$', '$input', node(wf, name).parameters.jsCode)($, { all: () => items(input), first: () => items(input)[0] });
  return out.map((i) => i.json);
}
const targets = (wf, n, i = 0) => ((WF[wf].connections[n] || { main: [] }).main[i] || []).map((x) => x.node);
const cfg = run('start', 'Config', {})[0];
const L = (...n) => n.map((name) => ({ name }));
const cmt = (id, n, body, t) => ({ id, issue_url: `https://api.github.com/repos/Niinyah/Soft-Ware-Factory/issues/${n}`, body, created_at: t });
const at = (d) => `2026-02-${String(d).padStart(2, '0')}T00:00:00Z`;
let pass = 0; const ok = (name, f) => { f(); pass++; console.log('ok -', name); };

// ---------- start ----------
const picked = { number: 5, title: 'T5', labels: ['Flagged', 'Building'] };
ok('start: runner free only when busy === false', () => {
  const free = (h) => run('start', 'Runner free?', { 'Pick oldest Approved': [picked] }, [h]);
  assert.deepEqual(free({ busy: false, issue: null }), [picked]);
  assert.deepEqual(free({ busy: true, issue: 3 }), []);
  assert.deepEqual(free({}), []);
});

const SPEC1 = '<!-- factory -->\n\n<!-- spec:start v1 -->\n## Task: old\n<!-- spec:end -->\n\nAdvice';
const SPEC2 = '<!-- factory -->\n\n<!-- spec:start v2 -->\n## Task: new\n- a\n<!-- spec:end -->\n\n### Advice\n- x';
const bt = (comments) => run('start', 'Build task', { Config: [cfg], 'Pick oldest Approved': [picked] }, comments);
const thread = [cmt(4, 5, 'reply after spec', at(4)), cmt(1, 5, 'idea details', at(1)), cmt(2, 5, SPEC1, at(2)),
  cmt(3, 5, SPEC2, at(3)), cmt(5, 5, '<!-- factory -->\n\n**The agent has a question:**\n\nWhich colour?', at(5)),
  cmt(6, 5, 'Brown.', at(6)), {}];
const task = bt(thread)[0];
ok('start: spec = text between the markers of the LAST spec comment', () => assert.equal(task.task.spec, '## Task: new\n- a'));
ok('start: discussion = comments after the spec comment, oldest first, FACTORY/HUMAN', () => assert.equal(task.task.discussion,
  'HUMAN:\nreply after spec\n\n---\n\nFACTORY:\n<!-- factory -->\n\n**The agent has a question:**\n\nWhich colour?\n\n---\n\nHUMAN:\nBrown.'));
ok('start: task body and labels', () => {
  assert.deepEqual(Object.keys(task.task), ['issue', 'title', 'spec', 'discussion']);
  assert.equal(task.task.issue, 5); assert.equal(task.task.title, 'T5'); assert.equal(task.number, 5);
  assert.deepEqual(task.labelsBuilding, ['Flagged', 'Building']);
  assert.deepEqual(task.labelsApproved, ['Flagged', 'Approved']);
});
ok('start: spec comment is the newest -> empty discussion', () => assert.equal(bt([cmt(2, 5, SPEC1, at(2))])[0].task.discussion, ''));
ok('start: missing spec:end -> rest of the comment', () => assert.equal(bt([cmt(2, 5, '<!-- spec:start v1 -->\nX\n', at(2))])[0].task.spec, 'X'));
ok('start: no spec, empty spec or no comments -> nothing sent', () => {
  assert.deepEqual(bt([cmt(1, 5, 'just talk', at(1))]), []);
  assert.deepEqual(bt([cmt(1, 5, '<!-- spec:start v1 -->\n  \n<!-- spec:end -->', at(1))]), []);
  assert.deepEqual(bt([{}]), []);
});
ok('start: runner answer 202 -> nothing; anything else -> back to Approved', () => {
  const acc = (res) => run('start', 'Runner accepted?', { 'Build task': [task] }, [res]);
  assert.deepEqual(acc({ statusCode: 202, body: { status: 'started' } }), []);
  for (const res of [{ statusCode: 409, body: {} }, { statusCode: 400 }, { statusCode: 401 }, { error: { message: 'ECONNREFUSED' } }]) {
    const r = acc(res);
    assert.equal(r.length, 1); assert.equal(r[0].number, 5); assert.deepEqual(r[0].labels, ['Flagged', 'Approved']);
  }
});
ok('start wiring: health -> free? -> comments -> task -> Building -> POST /tasks -> accepted? -> Approved', () => {
  const order = ['Every 2 minutes', 'Config', 'List open issues', 'Pick oldest Approved', 'Runner health', 'Runner free?',
    'List comments', 'Build task', 'Set label Building', 'Send to runner', 'Runner accepted?', 'Set label Approved'];
  order.slice(0, -1).forEach((n, i) => assert.deepEqual(targets('start', n), [order[i + 1]], n));
  const send = node('start', 'Send to runner').parameters;
  assert.equal(send.method, 'POST'); assert.equal(send.url, 'http://host.docker.internal:8787/tasks');
  assert.equal(send.options.response.response.neverError, true);
  assert.equal(send.options.response.response.fullResponse, true);
  assert.equal(node('start', 'Send to runner').onError, 'continueRegularOutput');
  assert.equal(node('start', 'Runner health').parameters.url, 'http://host.docker.internal:8787/health');
});

// ---------- collect ----------
ok('collect: results keeps real results only', () => {
  const r = run('collect', 'Results', {}, [{ issue: 3, status: 'done' }, {}, { issue: 0 }, { issue: '4' }, { issue: 7, status: 'stuck' }]);
  assert.deepEqual(r.map((x) => x.issue), [3, 7]);
});
const ISSUE = { number: 12, title: 'Castling', labels: L('Building', 'Flagged', 'ui') };
const res = (extra) => ({ issue: 12, status: 'done', summary: 'Added castling.', question: null, reason: null, branch: 'issue-12',
  tests: { passed: 23, failed: 0, tail: 'ok 23\n# pass 23\n# fail 0\n' }, flagged: false, flagged_files: [], ...extra });
const plan = (r, { issue = ISSUE, comments = [{}], prs = [{}] } = {}) =>
  run('collect', 'Plan', { Config: [cfg], 'Loop Over Items': [r], 'Get issue': [issue], 'List comments': comments }, prs)[0];
const repoPr = (n, ref, full = 'Niinyah/Soft-Ware-Factory') => ({ number: n, head: { ref, repo: { full_name: full } } });

ok('collect done: new PR issue-N -> main, title = issue title, labels Your QA, non-state labels kept', () => {
  const p = plan(res());
  assert.equal(p.action, 'createPr'); assert.equal(p.head, 'issue-12'); assert.equal(p.base, 'main'); assert.equal(p.title, 'Castling');
  assert.deepEqual(p.labels, ['Flagged', 'ui', 'Your QA']);
});
ok('collect done: body = marker, summary, test result with tail in a code block, Closes #N', () => {
  const b = plan(res()).body;
  assert.equal(b, '<!-- factory -->\n\nAdded castling.\n\n**Tests (run by the runner):** 23 passed, 0 failed\n\n```\nok 23\n# pass 23\n# fail 0\n```\n\nCloses #12');
  assert.ok(!b.includes('Flagged'));
});
ok('collect done: tail containing ``` gets a longer fence', () => {
  const b = plan(res({ tests: { passed: 1, failed: 0, tail: 'a ``` b ```` c' } })).body;
  assert.ok(b.includes('\n`````\na ``` b ```` c\n`````\n'));
});
ok('collect done: tests null -> says so', () => assert.ok(plan(res({ tests: null })).body.includes('**Tests:** not run by the runner.')));
ok('collect done: flagged -> Flagged label added once, warning line in body', () => {
  const p = plan(res({ flagged: true, flagged_files: ['app/tests/board.test.js'] }), { issue: { ...ISSUE, labels: L('Building') } });
  assert.deepEqual(p.labels, ['Flagged', 'Your QA']);
  assert.ok(p.body.includes('> ⚠️ **Flagged:**') && p.body.includes('`app/tests/board.test.js`'));
  assert.ok(p.body.indexOf('Flagged') < p.body.indexOf('Closes #12'));
  assert.deepEqual(plan(res({ flagged: true })).labels, ['Flagged', 'ui', 'Your QA']); // already Flagged: not doubled
});
ok('collect done: open issue-N PR from this repo -> update instead of create (retry, re-run)', () => {
  assert.deepEqual([plan(res(), { prs: [repoPr(40, 'issue-12')] })].map((p) => [p.action, p.prNumber]), [['updatePr', 40]]);
  assert.equal(plan(res(), { prs: [repoPr(41, 'issue-12', 'evil/fork'), repoPr(42, 'issue-123')] }).action, 'createPr');
});
const Q = res({ status: 'question', question: 'Which colour for the board?', tests: null, summary: 'Need input' });
ok('collect question: comment with marker, question and how to answer; Waiting for you', () => {
  const p = plan(Q);
  assert.equal(p.action, 'comment');
  assert.equal(p.comment, '<!-- factory -->\n\n**The agent has a question:**\n\nWhich colour for the board?\n\nAnswer in a comment; the agent continues on branch issue-12.');
  assert.deepEqual(p.labels, ['Flagged', 'ui', 'Waiting for you']);
});
const S = res({ status: 'stuck', reason: 'tests failed', summary: 'Two tests fail in moves.test.js', tests: null });
ok('collect stuck: comment with marker, reason and summary; Stuck', () => {
  const p = plan(S);
  assert.equal(p.action, 'comment');
  assert.equal(p.comment, '<!-- factory -->\n\n**The agent is stuck:** tests failed\n\nTwo tests fail in moves.test.js');
  assert.deepEqual(p.labels, ['Flagged', 'ui', 'Stuck']);
  assert.ok(plan(res({ status: 'stuck', reason: 'timeout', summary: null })).comment.endsWith('(no summary)'));
});
ok('collect: comment already posted (retry) -> labelsOnly, not posted twice', () => {
  const first = plan(S).comment;
  const p = plan(S, { comments: [cmt(9, 12, 'human', at(1)), cmt(10, 12, first.replace(/\n/g, '\r\n') + '\n', at(2))] });
  assert.equal(p.action, 'labelsOnly');
  assert.equal(plan(S, { comments: [cmt(10, 12, first, at(1)), cmt(11, 12, 'later human comment', at(2))] }).action, 'comment');
});
ok('collect: unknown status throws (error output, not acknowledged)', () => assert.throws(() => plan(res({ status: 'weird' })), /weird/));
ok('collect: every PR body and comment starts with the marker', () => {
  for (const r of [res(), Q, S]) { const p = plan(r); assert.ok((p.body || p.comment).startsWith('<!-- factory -->')); }
});
ok('collect wiring: loop -> issue -> comments -> PR -> Plan -> Route -> write -> labels -> DELETE -> loop', () => {
  assert.deepEqual(targets('collect', 'Every minute'), ['Config']);
  assert.deepEqual(targets('collect', 'Results'), ['Loop Over Items']);
  assert.deepEqual(targets('collect', 'Loop Over Items', 0), []);
  assert.deepEqual(targets('collect', 'Loop Over Items', 1), ['Get issue']);
  assert.deepEqual(targets('collect', 'Plan'), ['Route']);
  assert.deepEqual([0, 1, 2, 3].map((i) => targets('collect', 'Route', i)), [['Create PR'], ['Update PR'], ['Post comment'], ['Set state label']]);
  for (const n of ['Create PR', 'Update PR', 'Post comment']) assert.deepEqual(targets('collect', n), ['Set state label']);
  assert.deepEqual(targets('collect', 'Set state label'), ['Acknowledge']);
  assert.deepEqual(targets('collect', 'Acknowledge'), ['Loop Over Items']);
  assert.deepEqual(node('collect', 'Route').parameters.rules.values.map((v) => v.outputKey), ['createPr', 'updatePr', 'comment', 'labelsOnly']);
  const ack = node('collect', 'Acknowledge').parameters;
  assert.equal(ack.method, 'DELETE'); assert.match(ack.url, /^=http:\/\/host\.docker\.internal:8787\/results\//);
});
ok('collect: a failed step goes back to the loop without acknowledging', () => {
  for (const n of ['Get issue', 'List comments', 'Find open PR', 'Plan', 'Create PR', 'Update PR', 'Post comment', 'Set state label', 'Acknowledge']) {
    assert.equal(node('collect', n).onError, 'continueErrorOutput', n);
    assert.deepEqual(targets('collect', n, 1), ['Loop Over Items'], n);
  }
});
ok('collect: schedule every minute', () => assert.deepEqual(node('collect', 'Every minute').parameters.rule.interval, [{ field: 'minutes', minutesInterval: 1 }]));

// ---------- refine: Waiting for you ----------
const iss = (number, labels) => ({ number, title: `T${number}`, body: '', labels: L(...labels), created_at: at(number) });
const open = [iss(1, ['Waiting for you', 'Flagged']), iss(2, ['Waiting for you']), iss(3, ['Waiting for you']), iss(4, ['Ready for approval'])];
const picks = run('refine', 'Pick candidates', { 'List open issues': open });
ok('refine pick: Waiting for you is a candidate kind', () => assert.deepEqual(picks.map((p) => [p.number, p.kind]),
  [[1, 'Waiting for you'], [2, 'Waiting for you'], [3, 'Waiting for you'], [4, 'Ready for approval']]));
const comments = [cmt(1, 1, '<!-- factory -->\nquestion', at(1)), cmt(2, 1, 'Answer: brown', at(2)),   // answered
  cmt(3, 2, 'earlier human', at(1)), cmt(4, 2, '<!-- factory -->\nquestion', at(2)),                       // not yet
  cmt(5, 4, '<!-- factory -->\nspec', at(1)), cmt(6, 4, 'tweak', at(2)), {}];                             // RfA: refine
const rnodes = { Config: [cfg], 'Pick candidates': picks };
ok('refine decide answered: newest comment human -> Approved, other labels kept', () =>
  assert.deepEqual(run('refine', 'Decide answered', rnodes, comments), [{ number: 1, labels: ['Flagged', 'Approved'] }]));
ok('refine decide: Waiting for you never goes to the LLM', () => assert.deepEqual(run('refine', 'Decide', rnodes, comments).map((d) => d.number), [4]));
ok('refine wiring: List comments -> Decide answered -> Set label Approved; Decide unchanged', () => {
  assert.deepEqual(targets('refine', 'List comments').sort(), ['Decide', 'Decide answered']);
  assert.deepEqual(targets('refine', 'Decide answered'), ['Set label Approved']);
  assert.deepEqual(targets('refine', 'Decide'), ['Set label Refining']);
  assert.equal(node('refine', 'Set label Approved').parameters.method, 'PATCH');
});

// ---------- track-prs with a PR opened by collect ----------
ok('track-prs: PR opened by collect (head issue-N, this repo) -> Your QA kept, Flagged kept; merged -> Done', () => {
  const p = plan(res({ flagged: true }));
  const prFromCollect = { number: 50, head: { ref: p.head, repo: { full_name: 'Niinyah/Soft-Ware-Factory' } }, base: { ref: p.base }, merged_at: null };
  const tn = (issueLabels, open, closed) => ({ Config: [cfg], 'List open issues': [{ ...ISSUE, state: 'open', labels: L(...issueLabels) }],
    'List recently closed issues': [{}], 'List open PRs': open, 'List recently closed PRs': closed });
  // collect already set Your QA: nothing to change
  assert.deepEqual(run('track-prs', 'Compute label changes', tn(p.labels, [prFromCollect], [{}])), []);
  // still Building (labels not yet set): track-prs moves it to Your QA and keeps Flagged
  assert.deepEqual(run('track-prs', 'Compute label changes', tn(['Building', 'Flagged'], [prFromCollect], [{}])).map((x) => x.labels), [['Flagged', 'Your QA']]);
  // merged
  assert.deepEqual(run('track-prs', 'Compute label changes', tn(p.labels, [{}], [{ ...prFromCollect, merged_at: '2026-03-01T00:00:00Z' }])).map((x) => x.to), ['Done']);
});

// ---------- all workflows ----------
ok('config: identical in all four workflows', () =>
  assert.equal(new Set(Object.values(WF).map((w) => node(Object.keys(WF).find((k) => WF[k] === w), 'Config').parameters.jsCode)).size, 1));
ok('runner requests use the runner Header Auth credential; GitHub requests the GitHub credential', () => {
  for (const [k, w] of Object.entries(WF)) for (const n of w.nodes.filter((x) => x.type === 'n8n-nodes-base.httpRequest')) {
    if (n.parameters.url.includes('host.docker.internal:8787')) {
      assert.equal(n.parameters.genericAuthType, 'httpHeaderAuth', n.name);
      assert.equal(n.credentials.httpHeaderAuth.id, 'uF7L2L31BJiiZt4e', n.name);
    } else {
      assert.match(n.parameters.url, /^=https:\/\/api\.github\.com\//, `${k}: ${n.name}`);
      assert.equal(n.credentials.githubApi.name, 'GitHub factory (n8n)', `${k}: ${n.name}`);
    }
  }
});
ok('workflows: none active', () => Object.entries(WF).forEach(([k, w]) => assert.equal(w.active, false, k)));
console.log(`\n${pass} checks passed`);
