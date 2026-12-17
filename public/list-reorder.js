import { canReorderTask } from './task-order.js';
import { descendantIds } from './task-hierarchy.js';

export function bindTaskReordering({list, tasks, onMove}) {
  if (!list) return;
  const rows = [...list.querySelectorAll('[data-reorder-row]')];
  const byId = new Map(tasks.map(task => [task.id, task]));
  let sourceId = '', dropRow = null, placement = 'before';
  const clearTarget = () => {
    dropRow?.classList.remove('drop-before', 'drop-after');
    dropRow = null;
  };
  const reset = () => {
    clearTarget();
    sourceId = '';
    list.classList.remove('is-reordering');
    rows.forEach(row => row.classList.remove('is-dragging'));
  };
  const updateTarget = event => {
    const row = event.target.closest('[data-reorder-row]');
    clearTarget();
    if (!row || !canReorderTask(byId.get(sourceId), byId.get(row.dataset.reorderRow))) return;
    const bounds = row.getBoundingClientRect();
    placement = event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
    dropRow = row;
    row.classList.add('drop-' + placement);
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  };
  list.ondragover = updateTarget;
  list.ondragleave = event => { if (!list.contains(event.relatedTarget)) clearTarget(); };
  list.ondrop = async event => {
    updateTarget(event);
    const taskId = sourceId, targetId = dropRow?.dataset.reorderRow, position = placement;
    reset();
    if (targetId) await onMove(taskId, targetId, position);
  };
  for (const handle of list.querySelectorAll('[data-reorder-handle]')) {
    handle.onclick = event => event.stopPropagation();
    handle.ondragstart = event => {
      sourceId = handle.dataset.reorderHandle;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', sourceId);
      event.dataTransfer.setDragImage(handle.closest('[data-reorder-row]'), 20, 20);
      const movingIds = descendantIds(tasks, sourceId);
      movingIds.add(sourceId);
      list.classList.add('is-reordering');
      rows.forEach(row => row.classList.toggle('is-dragging', movingIds.has(row.dataset.reorderRow)));
    };
    handle.ondragend = reset;
    handle.onkeydown = async event => {
      if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const taskId = handle.dataset.reorderHandle, task = byId.get(taskId);
      const siblings = rows.filter(row => row.dataset.reorderRow === taskId || canReorderTask(task, byId.get(row.dataset.reorderRow)));
      const index = siblings.findIndex(row => row.dataset.reorderRow === taskId);
      const direction = event.key === 'ArrowUp' ? -1 : 1;
      const targetId = siblings[index + direction]?.dataset.reorderRow;
      if (!targetId) return;
      await onMove(taskId, targetId, direction < 0 ? 'before' : 'after');
      const updated = [...document.querySelectorAll('[data-reorder-handle]')].find(button => button.dataset.reorderHandle === taskId);
      updated?.focus({preventScroll: true});
      updated?.scrollIntoView({block: 'nearest', inline: 'nearest'});
    };
  }
}
