import { sortedMilestones, saveMilestone, removeMilestone, milestoneLabel, hasMilestonePeriod, milestoneInTask, assignProjectMilestone } from './milestones.js';
import { buildMilestoneSVG, createMilestoneExportPlan, milestoneDate } from './milestone-chart.js';
import { renderExportPlan } from './gantt-export.js';
import { formatTaskId } from './task-ids.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));

const periodLabel = task => `${milestoneDate(task.start)} – ${milestoneDate(task.end)}`;

function legacyMilestones(project, task) {
  if (!project.milestones?.length) return '';
  return `<section class="milestone-panel"><div class="milestone-section-heading"><div><h2>Unassigned milestones</h2><p>Your existing project milestones are preserved. Select a task above, then assign each milestone to it.</p></div></div>${sortedMilestones(project).map(milestone => `<article class="milestone-entry"><time datetime="${milestone.date}">${esc(milestoneDate(milestone.date))}</time><div class="milestone-entry-text"><h3>${esc(milestoneLabel(milestone))}</h3><p>${esc(milestone.notes)}</p>${!milestoneInTask(task, milestone) ? '<p>Select a task whose start and due dates include this milestone.</p>' : ''}</div><button class="button" data-assign-milestone="${esc(milestone.id)}" ${milestoneInTask(task, milestone) ? '' : 'disabled'}>Assign to selected task</button></article>`).join('')}</section>`;
}

export function renderMilestoneView({project, task, tasks, appearance}) {
  const legacy = legacyMilestones(project, task);
  if (!tasks.length) return `<section class="milestone-empty"><span aria-hidden="true">◇</span><h2>Add a task to plan milestones</h2><p>Milestones use the task's start and due dates.</p><button class="button primary" data-new-milestone-task>＋ Add task</button></section>${legacy}`;
  const ready = hasMilestonePeriod(task), milestones = sortedMilestones(task), valid = milestones.filter(milestone => milestoneInTask(task, milestone));
  const selection = `<section class="milestone-task-controls"><label>Task<select id="milestone-task" aria-label="Milestone task">${tasks.map(item => `<option value="${esc(item.id)}" ${item.id === task.id ? 'selected' : ''}>${esc(formatTaskId(item.id))} · ${esc(item.title)}${item.backlog ? ' (Backlog)' : ''}</option>`).join('')}</select></label><div class="milestone-period"><div><span>Start date</span><strong>${task.start ? esc(milestoneDate(task.start)) : 'Not set'}</strong></div><div><span>Due date</span><strong>${task.end ? esc(milestoneDate(task.end)) : 'Not set'}</strong></div></div><button class="button" data-edit-milestone-task>Edit task dates</button></section>`;
  const warning = !ready ? '<p class="milestone-warning" role="status">Set both dates in task settings to plan milestones.</p>' : milestones.length !== valid.length ? '<p class="milestone-warning" role="status">Some milestone dates are outside the current task period. Edit or remove them before exporting. Only milestones within the period appear in the chart.</p>' : '';
  const chart = ready ? `<section class="milestone-panel"><div class="milestone-section-heading"><div><h2>Task milestone chart</h2><p>${esc(task.title)} · ${esc(periodLabel(task))}</p></div><label class="milestone-chart-zoom-label">Chart size<select id="milestone-chart-zoom" aria-label="Milestone chart size"><option value="fit">Fit entire timeline</option><option value="actual">100% · Larger labels</option></select></label></div><div class="milestone-chart-scroll" data-zoom="fit" tabindex="0" aria-label="Task milestone chart">${buildMilestoneSVG({project, task, milestones:valid, appearance, embedFont:false}).svg}</div></section>` : '';
  const entries = milestones.length ? `<section class="milestone-panel"><div class="milestone-section-heading"><div><h2>Milestones</h2><p>Completion targets for ${esc(task.title)}</p></div><button class="button" data-add-milestone ${ready ? '' : 'disabled'}>＋ Add milestone</button></div><div class="milestone-entries">${milestones.map(milestone => `<article class="milestone-entry"><time datetime="${milestone.date}">${esc(milestoneDate(milestone.date))}</time><div class="milestone-entry-text"><h3>${esc(milestoneLabel(milestone))}</h3>${milestone.notes ? `<p>${esc(milestone.notes)}</p>` : ''}${!milestoneInTask(task, milestone) ? '<p class="milestone-outside">Outside task period</p>' : ''}</div><div class="milestone-entry-actions"><button class="button" data-edit-milestone="${esc(milestone.id)}" aria-label="Edit milestone: ${esc(milestone.title)}" ${ready ? '' : 'disabled'}>Edit</button><button class="button danger-outline" data-remove-milestone="${esc(milestone.id)}" aria-label="Remove milestone: ${esc(milestone.title)}">Remove</button></div></article>`).join('')}</div></section>` : `<section class="milestone-empty"><span aria-hidden="true">◇</span><h2>Plan milestones for ${esc(task.title)}</h2><p>${ready ? `Add completion targets between ${esc(periodLabel(task))}.` : 'Set the task start and due dates to get started.'}</p>${ready ? '<button class="button primary" data-add-milestone>＋ Add milestone</button>' : '<button class="button" data-edit-milestone-task>Edit task dates</button>'}</section>`;
  return selection + warning + chart + entries + legacy;
}

