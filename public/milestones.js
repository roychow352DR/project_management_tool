import { validTaskDate, hasCompleteSchedule } from './task-schedule.js';

export function validateMilestones(milestones) {
  if (milestones === undefined) return; // Workspaces saved before this view existed.
  if (!Array.isArray(milestones)) throw Error('Invalid milestones');
  const ids = new Set();
  for (const milestone of milestones) {
    if (!milestone || typeof milestone.id !== 'string' || !milestone.id || ids.has(milestone.id)) throw Error('Invalid milestone identifier');
    ids.add(milestone.id);
    if (typeof milestone.title !== 'string' || !milestone.title.trim() || milestone.title.length > 160) throw Error('Milestone name must contain 1–160 characters');
    if (!validTaskDate(milestone.date) || milestone.date < '0001-01-01') throw Error('A valid milestone date is required');
    if (typeof milestone.notes !== 'string' || milestone.notes.length > 1000) throw Error('Milestone notes must contain at most 1,000 characters');
    if (milestone.completion !== undefined && (!Number.isInteger(milestone.completion) || milestone.completion < 0 || milestone.completion > 100)) throw Error('Completion must be a whole number between 0 and 100');
  }
}

export const sortedMilestones = task => [...(task.milestones || [])].sort((a, b) => a.date.localeCompare(b.date));
export const milestoneLabel = milestone => milestone.completion === undefined || milestone.title === `${milestone.completion}% completed` ? milestone.title : `${milestone.title} · ${milestone.completion}% completed`;
export const hasMilestonePeriod = task => !!task && hasCompleteSchedule(task) && task.start >= '0001-01-01';
export const milestoneInTask = (task, milestone) => hasMilestonePeriod(task) && validTaskDate(milestone.date) && milestone.date >= task.start && milestone.date <= task.end;

export function validateMilestoneDate(task, milestone) {
  if (!hasMilestonePeriod(task)) throw Error('Set the task start and due dates before adding milestones');
  if (!milestoneInTask(task, milestone)) throw Error(`Milestone date must be between ${task.start} and ${task.end}`);
}

// Task date edits may leave existing checkpoints outside the new period. Keep
// them available for correction, but reject new or moved checkpoints outside it.
export function validateWorkspaceMilestones(next, previous = {}) {
  const allTasks = state => [...(state.tasks || []), ...(state.trash || []).flatMap(entry => entry.tasks || [])];
  const before = new Map(allTasks(previous).map(task => [task.id, new Map((task.milestones || []).map(milestone => [milestone.id, milestone]))]));
  for (const task of allTasks(next)) {
    validateMilestones(task.milestones);
    for (const milestone of task.milestones || []) {
      if (before.get(task.id)?.get(milestone.id)?.date !== milestone.date) validateMilestoneDate(task, milestone);
    }
  }
  for (const project of [...next.projects, ...(next.trash || []).flatMap(entry => entry.project ? [entry.project] : [])]) validateMilestones(project.milestones);
}

export function saveMilestone(task, milestone) {
  const next = { ...milestone, title: milestone.title.trim(), notes: milestone.notes.trim() };
  if (!next.title && next.completion !== undefined) next.title = `${next.completion}% completed`;
  const milestones = [...(task.milestones || [])];
  const index = milestones.findIndex(item => item.id === next.id);
  if (index < 0) milestones.push(next);
  else milestones[index] = next;
  validateMilestones(milestones);
  validateMilestoneDate(task, next);
  task.milestones = milestones;
}

export function removeMilestone(task, id) {
  task.milestones = (task.milestones || []).filter(item => item.id !== id);
}

export function assignProjectMilestone(project, task, id) {
  if (task.projectId !== project.id) throw Error('Select a task in this project');
  const milestone = project.milestones?.find(item => item.id === id);
  if (!milestone) throw Error('Milestone unavailable');
  saveMilestone(task, {...milestone, id:task.milestones?.some(item => item.id === id) ? crypto.randomUUID() : id});
  project.milestones = project.milestones.filter(item => item.id !== id);
}
