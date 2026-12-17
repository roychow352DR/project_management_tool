export function canReorderTask(task, target) {
  return Boolean(task && target && task.id !== target.id &&
    task.projectId === target.projectId &&
    (task.parentId || '') === (target.parentId || '') &&
    Boolean(task.backlog) === Boolean(target.backlog));
}

export function reorderTask(state, taskId, targetId, placement = 'before') {
  if (!['before', 'after'].includes(placement)) return false;
  const task = state.tasks.find(candidate => candidate.id === taskId);
  const target = state.tasks.find(candidate => candidate.id === targetId);
  if (!canReorderTask(task, target)) return false;
  const siblings = state.tasks.filter(candidate => candidate.id === taskId || canReorderTask(task, candidate));
  const reordered = siblings.filter(candidate => candidate.id !== taskId);
  const targetIndex = reordered.findIndex(candidate => candidate.id === targetId);
  reordered.splice(targetIndex + (placement === 'after' ? 1 : 0), 0, task);
  if (siblings.every((candidate, index) => candidate === reordered[index])) return false;
  const siblingIds = new Set(siblings.map(candidate => candidate.id));
  let position = 0;
  state.tasks = state.tasks.map(candidate => siblingIds.has(candidate.id) ? reordered[position++] : candidate);
  return true;
}