export function bindMilestoneView({ container, ...options }) {
  const zoom = container.querySelector('#milestone-chart-zoom');
  if (zoom) zoom.onchange = () => { container.querySelector('.milestone-chart-scroll').dataset.zoom = zoom.value; };
  const selector = container.querySelector('#milestone-task');
  if (selector) selector.onchange = () => options.onSelectTask(selector.value);
  container.querySelectorAll('[data-edit-milestone-task]').forEach(button => { button.onclick = options.onEditTask; });
  container.querySelectorAll('[data-new-milestone-task]').forEach(button => { button.onclick = options.onNewTask; });
  container.querySelectorAll('[data-add-milestone]').forEach(button => { button.onclick = () => openMilestoneEditor(options); });
  container.querySelectorAll('[data-edit-milestone]').forEach(button => { button.onclick = () => openMilestoneEditor({...options, milestone:options.task.milestones.find(item => item.id === button.dataset.editMilestone)}); });
  container.querySelectorAll('[data-remove-milestone]').forEach(button => { button.onclick = () => confirmRemove({...options, id:button.dataset.removeMilestone}); });
  container.querySelectorAll('[data-assign-milestone]').forEach(button => { button.onclick = async () => {
    button.disabled = true;
    if (await options.mutate((task, project) => assignProjectMilestone(project, task, button.dataset.assignMilestone))) options.toast('Milestone assigned to task');
  }; });
}

export function openMilestoneEditor({ dialog, task, milestone, mutate, toast }) {
  if (!hasMilestonePeriod(task)) { toast('Select a task with start and due dates'); return; }
  const draft = milestone || {id:crypto.randomUUID(), title:'', date:'', notes:''};
  dialog.className = '';
  dialog.innerHTML = `<form id="milestone-form"><div class="modal-head">${esc(formatTaskId(task.id))} · ${esc(task.title)}<button type="button" class="close" aria-label="Close milestone editor">×</button></div><h2>${milestone ? 'Edit milestone' : 'New milestone'}</h2><p class="field-help">Task period: ${esc(periodLabel(task))}. Dates come from task settings.</p><label>Completion (%) <span class="field-optional">Optional</span><input name="completion" type="number" min="0" max="100" step="1" value="${esc(draft.completion ?? '')}" placeholder="e.g. 20"></label><label>Milestone name<input name="title" maxlength="160" value="${esc(draft.title)}" placeholder="e.g. 20% completed"></label><p class="field-help">Enter a name or a completion percentage. A percentage creates a name such as “20% completed”.</p><label>Milestone date<input type="date" name="date" required min="${task.start}" max="${task.end}" value="${esc(draft.date)}"></label><label>Notes <span class="field-optional">Optional</span><textarea name="notes" rows="4" maxlength="1000" placeholder="Add deliverables, acceptance criteria, or context">${esc(draft.notes)}</textarea></label><p class="form-error" role="alert"></p><div class="modal-footer"><button type="button" class="button" data-cancel>Cancel</button><button type="submit" class="button primary">${milestone ? 'Save changes' : 'Create milestone'}</button></div></form>`;
  const form = dialog.querySelector('form'), error = form.querySelector('.form-error');
  dialog.querySelector('.close').onclick = dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
  form.onsubmit = async event => {
    event.preventDefault();
    const next = {id:draft.id, ...Object.fromEntries(new FormData(form))};
    if (next.completion === '') delete next.completion;
    else next.completion = Number(next.completion);
    // Keep an automatically generated name in sync when its percentage changes.
    if (milestone?.completion !== undefined && next.title === `${milestone.completion}% completed` && next.completion !== undefined) next.title = '';
    try { saveMilestone({...task, milestones:[...(task.milestones || [])]}, next); } catch (reason) { error.textContent = reason.message; return; }
    const button = form.querySelector('[type="submit"]'); button.disabled = true;
    if (await mutate(target => saveMilestone(target, next))) { dialog.close(); toast(milestone ? 'Milestone updated' : 'Milestone added'); }
    else { error.textContent = 'Unable to save milestone. Please retry.'; button.disabled = false; }
  };
  dialog.showModal();
}

