import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../public/model.js';
import { orderTaskTree } from '../public/task-hierarchy.js';
import { canReorderTask, reorderTask } from '../public/task-order.js';
import { createTimeline, ganttRows } from '../public/timeline.js';
import { createExportPlan } from '../public/gantt-export.js';
import { isVisibleGanttTask } from '../public/task-schedule.js';

const task = (id, extra = {}) => ({id, title: 'Task ' + id, projectId: 'p', parentId: '', backlog: false, group: 'Discovery', status: 'To do', priority: 'Low', start: '2026-10-01', end: '2026-10-03', dependencies: [], customValues: {}, ...extra});
const workspace = tasks => normalize({projects: [{id: 'p', name: 'QA order'}], tasks});
const ids = tasks => tasks.map(task => task.id);
const treeIds = state => ids(orderTaskTree(state.tasks));

test('moves tasks before and after a target, including the first and last position', () => {
  const state = workspace([task('1'), task('2'), task('3')]);
  assert.equal(reorderTask(state, '3', '1', 'before'), true);
  assert.deepEqual(treeIds(state), ['3', '1', '2']);
  assert.equal(reorderTask(state, '3', '2', 'after'), true);
  assert.deepEqual(treeIds(state), ['1', '2', '3']);
  assert.equal(reorderTask(state, '1', '2', 'after'), true);
  assert.deepEqual(treeIds(state), ['2', '1', '3']);
});

test('no-op and invalid moves leave the workspace and task array untouched', () => {
  const state = workspace([task('1'), task('2'), task('3', {parentId: '1'}), task('4', {projectId: 'other'}), task('5', {backlog: true})]);
  const before = structuredClone(state), originalTasks = state.tasks;
  for (const [source, target, placement] of [['1', '2', 'before'], ['2', '1', 'after'], ['1', '1'], ['missing', '1'], ['1', 'missing'], ['1', '3'], ['3', '2'], ['1', '4'], ['1', '5'], ['1', '2', 'invalid']]) {
    assert.equal(reorderTask(state, source, target, placement), false);
    assert.equal(state.tasks, originalTasks);
    assert.deepEqual(state, before);
  }
});

test('parents move with every descendant without changing fields, links or identifiers', () => {
  const state = workspace([task('1'), task('2'), task('3', {parentId: '1'}), task('4', {parentId: '3', backlog: true}), task('5', {parentId: '2', dependencies: ['3']})]);
  const before = new Map(state.tasks.map(task => [task.id, structuredClone(task)]));
  assert.equal(reorderTask(state, '1', '2', 'after'), true);
  assert.deepEqual(treeIds(state), ['2', '5', '1', '3', '4']);
  for (const current of state.tasks) assert.deepEqual(current, before.get(current.id));
  assert.equal(state.nextTaskNumber, '6');
});

test('subtasks reorder within their parent, keeping nested descendants in tree order', () => {
  const state = workspace([task('1'), task('2', {parentId: '1'}), task('3', {parentId: '2'}), task('4', {parentId: '1'}), task('5'), task('6', {parentId: '5'})]);
  assert.equal(reorderTask(state, '2', '4', 'after'), true);
  assert.deepEqual(treeIds(state), ['1', '4', '2', '3', '5', '6']);
  assert.equal(canReorderTask(state.tasks.find(task => task.id === '2'), state.tasks.find(task => task.id === '6')), false);
});

test('filtered moves keep hidden siblings and leave other projects and backlog slots untouched', () => {
  const state = workspace([task('1'), task('2', {backlog: true}), task('3', {status: 'Done'}), task('4', {projectId: 'other'}), task('5'), task('6', {backlog: true})]);
  assert.equal(reorderTask(state, '5', '1', 'before'), true);
  assert.deepEqual(ids(state.tasks), ['5', '2', '1', '4', '3', '6']);
  assert.equal(reorderTask(state, '6', '2', 'before'), true);
  assert.deepEqual(ids(state.tasks), ['5', '6', '1', '4', '3', '2']);
  assert.equal(state.tasks.length, 6);
});

test('Gantt follows exact list order across interleaved groups and shared collapse controls', () => {
  const state = workspace([task('1'), task('2'), task('3', {group: 'Design'}), task('4', {group: 'Design'})]);
  reorderTask(state, '3', '1', 'after');
  const groups = ['Discovery', 'Design'];
  const rows = ganttRows(state.tasks, groups);
  assert.deepEqual(ids(rows.filter(row => row.id)), ['1', '3', '2', '4']);
  assert.deepEqual(rows.filter(row => !row.id).map(row => row.group), ['Discovery', 'Design', 'Discovery', 'Design']);
  const collapsed = ganttRows(state.tasks, groups, new Set(['Discovery']));
  assert.deepEqual(ids(collapsed.filter(row => row.id)), ['3', '4']);
  assert.equal(collapsed.filter(row => !row.id && row.group === 'Discovery').length, 1);
  assert.deepEqual(ids(ganttRows(state.tasks.filter(task => task.id !== '3'), groups, new Set(), state.tasks).filter(row => row.id)), ['1', '2', '4']);
});

test('reloaded workspace and every Gantt export retain reordered tasks and visible subtasks', () => {
  const state = workspace([task('1'), task('2', {group: 'Design'}), task('3', {parentId: '1'}), task('4', {start: ''}), task('5', {backlog: true})]);
  state.projects[0].ganttShowSubtasks = true;
  reorderTask(state, '2', '1', 'before');
  const restored = normalize(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(treeIds(restored), ['2', '1', '3', '4', '5']);
  const visible = restored.tasks.filter(task => isVisibleGanttTask(task, true));
  assert.deepEqual(ids(ganttRows(visible, ['Discovery', 'Design'], new Set(), restored.tasks).filter(row => row.id)), ['2', '1', '3']);
  for (const format of ['svg', 'png', 'pdf']) {
    const svg = createExportPlan({format, state: restored, project: restored.projects[0], tasks: restored.tasks, timeline: createTimeline(restored.tasks, 'monthly')}).page(0).svg;
    assert.ok(svg.indexOf('<title>Task 2') < svg.indexOf('<title>Task 1'));
    assert.ok(svg.indexOf('<title>Task 1') < svg.indexOf('<title>Task 3'));
    assert.doesNotMatch(svg, /Task 4|Task 5/);
  }
});