function confirmRemove({ dialog, task, id, mutate, toast }) {
  const milestone = task.milestones.find(item => item.id === id);
  if (!milestone) return;
  dialog.className = '';
  dialog.innerHTML = `<div class="modal-head">REMOVE MILESTONE<button class="close" aria-label="Close removal confirmation">×</button></div><h2>Remove ${esc(milestone.title)}?</h2><p class="field-help">This removes the milestone and its notes from ${esc(task.title)}. This cannot be undone.</p><p class="form-error" role="alert"></p><div class="modal-footer"><button class="button" data-cancel>Cancel</button><button class="button danger" data-confirm>Remove milestone</button></div>`;
  dialog.querySelector('.close').onclick = dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
  dialog.querySelector('[data-confirm]').onclick = async event => {
    event.target.disabled = true;
    if (await mutate(target => removeMilestone(target, id))) { dialog.close(); toast('Milestone removed'); }
    else { dialog.querySelector('.form-error').textContent = 'Unable to remove milestone. Please retry.'; event.target.disabled = false; }
  };
  dialog.showModal();
}

export function openMilestoneExport({ dialog, project, task, download, toast, appearance = 'light' }) {
  project = structuredClone(project); task = structuredClone(task);
  let plan, page = 0, url, closed = false, generating = false;
  dialog.className = 'export-dialog milestone-export-dialog';
  dialog.innerHTML = `<div class="modal-head">MILESTONE CHART<button class="close" aria-label="Close milestone export">×</button></div><h2>Export preview</h2><p class="settings-intro">${esc(task.title)} · ${esc(project.name)} · Task dates, completion targets, and notes</p><div class="export-controls"><label>File format<select id="milestone-export-format"><option value="pdf">PDF (.pdf)</option><option value="png">PNG (.png)</option></select></label><label>Appearance<select id="milestone-export-appearance"><option value="light" ${appearance !== 'dark' ? 'selected' : ''}>Light</option><option value="dark" ${appearance === 'dark' ? 'selected' : ''}>Dark</option></select></label></div><div class="preview-toolbar"><span>PDF continues on additional pages when needed.</span><div class="preview-pagination"><button class="button" data-previous aria-label="Previous preview page">‹</button><span data-page aria-live="polite"></span><button class="button" data-next aria-label="Next preview page">›</button></div></div><p class="form-error" role="alert"></p><div class="export-preview" tabindex="0" aria-label="Milestone export preview"><img alt="Milestone chart export preview"></div><div class="modal-footer"><span role="status" data-status></span><button class="button primary" data-download>Download PDF</button></div>`;
  const $ = selector => dialog.querySelector(selector);
  const format = $('#milestone-export-format'), theme = $('#milestone-export-appearance'), image = $('img');
  const controls = [...dialog.querySelectorAll('button:not(.close), select')];
  dialog.addEventListener('close', () => { closed = true; if (url) URL.revokeObjectURL(url); }, {once:true});
  $('.close').onclick = () => dialog.close();
  function draw() {
    const artifact = plan.page(page);
    if (url) URL.revokeObjectURL(url);
    url = URL.createObjectURL(new Blob([artifact.svg], {type:'image/svg+xml;charset=utf-8'}));
    image.src = url; image.hidden = false; image.style.width = '100%';
    $('[data-page]').textContent = `${page+1} / ${plan.pageCount}`;
    $('[data-previous]').disabled = page === 0;
    $('[data-next]').disabled = page === plan.pageCount - 1;
    $('[data-download]').disabled = false;
  }
  function update() {
    plan = null; page = 0; $('.form-error').textContent = '';
    $('[data-download]').textContent = `Download ${format.value.toUpperCase()}`;
    try { plan = createMilestoneExportPlan({project, task, format:format.value, appearance:theme.value}); draw(); }
    catch (error) { $('.form-error').textContent = error.message; image.hidden = true; $('[data-page]').textContent = '—'; for (const selector of ['[data-download]', '[data-previous]', '[data-next]']) $(selector).disabled = true; }
  }
  format.onchange = theme.onchange = update;
  $('[data-previous]').onclick = () => { if (page > 0) { page--; draw(); } };
  $('[data-next]').onclick = () => { if (page + 1 < plan.pageCount) { page++; draw(); } };
  $('[data-download]').onclick = async () => {
    if (!plan || generating) return;
    generating = true; controls.forEach(control => { control.disabled = true; });
    $('[data-status]').textContent = 'Generating export…'; $('.form-error').textContent = '';
    try {
      const result = await renderExportPlan(plan, () => closed);
      if (!closed) { download(result.blob, result.name); toast('Milestone chart exported'); }
    } catch (error) { if (!closed) $('.form-error').textContent = error.message; }
    finally { generating = false; if (!closed) { controls.forEach(control => { control.disabled = false; }); $('[data-status]').textContent = ''; draw(); } }
  };
  dialog.showModal(); update();
}
