import { renderMilestoneView, bindMilestoneView, openMilestoneEditor, openMilestoneExport } from './milestone-view.js';
import { currentMilestoneDate } from './milestone-chart.js';
import { hasMilestonePeriod, milestoneInTask } from './milestones.js';
import { nextTaskId, formatTaskId } from './task-ids.js';
import { descendantIds, orderTaskTree } from './task-hierarchy.js';
import { reorderTask } from './task-order.js';
import { bindTaskReordering } from './list-reorder.js';
import { createTimeline, ganttRows, toDay, toDate, defaultHorizon, extendTimeline } from './timeline.js';
import { availableColumns, visibleColumns, columnValue } from './list-columns.js';
import { ganttStyle, ganttHeaders, ganttPeriodLabel, taskDateRange } from './gantt-style.js';
import { openExportDialog } from './export-dialog.js';
import { normalize, statusKind, saveTask, removeItem, restoreItem, customDisplay, statusColor, priorityColor } from './model.js';
import { openSettings } from './settings.js';
import { emptyFilters, reconcileFilters, filterListTasks, filterSummary } from './list-filters.js';
import { openFilterDialog } from './filter-dialog.js';
import { validTaskDate, validTaskSchedule, hasCompleteSchedule, isGanttTask, isVisibleGanttTask, setTaskBacklog, settleTaskDependencies } from './task-schedule.js';
import { descriptionHTML, bindTaskDescription, dismissTaskOnBackdrop } from './task-details.js';
const $=s=>document.querySelector(s);let state,project='p1',view='Gantt',query='',filter='All statuses',zoom=1,ganttScale='daily',navContext='project',collapsed=new Set();
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const day=s=>Date.parse(s+'T00:00:00Z')/86400000,date=n=>new Date(n*86400000).toISOString().slice(0,10),initials=s=>s?String(s).split(' ').map(x=>x[0]).join(''):'—';
const labels=key=>state.settings.options[key].map(o=>o.label);
const kind=label=>statusKind(state,label);
const color=label=>statusColor(state,label);
const priorityBadge=label=>`<span class="priority-badge" style="--priority:${priorityColor(state,label)}" title="Priority: ${esc(label)}">${esc(label)}</span>`;
const currentProject=()=>state.projects.find(p=>p.id===project);
new MutationObserver(()=>{if(state&&project&&view==='Milestone'){renderView();bindView();}}).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
let milestoneToday=currentMilestoneDate();
function refreshMilestoneToday(){const today=currentMilestoneDate();if(today!==milestoneToday){milestoneToday=today;if(state&&project&&view==='Milestone'){renderView();bindView();}}}
setInterval(refreshMilestoneToday,60000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshMilestoneToday();});
const groupColor=g=>['#53677d','#6c7e90','#8796a5'][Math.max(0,labels('group').indexOf(g))%3];
const timelineRanges=new Map(),timelinePositions=new Map(),horizons={...defaultHorizon};
const listFilterConfigs=new Map(),milestoneTaskSelections=new Map();
function currentMilestoneTask(){
 const candidates=state.tasks.filter(task=>task.projectId===project);
 const selected=candidates.find(task=>task.id===milestoneTaskSelections.get(project))||candidates.find(task=>task.milestones?.length)||candidates.find(hasMilestonePeriod)||candidates[0];
 if(selected)milestoneTaskSelections.set(project,selected.id);
 return selected;
}
function canExportMilestones(){const task=currentMilestoneTask();return hasMilestonePeriod(task)&&task.milestones?.length&&task.milestones.every(milestone=>milestoneInTask(task,milestone));}
dismissTaskOnBackdrop($('#editor'));
const isListView=()=>view==='List'||view==='Backlog';
const listFilterKey=()=>`${project}:${view==='Backlog'?'backlog':'active'}`;
const backlogAction=task=>`<button class="task-planning-action" data-backlog-task="${task.id}" data-backlog="${!task.backlog}" aria-label="${task.backlog?'Move to active':'Move to backlog'}: ${esc(task.title)}">${task.backlog?'Move to active':'Move to backlog'}</button>`;
const showSubtasks=()=>currentProject()?.ganttShowSubtasks===true;
const ganttVisible=task=>isVisibleGanttTask(task,showSubtasks());
const subtaskCount=count=>`${count} ${count===1?'subtask':'subtasks'}`;
const subtaskCounts=()=>{const counts=new Map();for(const task of state.tasks)if(task.parentId)counts.set(task.parentId,(counts.get(task.parentId)||0)+1);return counts;};
const subtaskAction=task=>`<button class="add-subtask-action" data-add-subtask="${task.id}" aria-label="Add subtask: ${esc(task.title)}">＋ Subtask</button>`;
const taskCount=count=>`${count} ${count===1?'task':'tasks'}`;
function currentListFilters(){const config=reconcileFilters(state,project,listFilterConfigs.get(listFilterKey()));listFilterConfigs.set(listFilterKey(),config);return config;}
function resetListFilters(){listFilterConfigs.set(listFilterKey(),emptyFilters());query='';filter='All statuses';render();}
function openListFilters(){openFilterDialog({dialog:$('#editor'),state,projectId:project,config:currentListFilters(),viewLabel:view==='Backlog'?'Backlog':'List',onApply:config=>{listFilterConfigs.set(listFilterKey(),config);render();}});}
let activeTimeline=null,busy=false;
const timelineKey=()=>`${project}:${ganttScale}`;
function projectTimeline(){
 return createTimeline(state.tasks.filter(t=>t.projectId===project&&ganttVisible(t)),ganttScale,zoom,undefined,{span:horizons[ganttScale],...timelineRanges.get(timelineKey())});
}

function toast(s){$('#toast').textContent=s;$('#toast').classList.add('show');setTimeout(()=>$('#toast').classList.remove('show'),3200);}
async function save(){const r=await fetch('/api/workspace',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(state)});if(!r.ok)throw Error(r.status===413?'Workspace size limit exceeded':'Unable to save');}
async function mutate(fn){if(busy){toast('Save in progress');return false;}busy=true;const old=structuredClone(state);try{fn();await save();render();return true;}catch(error){Object.assign(state,old);render();toast(error.message==='Unable to save'?'Save failed — retry required':error.message);return false;}finally{busy=false;}}
function tasks(){const matches=state.tasks.filter(t=>t.projectId===project&&(view==='Backlog'?t.backlog:!t.backlog)&&t.title.toLowerCase().includes(query.toLowerCase())&&(filter==='All statuses'||t.status===filter));return view==='Gantt'?matches.filter(ganttVisible):isListView()?filterListTasks(state,matches,project,currentListFilters()):matches;}
function render(){if(!state.projects.some(p=>p.id===project))project=state.projects[0]?.id;const p=state.projects.find(p=>p.id===project)||{name:'Workspace',description:'Project planning and task management'},all=state.tasks.filter(t=>t.projectId===project&&(view==='Backlog'?t.backlog:!t.backlog)),done=all.filter(t=>kind(t.status)==='done').length;$('#app').innerHTML=`
<aside><a class="brand" href="/" aria-label="QA Projects" title="QA Projects"><span class="brand-mark" aria-hidden="true">◉</span><span class="brand-name">QA Projects</span></a><button class="workspace" id="workspace-settings" title="Workspace settings"><span class="workspace-icon">S</span><span>Studio workspace<small>Workspace settings</small></span><span>⌄</span></button><div class="nav-label">WORKSPACE</div><button class="nav ${navContext==='overview'?'selected':''}" data-nav="overview" aria-label="Overview" title="Overview" data-view="Overview" aria-current="${navContext==='overview'?'page':'false'}">⌂ <span>Overview</span></button><button class="nav ${navContext==='tasks'?'selected':''}" data-nav="tasks" aria-label="QA Tasks" title="QA Tasks" data-view="List" aria-current="${navContext==='tasks'?'page':'false'}">☑ <span>QA Tasks</span><em>${state.tasks.filter(t=>t.projectId===project&&!t.backlog&&kind(t.status)!=='done').length}</em></button><button class="nav ${navContext==='backlog'?'selected':''}" data-nav="backlog" data-view="Backlog" aria-label="Backlog" title="Backlog" aria-current="${navContext==='backlog'?'page':'false'}">▱ <span>Backlog</span><em>${state.tasks.filter(t=>t.projectId===project&&t.backlog).length}</em></button><div class="nav-label projects-label">PROJECTS <button id="new-project" aria-label="New project">＋</button></div>${state.projects.map(x=>`<button class="nav project ${x.id===project&&navContext==='project'?'selected':''}" data-project="${x.id}" aria-label="${esc(x.name)}" title="${esc(x.name)}"><i style="background:#697d91"></i><span>${esc(x.name)}</span></button>`).join('')}<div class="sidebar-note"><span>Project management</span><p>Planning · Tracking · Reporting</p><button id="add-project">＋ Create project</button></div><button class="nav trash-nav" id="open-trash" aria-label="Trash">⌫ <span>Trash</span><em>${state.trash.length}</em></button></aside>
<main><header><div>Workspace <span>/</span> Projects <span>/</span> <b>${esc(p.name)}</b></div><div class="header-tools"><div class="header-right"><span class="live-dot"></span> Saved <span class="avatar small">AM</span></div><button class="theme-toggle" data-theme-toggle role="switch" aria-label="Dark mode" aria-checked="${document.documentElement.dataset.theme==='dark'}"><span class="theme-toggle-label">Dark mode</span><span class="theme-toggle-track" aria-hidden="true"></span></button></div></header><section class="content"><div class="breadcrumb">PROJECT WORKSPACE</div><div class="project-heading"><div><h1>${esc(p.name)}</h1><p>${esc(p.description)}</p></div><div class="heading-actions"><div class="avatar-stack"><span class="avatar">AM</span><span class="avatar peach">JC</span><span class="avatar purple">ST</span><span class="avatar plus">+1</span></div><button class="button" id="field-settings">⚙ Field settings</button>${project?'<button class="button danger-outline" id="delete-project">Delete project</button>':''}<button class="button" id="export" ${view==='Milestone'&&!canExportMilestones()?'disabled':''}>↗ Export</button><button class="button primary" id="add-task" ${view==='Milestone'&&project&&!hasMilestonePeriod(currentMilestoneTask())?'disabled':''}>＋ Add ${view==='Milestone'?'milestone':'task'}</button></div></div>
<div class="stats"><div><span class="stat-icon lavender">▤</span><section><small>Total tasks</small><strong>${all.length}<em>Project scope</em></strong></section></div><div><span class="stat-icon mint">✓</span><section><small>Completed</small><strong>${done}<em>Completed tasks</em></strong></section></div><div><span class="stat-icon blue">◷</span><section><small>In progress</small><strong>${all.filter(t=>kind(t.status)==='doing').length}<em>Active tasks</em></strong></section></div><div><span class="stat-icon peach">◔</span><section><small>Project progress</small><strong>${all.length?Math.round(done/all.length*100):0}%<div class="progress"><i style="width:${all.length?done/all.length*100:0}%"></i></div></strong></section></div></div>
<div class="tabs">${[['Overview','◫'],['List','☷'],['Board','▥'],['Gantt','▤'],['Milestone','◇'],['Backlog','▱']].map(([v,icon])=>`<button data-view="${v}" class="${view===v?'active':''}">${icon} ${v==='Gantt'?'Gantt chart':v}</button>`).join('')}<span class="tabs-end">Project views</span></div>
${view==='Milestone'?'':`<div class="toolbar"><div class="search">⌕ <input id="search" placeholder="Search tasks" value="${esc(query)}" aria-label="Search tasks"></div><select id="filter" aria-label="Filter status">${['All statuses',...labels('status')].map(s=>`<option ${s===filter?'selected':''}>${esc(s)}</option>`).join('')}</select><div class="toolbar-right">${isListView()&&project?`<button class="button filter-trigger ${currentListFilters().rules.length?'is-active':''}" id="list-filters">Filters${currentListFilters().rules.length?' ('+currentListFilters().rules.length+')':''}</button><button class="button" id="list-columns">Columns</button>`:''}${view==='Gantt'?`<label class="gantt-subtask-toggle"><input type="checkbox" id="show-subtasks" ${showSubtasks()?'checked':''}>Show subtasks</label><button class="button" id="today">Today</button><select id="gantt-scale" aria-label="Gantt display"><option value="daily" ${ganttScale==='daily'?'selected':''}>Daily</option><option value="monthly" ${ganttScale==='monthly'?'selected':''}>Monthly</option><option value="quarterly" ${ganttScale==='quarterly'?'selected':''}>Quarterly</option></select><select id="gantt-horizon" aria-label="Timeline horizon">${(ganttScale==='daily'?[90,180,365]:ganttScale==='monthly'?[12,24,36]:[8,12,20]).map(n=>`<option value="${n}" ${horizons[ganttScale]===n?'selected':''}>${n} ${ganttScale==='daily'?'days':ganttScale==='monthly'?'months':'quarters'}</option>`).join('')}</select><div class="zoom"><button id="zoom-out" aria-label="Zoom out">−</button><span>${Math.round(zoom*100)}%</span><button id="zoom-in" aria-label="Zoom in">＋</button></div>`:''}<span>${taskCount(tasks().length)}</span></div></div>`}<div id="view"></div><div class="bottom-note"><span><i class="live-dot"></i> Project workspace</span><span>QA Projects</span></div></section></main>`;
if(project)renderView();else $('#view').innerHTML='<div class="empty-workspace"><span>▤</span><h2>No projects</h2><p>Project setup required</p><button class="button primary" id="empty-create">＋ Create project</button></div>';bind();}
function renderView(){if(view==='Milestone'){$('#view').innerHTML=renderMilestoneView({...milestoneOptions(),appearance:document.documentElement.dataset.theme});return;}const ts=orderTaskTree(tasks(),state.tasks),counts=subtaskCounts(),parents=new Map(state.tasks.map(t=>[t.id,t]));if(view==='Gantt'){gantt(ts);return;}if(view==='Board'){$('#view').innerHTML=`<div class="board">${labels('status').map(s=>`<section class="column" data-status="${esc(s)}"><h3><i class="status-dot" style="background:${color(s)}"></i>${esc(s)}<span>${ts.filter(t=>t.status===s).length}</span></h3>${ts.filter(t=>t.status===s).map(t=>`<article class="card" style="border-top:3px solid ${color(t.status)}" draggable="true" data-task="${t.id}"><small>${esc(formatTaskId(t.id))} ${priorityBadge(t.priority)}</small><h4>${esc(t.title)}</h4>${t.parentId?`<p class="task-parent">Subtask · ${esc(parents.get(t.parentId)?.title||'')}</p>`:''}${counts.get(t.id)?`<p>${subtaskCount(counts.get(t.id))}</p>`:''}<p>${esc(t.group)}</p><footer><span class="avatar small">${esc(initials(t.owner))}</span><span>${t.end?t.end.slice(5):'—'}</span></footer>${subtaskAction(t)}${backlogAction(t)}</article>`).join('')}<button class="add-inline" data-add-status="${esc(s)}">＋ Add task</button></section>`).join('')}</div>`;return;}
if(view==='Overview'){$('#view').innerHTML=`<div class="overview"><section><h2>Project summary</h2><p>Task completion by group</p>${labels('group').map(g=>{const group=ts.filter(t=>t.group===g);const pct=group.length?Math.round(group.filter(t=>kind(t.status)==='done').length/group.length*100):0;return `<div class="overview-row"><span style="color:${groupColor(g)}">●</span><b>${esc(g)}</b><span>${group.length} tasks</span><div class="progress"><i style="width:${pct}%;background:${groupColor(g)}"></i></div><b>${pct}%</b></div>`;}).join('')}</section><section><h3>Upcoming deadlines</h3>${ts.filter(t=>kind(t.status)!=='done'&&validTaskDate(t.end)).sort((a,b)=>a.end.localeCompare(b.end)).slice(0,4).map(t=>`<button class="milestone" data-task="${t.id}"><span>◇</span><b>${esc(t.title)}<small>${t.end} · ${esc(t.owner||'Unassigned')}</small></b>↗</button>`).join('')||'<p>No pending tasks</p>'}</section></div>`;return;}
const columns=visibleColumns(state,currentProject()),conditions=currentListFilters();
const summary=conditions.rules.length?`<div class="list-filter-summary" aria-label="Active List filters"><span>Match: ${conditions.match==='any'?'Any':'All'}</span>${conditions.rules.map(rule=>`<button class="filter-chip" data-remove-filter="${rule.id}" aria-label="Remove filter: ${esc(filterSummary(state,project,rule))}"><span>${esc(filterSummary(state,project,rule))}</span><span aria-hidden="true">×</span></button>`).join('')}<button class="button" id="clear-list-filters">Clear filters</button></div>`:'';
$('#view').innerHTML=`${view==='Backlog'?'<div class="backlog-heading"><h2>Backlog</h2><p>Tasks awaiting planning</p></div>':''}${summary}<p class="list-order-help" id="list-order-help">Drag the handle to reorder tasks, or focus it and press Alt + ↑ / ↓. Subtasks move within their parent.</p><div class="list" style="--list-columns:28px minmax(240px,2fr) ${columns.map(c=>`minmax(${c.width}px,1fr)`).join(' ')} 225px;--list-min:${565+columns.reduce((sum,c)=>sum+c.width+12,0)}px"><div class="list-row list-head"><span aria-hidden="true"></span><span>Task name</span>${columns.map(c=>`<span>${esc(c.label)}</span>`).join('')}<span>Actions</span></div>${ts.map(t=>`<div class="list-row" data-reorder-row="${t.id}"><button type="button" class="task-drag-handle" draggable="true" data-reorder-handle="${t.id}" aria-label="Reorder ${esc(t.title)}" aria-describedby="list-order-help" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" title="Drag to reorder · Alt + ↑ / ↓"><span aria-hidden="true">⠿</span></button><button class="task-title" data-task="${t.id}" style="--task-indent:${Math.min(t.depth||0,5)*16}px"><i class="task-check" style="border-color:${color(t.status)};color:${color(t.status)};background:${color(t.status)}18">${kind(t.status)==='done'?'✓':''}</i><span class="task-title-text">${esc(t.title)}${t.parentId?`<small>↳ ${esc(parents.get(t.parentId)?.title||'Parent task')}</small>`:''}${counts.get(t.id)?`<small>${subtaskCount(counts.get(t.id))}</small>`:''}</span></button>${columns.map(c=>c.id==='priority'?`<span>${priorityBadge(t.priority)}</span>`:c.id==='status'?`<span><i class="badge status-badge" style="--status:${color(t.status)}">${esc(t.status)}</i></span>`:c.id==='description'?`<span class="description-content description-cell">${descriptionHTML(t.description||'—')}</span>`:`<span class="custom-value" title="${esc(columnValue(state,t,c))}">${esc(columnValue(state,t,c))}</span>`).join('')}<div class="task-actions">${subtaskAction(t)}${backlogAction(t)}<button class="delete-task-row" data-delete-task="${t.id}" aria-label="Delete task ${esc(t.title)}">Delete</button></div></div>`).join('')}${!ts.length?`<div class="list-empty"><h3>${query||filter!=='All statuses'||conditions.rules.length?'No matching tasks':view==='Backlog'?'Backlog empty':'No tasks'}</h3>${query||filter!=='All statuses'||conditions.rules.length?'<button class="button" id="reset-list-filters">Reset filters</button>':''}</div>`:''}<button class="add-inline" id="list-add">＋ Add task</button></div>`;}

function gantt(ts){
 const timeline=projectTimeline();activeTimeline=timeline;
 const {start,end,width,dayWidth}=timeline,rows=ganttRows(ts,labels('group'),collapsed,state.tasks);
 const today=day(new Date().toISOString().slice(0,10)),labelWidth=window.innerWidth<=760?220:ganttStyle.labelWidth,key=timelineKey();
 const {rowHeight,headerHeight,bodyPadding}=ganttStyle,headers=ganttHeaders(timeline);
 const unscheduled=state.tasks.filter(t=>t.projectId===project&&!t.backlog&&(showSubtasks()||!t.parentId)&&!hasCompleteSchedule(t)).length;
 const ticks=(items,level)=>`<div class="periods ${level}">${items.map(t=>`<span class="period-tick" style="left:${t.x}px;width:${t.width}px"><span class="${level==='period-bottom'&&today>=t.start&&today<t.end?'current-period':''}">${esc(level==='period-bottom'?ganttPeriodLabel(t,ganttScale):t.label)}</span></span>`).join('')}</div>`;
 const taskRow=t=>{
  if(!t.id)return `<button class="group-name" data-group="${esc(t.group)}"><span>${collapsed.has(t.group)?'›':'⌄'} ${esc(t.group)}</span><small>${ts.filter(x=>x.group===t.group).length}</small></button><div class="group-track"></div>`;
  const x=(day(t.start)-start)*dayWidth,barWidth=Math.max(4,(day(t.end)-day(t.start)+1)*dayWidth),range=taskDateRange(t);
  let labelX=x+(t.start===t.end?16:barWidth)+8,anchor='start';
  if(labelX+range.length*7>width){labelX=x-8;anchor='end';if(labelX-range.length*7<0){labelX=x+barWidth-8;}}
  const fmt=value=>new Date(value+'T00:00:00Z').toLocaleDateString('en',{month:'short',day:'numeric',...(t.start.slice(0,4)!==t.end.slice(0,4)?{year:'2-digit'}:{}),timeZone:'UTC'});
  return `<button class="gantt-task" data-task="${t.id}" style="--task-indent:${Math.min(t.depth||0,5)*14}px" title="${esc(t.parentName? t.parentName+' / '+t.title:t.title)}"><span>${t.parentId?'↳ ':''}${esc(t.title)}</span><span class="gantt-task-date">${esc(fmt(t.start)+' - '+fmt(t.end))}</span></button>
   <div class="track"><button class="bar ${t.start===t.end?'diamond':''}" data-task="${t.id}" aria-label="${esc(t.title)}" title="${esc(t.title)} | ${esc(t.status)} | ${t.start} – ${t.end} · Drag: reschedule" style="left:${x}px;width:${barWidth}px;--bar:${color(t.status)}"><i style="width:${t.progress}%"></i></button><span class="bar-date ${anchor==='end'?'align-end':''}" style="left:${labelX}px">${esc(range)}</span></div>`;
 };
 $('#view').innerHTML=`<div class="gantt-shell"><h2 class="gantt-project-name">${esc(currentProject().name)}</h2>${unscheduled?`<div class="gantt-schedule-note"><span>Unscheduled · ${taskCount(unscheduled)}</span><button class="button" id="view-unscheduled">View tasks</button></div>`:!ts.length?'<div class="gantt-schedule-note">No scheduled tasks</div>':''}<div class="gantt-navigation"><button class="button" id="timeline-earlier" aria-label="Scroll earlier" title="Earlier periods; extends the range at the start">‹</button><span id="timeline-visible-range"></span><button class="button" id="timeline-later" aria-label="Scroll later" title="Later periods; extends the range at the end">›</button><input id="timeline-scroll" type="range" min="0" value="0" step="1" aria-label="Scroll timeline"></div><div class="gantt-scroll" tabindex="0" aria-label="Scrollable Gantt chart"><div class="gantt" data-scale="${ganttScale}" style="--label-width:${labelWidth}px;--timeline:${width}px;--cell:${dayWidth}px;--grid:${ganttScale==='daily'?dayWidth:0}px">
 <div class="gantt-head task-label"><span>Task name <small>${ts.length}</small></span><span class="gantt-schedule-heading">Schedule</span></div>
 <div class="gantt-head dates">${ticks(headers.top,'period-top')}${ticks(headers.bottom,'period-bottom')}</div>
 <div class="gantt-spacer sticky-spacer"></div><div class="gantt-spacer"></div>
 ${rows.map(taskRow).join('')}
 <div class="gantt-spacer sticky-spacer"></div><div class="gantt-spacer"></div>
 <button class="add-inline gantt-add" id="gantt-add">＋ Add task</button><div class="track"></div>
 <svg class="dependencies" style="left:${labelWidth}px;top:${headerHeight+bodyPadding}px" width="${width}" height="${rows.length*rowHeight}">${rows.flatMap((t,i)=>(t.dependencies||[]).map(id=>{const j=rows.findIndex(x=>x.id===id);if(j<0)return '';const previous=rows[j],x=(day(previous.end)-start+1)*dayWidth,y=j*rowHeight+rowHeight/2,x2=(day(t.start)-start)*dayWidth,y2=i*rowHeight+rowHeight/2;return `<path d="M${x},${y} H${x+6} V${y2} H${x2}"/><circle cx="${x2}" cy="${y2}" r="2"/>`;})).join('')}</svg>
 <div class="period-grid" style="left:${labelWidth}px;width:${width}px">${headers.bottom.map(t=>`<i style="left:${t.x}px"></i>`).join('')}</div>
 ${today>=start&&today<end?`<div class="today-line" style="left:${labelWidth+(today-start)*dayWidth+dayWidth/2}px"><span>TODAY</span></div>`:''}</div></div>
 <div class="gantt-footer"><div>${labels('status').map(status=>`<span><i style="background:${color(status)}"></i>${esc(status)}</span>`).join('')}<span>◇ Milestone</span></div></div></div>`;
 const scroller=$('.gantt-scroll'),slider=$('#timeline-scroll');
 scroller.dataset.dayWidth=dayWidth;
 const visibleWidth=()=>Math.max(40,scroller.clientWidth-labelWidth);
 const sync=()=>{
  if(!scroller.isConnected)return;
  const first=Math.min(end-1,start+Math.floor(scroller.scrollLeft/dayWidth)),last=Math.min(end-1,first+Math.ceil(visibleWidth()/dayWidth)-1);
  slider.max=Math.max(0,scroller.scrollWidth-scroller.clientWidth);slider.value=scroller.scrollLeft;
  slider.setAttribute('aria-valuetext',`${toDate(first)} to ${toDate(last)}`);
  $('#timeline-visible-range').textContent=`${toDate(first)} – ${toDate(last)}`;
  timelinePositions.set(key,start+scroller.scrollLeft/dayWidth);
 };
 const firstTask=state.tasks.filter(t=>t.projectId===project&&ganttVisible(t)).map(t=>day(t.start));
 const focus=timelinePositions.get(key)??((firstTask.length?Math.min(...firstTask):today)-visibleWidth()/dayWidth*0.15);
 scroller.scrollLeft=Math.max(0,(focus-start)*dayWidth);
 scroller.onscroll=sync;slider.oninput=()=>{scroller.scrollLeft=Number(slider.value);sync();};
 $('#timeline-earlier').onclick=()=>panTimeline(-1);
 $('#timeline-later').onclick=()=>panTimeline(1);
 scroller.onkeydown=e=>{if(e.target!==scroller)return;if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();panTimeline(e.key==='ArrowLeft'?-1:1);}};
 sync();
}
function panTimeline(direction){
 const scroller=$('.gantt-scroll');if(!scroller||!activeTimeline)return;
 const amount=Math.max(100,scroller.clientWidth-(window.innerWidth<=760?220:ganttStyle.labelWidth))*0.8;
 const atEdge=direction<0?scroller.scrollLeft<2:scroller.scrollLeft>=scroller.scrollWidth-scroller.clientWidth-2;
 if(atEdge){
  const position=activeTimeline.start+scroller.scrollLeft/activeTimeline.dayWidth,expanded=extendTimeline(activeTimeline,direction);
  timelineRanges.set(timelineKey(),{start:expanded.start,end:expanded.end});
  timelinePositions.set(timelineKey(),position+direction*amount/activeTimeline.dayWidth);render();
 }else scroller.scrollBy({left:direction*amount,behavior:'smooth'});
}
function focusToday(){
 if(!activeTimeline)return;
 const today=toDay(new Date().toISOString().slice(0,10));
 timelineRanges.set(timelineKey(),{start:Math.min(activeTimeline.start,today-30),end:Math.max(activeTimeline.end,today+31)});
 const visible=Math.max(40,($('.gantt-scroll')?.clientWidth||600)-(window.innerWidth<=760?220:ganttStyle.labelWidth));
 timelinePositions.set(timelineKey(),today-visible/activeTimeline.dayWidth*0.25);render();
}
function bind(){document.querySelectorAll('[data-project]').forEach(b=>b.onclick=()=>{project=b.dataset.project;navContext='project';query='';filter='All statuses';collapsed.clear();render();});document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>{view=b.dataset.view;navContext=b.dataset.nav||(view==='Overview'?'overview':view==='List'?'tasks':view==='Backlog'?'backlog':'project');render();});if($('#search'))$('#search').oninput=e=>{query=e.target.value;if(project){renderView();bindView();}const count=$('.toolbar-right>span:last-child');if(count)count.textContent=taskCount(tasks().length);};if($('#filter'))$('#filter').onchange=e=>{filter=e.target.value;render();};$('#add-task').onclick=()=>!project?newProject():view==='Milestone'?openMilestoneEditor(milestoneOptions()):edit();$('#workspace-settings').onclick=$('#field-settings').onclick=settings;$('#open-trash').onclick=openTrash;if($('#delete-project'))$('#delete-project').onclick=()=>confirmDelete('project',project);if($('#empty-create'))$('#empty-create').onclick=newProject;$('#new-project').onclick=$('#add-project').onclick=newProject;$('#export').onclick=()=>view==='Milestone'?openMilestoneExport({...milestoneOptions(),download,appearance:document.documentElement.dataset.theme}):view==='Gantt'?openExport():exportData();if($('#list-columns'))$('#list-columns').onclick=columnSettings;if($('#list-filters'))$('#list-filters').onclick=openListFilters;if($('#show-subtasks'))$('#show-subtasks').onchange=async e=>{const checked=e.target.checked;if(await mutate(()=>{currentProject().ganttShowSubtasks=checked;}))toast(checked?'Subtasks visible on Gantt':'Subtasks hidden on Gantt');};if($('#gantt-scale'))$('#gantt-scale').onchange=e=>{ganttScale=e.target.value;zoom=1;render();};if($('#today'))$('#today').onclick=focusToday;if($('#gantt-horizon'))$('#gantt-horizon').onchange=e=>{horizons[ganttScale]=Number(e.target.value);timelineRanges.delete(timelineKey());render();};if($('#zoom-in'))$('#zoom-in').onclick=()=>{zoom=Math.min(2,zoom+0.25);render();};if($('#zoom-out'))$('#zoom-out').onclick=()=>{zoom=Math.max(0.5,zoom-0.25);render();};bindView();}
function settleDependencies(){settleTaskDependencies(state.tasks);}
function bindListOrder(){
 const list=$('.list');
 bindTaskReordering({list,tasks:state.tasks,onMove:async(taskId,targetId,placement)=>{
  if(busy){toast('Save in progress');return false;}
  const draft={tasks:state.tasks};
  if(!reorderTask(draft,taskId,targetId,placement))return false;
  const scrollLeft=list.scrollLeft,scrollTop=window.scrollY;
  const saved=await mutate(()=>{state.tasks=draft.tasks;});
  if($('.list'))$('.list').scrollLeft=scrollLeft;
  window.scrollTo({top:scrollTop,behavior:'instant'});
  if(saved)toast('Task order saved');
  return saved;
 }});
}
function showUnscheduled(){view='List';navContext='tasks';query='';filter='All statuses';listFilterConfigs.set(listFilterKey(),{match:'any',rules:['start','end'].map(field=>({id:crypto.randomUUID(),field,type:'date',operator:'empty'}))});render();}
function milestoneOptions(){
 const projectId=project,task=currentMilestoneTask(),taskId=task?.id;
 return {project:currentProject(),task,tasks:orderTaskTree(state.tasks.filter(t=>t.projectId===project),state.tasks),dialog:$('#editor'),toast,
  onSelectTask:id=>{milestoneTaskSelections.set(projectId,id);render();},
  onEditTask:()=>edit(state.tasks.find(t=>t.id===taskId)),onNewTask:()=>edit(),
  mutate:change=>mutate(()=>{const target=state.tasks.find(t=>t.id===taskId&&t.projectId===projectId),parent=state.projects.find(p=>p.id===projectId);if(!target||!parent)throw Error('Task unavailable');change(target,parent);})};
}
function bindView(){if(view==='Milestone'&&project)bindMilestoneView({container:$('#view'),...milestoneOptions()});bindListOrder();document.querySelectorAll('[data-add-subtask]').forEach(button=>button.onclick=event=>{event.stopPropagation();edit(null,labels('status')[0],state.tasks.find(t=>t.id===button.dataset.addSubtask));});if($('#view-unscheduled'))$('#view-unscheduled').onclick=showUnscheduled;document.querySelectorAll('[data-backlog-task]').forEach(button=>button.onclick=async event=>{event.stopPropagation();const backlog=button.dataset.backlog==='true';if(await mutate(()=>{setTaskBacklog(state,button.dataset.backlogTask,backlog);settleDependencies();}))toast(backlog?'Task moved to Backlog':'Task moved to active tasks');});for(const id of ['clear-list-filters','reset-list-filters'])if($('#'+id))$('#'+id).onclick=resetListFilters;document.querySelectorAll('[data-remove-filter]').forEach(button=>button.onclick=()=>{const config=currentListFilters();config.rules=config.rules.filter(rule=>rule.id!==button.dataset.removeFilter);listFilterConfigs.set(listFilterKey(),config);render();});document.querySelectorAll('[data-delete-task]').forEach(b=>b.onclick=()=>confirmDelete('task',b.dataset.deleteTask));document.querySelectorAll('[data-task]').forEach(b=>{b.onclick=()=>edit(state.tasks.find(t=>t.id===b.dataset.task));if(b.classList.contains('bar'))b.onpointerdown=e=>{const x=e.clientX,t=state.tasks.find(t=>t.id===b.dataset.task);b.setPointerCapture(e.pointerId);b.onpointerup=ev=>{const delta=Math.round((ev.clientX-x)/Number($('.gantt-scroll').dataset.dayWidth));if(delta){b.onclick=null;mutate(()=>{t.start=date(day(t.start)+delta);t.end=date(day(t.end)+delta);settleDependencies();});}b.onpointerup=null;};};b.ondragstart=e=>e.dataTransfer.setData('text/plain',b.dataset.task);});document.querySelectorAll('[data-status]').forEach(c=>{c.ondragover=e=>e.preventDefault();c.ondrop=e=>{e.preventDefault();const t=state.tasks.find(t=>t.id===e.dataTransfer.getData('text/plain'));if(t)mutate(()=>{t.status=c.dataset.status;t.progress=kind(t.status)==='done'?100:kind(t.status)==='todo'?0:50;});};});document.querySelectorAll('[data-group]').forEach(b=>b.onclick=()=>{collapsed.has(b.dataset.group)?collapsed.delete(b.dataset.group):collapsed.add(b.dataset.group);render();});document.querySelectorAll('[data-add-status]').forEach(b=>b.onclick=()=>edit(null,b.dataset.addStatus));for(const id of ['list-add','gantt-add'])if($('#'+id))$('#'+id).onclick=()=>edit();}
function customInput(field,t){
 const value=t.customValues?.[field.id]??'',name='custom:'+field.id;
 if(field.type==='dropdown')return `<label>${esc(field.name)}<select name="${name}" aria-label="${esc(field.name)}"><option value="">Unspecified</option>${field.options.map(o=>`<option value="${o.id}" ${value===o.id?'selected':''}>${esc(o.label)}</option>`).join('')}</select></label>`;
 if(field.type==='checkbox')return `<label class="checkbox-field"><input type="checkbox" name="${name}" ${value===true?'checked':''}>${esc(field.name)}</label>`;
 return `<label>${esc(field.name)}<input name="${name}" aria-label="${esc(field.name)}" type="${field.type}" ${field.type==='number'?'step="any"':'maxlength="500"'} value="${esc(value)}"></label>`;
}
function edit(task,status=labels('status')[0],parent=null){
 const t=task||{title:'',owner:'',status,priority:parent?.priority||labels('priority')[0],group:parent?.group||labels('group')[0],start:'',end:'',backlog:parent?parent.backlog:view==='Backlog',parentId:parent?.id||'',description:'',dependencies:[],customValues:{},progress:0};
 const descendants=descendantIds(state.tasks,t.id),children=state.tasks.filter(child=>child.parentId===t.id&&t.id);
 const parentOptions=orderTaskTree(state.tasks.filter(candidate=>candidate.projectId===project&&candidate.id!==t.id&&!descendants.has(candidate.id)),state.tasks);
 const select=name=>`<label>${name==='owner'?'QA Owner':name[0].toUpperCase()+name.slice(1)}<select name="${name}" ${name==='priority'?`class="priority-select" style="--priority:${priorityColor(state,t.priority)}"`:''}>${name==='owner'?`<option value="" ${!t.owner?'selected':''}>Unassigned</option>`:''}${labels(name).map(v=>`<option value="${esc(v)}" ${v===t[name]?'selected':''} ${name==='priority'?`style="--priority-option:${priorityColor(state,v)}"`:''}>${esc(v)}</option>`).join('')}</select></label>`;
 $('#editor').className='';
 $('#editor').innerHTML=`<form id="task-form"><div class="modal-head"><span>${task?esc(formatTaskId(task.id)):parent?'NEW SUBTASK':'NEW TASK'}</span><button type="button" class="close" aria-label="Close task">×</button></div><h2>${task?t.parentId?'Subtask details':'Task details':parent?'New subtask':'New task'}</h2><label>Task name<input name="title" required maxlength="160" value="${esc(t.title)}" placeholder="Task name"></label><label>Parent task <span class="field-optional">Optional</span><select name="parentId"><option value="">None</option>${parentOptions.map(candidate=>`<option value="${candidate.id}" ${candidate.id===t.parentId?'selected':''}>${esc(candidate.title)} · ${esc(formatTaskId(candidate.id))}</option>`).join('')}</select></label><label>Planning<select name="planning"><option value="active" ${!t.backlog?'selected':''}>Active tasks</option><option value="backlog" ${t.backlog?'selected':''}>Backlog</option></select></label><div class="form-grid">${['owner','status','priority','group'].map(select).join('')}<label>Start date <span class="field-optional">Optional</span><input type="date" name="start" aria-label="Start date" value="${t.start||''}"></label><label>End date <span class="field-optional">Optional</span><input type="date" name="end" aria-label="End date" value="${t.end||''}"></label></div><div class="description-field"><div class="description-heading"><label id="description-label" for="task-description">Description</label><button type="button" id="edit-description" aria-controls="task-description description-preview">Edit</button></div><textarea id="task-description" name="description" rows="4" placeholder="Task description">${esc(t.description)}</textarea><div id="description-preview" class="description-content" role="region" aria-labelledby="description-label"></div><div id="description-links" class="description-content" aria-label="Description links" hidden></div></div><label>Predecessor task<select name="dependency"><option value="">None</option>${state.tasks.filter(x=>x.projectId===project&&x.id!==task?.id).map(x=>`<option value="${x.id}" ${t.dependencies.includes(x.id)?'selected':''}>${esc(x.title)}</option>`).join('')}</select></label>
 ${state.settings.customFields.length?`<div class="custom-fields"><h3>Custom fields</h3><div class="form-grid">${state.settings.customFields.map(f=>customInput(f,t)).join('')}</div></div>`:''}
 ${task?`<section class="subtask-section" aria-label="Subtasks"><div class="subtask-heading"><h3>Subtasks <span>${children.length}</span></h3><button type="button" class="button" data-task-action="add-subtask">＋ Add subtask</button></div><p class="field-help">Changes saved when opening or adding subtasks.</p><div class="subtask-list">${children.map(child=>`<button type="button" class="subtask-row" data-open-subtask="${child.id}"><span><b>${esc(child.title)}</b><small>${esc(formatTaskId(child.id))} · ${child.backlog?'Backlog':'Active tasks'}</small></span><span class="badge status-badge" style="--status:${color(child.status)}">${esc(child.status)}</span></button>`).join('')||'<p class="subtask-empty">No subtasks</p>'}</div></section>`:''}
 <p class="field-help">Gantt chart: active tasks with both dates. Dropdown options and custom fields: Field settings.</p><p class="form-error" id="form-error" role="alert"></p><div class="modal-footer">${task?'<button type="button" class="button danger-outline" id="delete-task">Delete task</button>':'<span></span>'}<button class="button primary" type="submit">${task?'Save changes':parent?'Create subtask':'Create task'}</button></div></form>`;
 bindTaskDescription($('#task-form'),!task||!t.description);
 $('#editor').showModal();$('.close').onclick=()=>$('#editor').close();
 const prioritySelect=$('#task-form select[name="priority"]');prioritySelect.onchange=()=>prioritySelect.style.setProperty('--priority',priorityColor(state,prioritySelect.value));
 if($('#delete-task'))$('#delete-task').onclick=()=>confirmDelete('task',t.id);
 let navigation=null;
 for(const button of $('#task-form').querySelectorAll('[data-task-action],[data-open-subtask]'))button.onclick=()=>{navigation={action:button.dataset.taskAction,openChild:button.dataset.openSubtask};$('#task-form').requestSubmit();navigation=null;};
 $('#task-form').onsubmit=async e=>{
  e.preventDefault();const destination=navigation,form=e.target,values=Object.fromEntries(new FormData(form));values.title=values.title.trim();
  if(!values.title){$('#form-error').textContent='Task name required';return;}
  values.backlog=values.planning==='backlog';delete values.planning;
  if(!validTaskSchedule(values)){$('#form-error').textContent='Invalid dates — end date must be on or after start date';return;}
  const dep=values.dependency;
  if(dep){let seen=new Set();function cycle(id){if(id===t.id)return true;if(seen.has(id))return false;seen.add(id);return (state.tasks.find(x=>x.id===id)?.dependencies||[]).some(cycle);}
   if(cycle(dep)){$('#form-error').textContent='Circular dependency';return;}
   const before=state.tasks.find(x=>x.id===dep);if(isGanttTask(values)&&before&&isGanttTask(before)&&values.start<=before.end){$('#form-error').textContent=`Schedule conflict — start date must follow ${before.end}`;return;}}
  delete values.dependency;const customValues={};
  for(const f of state.settings.customFields){const key='custom:'+f.id;customValues[f.id]=f.type==='checkbox'?values[key]==='on':values[key]||'';delete values[key];}
  const next={...t,...values,customValues,id:t.id||nextTaskId(state),projectId:project,dependencies:dep?[dep]:[],progress:kind(values.status)==='done'?100:kind(values.status)==='doing'?50:0};
  const draft={tasks:state.tasks,trash:state.trash,nextTaskNumber:state.nextTaskNumber};
  try{saveTask(draft,next);}catch(error){$('#form-error').textContent=error.message;return;}
  const action=destination?.action,openChild=destination?.openChild;
  const submits=[...form.querySelectorAll('[type="submit"],[data-task-action],[data-open-subtask]')];submits.forEach(button=>button.disabled=true);
  const ok=await mutate(()=>{state.tasks=draft.tasks;state.nextTaskNumber=draft.nextTaskNumber;settleDependencies();});
  if(ok){
   $('#editor').close();
   if(action==='add-subtask')edit(null,labels('status')[0],state.tasks.find(candidate=>candidate.id===next.id));
   else if(openChild)edit(state.tasks.find(candidate=>candidate.id===openChild));
  }else {$('#form-error').textContent='Unable to save task';submits.forEach(button=>button.disabled=false);}
 };
}
function settings(){openSettings({state,dialog:$('#editor'),mutate,onSaved:()=>{filter='All statuses';collapsed.clear();render();toast('Settings saved');}});}
function confirmDelete(type,id){
 const item=type==='project'?state.projects.find(p=>p.id===id):state.tasks.find(t=>t.id===id);if(!item)return;
 const title=item.name||item.title,count=type==='project'?state.tasks.filter(t=>t.projectId===id).length:descendantIds(state.tasks,id).size;
 $('#editor').className='';$('#editor').innerHTML=`<div class="modal-head">DELETE ${type.toUpperCase()}<button class="close" aria-label="Close deletion dialog">×</button></div><h2>Deletion confirmation</h2><p class="settings-intro"><strong>${esc(title)}</strong></p><p class="settings-intro">${type==='project'?`Scope: project and ${count} tasks. Destination: Trash.`:`Scope: task${count?` and ${subtaskCount(count)}`:''}. Dependency links: removed. Destination: Trash.`} Restoration: sidebar Trash.</p><div class="modal-footer"><button class="button" id="cancel-delete">Cancel</button><button class="button danger" id="confirm-delete">Delete ${type}</button></div>`;
 $('#editor').showModal();$('.close').onclick=$('#cancel-delete').onclick=()=>$('#editor').close();
 $('#confirm-delete').onclick=async e=>{e.target.disabled=true;if(await mutate(()=>removeItem(state,type,id))){$('#editor').close();toast(`${type==='project'?'Project':'Task'} moved to Trash`);}else e.target.disabled=false;};
}
function openTrash(){
 $('#editor').className='';$('#editor').innerHTML=`<div class="modal-head">WORKSPACE TRASH<button class="close" aria-label="Close trash">×</button></div><h2>Deleted items</h2><p class="settings-intro">Project and task recovery</p>${state.trash.map(e=>`<div class="trash-item"><span><b>${esc(e.name)}</b><small>${e.kind==='project'?`Project · ${e.tasks.length} tasks`:`Task${e.tasks.length>1?' · '+subtaskCount(e.tasks.length-1):''}`} · ${e.deletedAt.slice(0,10)}</small></span><button class="button" data-restore="${e.id}">Restore</button></div>`).join('')||'<div class="settings-empty">No deleted items</div>'}`;
 $('#editor').showModal();$('.close').onclick=()=>$('#editor').close();
 document.querySelectorAll('[data-restore]').forEach(b=>b.onclick=async()=>{b.disabled=true;if(await mutate(()=>restoreItem(state,b.dataset.restore))){openTrash();toast('Item restored');}else b.disabled=false;});
}
function newProject(){$('#editor').className='';$('#editor').innerHTML='<form id="project-form"><div class="modal-head">NEW PROJECT<button type="button" class="close">×</button></div><h2>New project</h2><label>Project name<input name="name" required maxlength="80" placeholder="Project name"></label><label>Description<textarea name="description" rows="3" placeholder="Project description"></textarea></label><div class="modal-footer"><span></span><button class="button primary">Create project</button></div></form>';$('#editor').showModal();$('.close').onclick=()=>$('#editor').close();$('#project-form').onsubmit=async e=>{e.preventDefault();const p={...Object.fromEntries(new FormData(e.target)),id:crypto.randomUUID(),color:'#53677d'};p.name=p.name.trim();if(!p.name)return;if(await mutate(()=>state.projects.push(p))){project=p.id;navContext='project';query='';filter='All statuses';$('#editor').close();render();}};}
function columnSettings(){
 const available=availableColumns(state),selected=new Set(visibleColumns(state,currentProject()).map(c=>c.id));
 let ordered=[...visibleColumns(state,currentProject()),...available.filter(c=>!selected.has(c.id))];
 $('#editor').className='';
 function draw(){
 $('#editor').innerHTML=`<div class="modal-head">LIST VIEW<button class="close" aria-label="Close column settings">×</button></div><h2>Displayed fields</h2><p class="settings-intro">Project column visibility and order</p><p class="field-help">Task name and Actions: always visible</p><div class="column-options">${ordered.map((c,i)=>`<div class="column-option"><label><input type="checkbox" data-column="${c.id}" ${selected.has(c.id)?'checked':''}>${esc(c.label)}</label><button class="icon-button" data-move="${c.id}" data-direction="-1" aria-label="Move ${esc(c.label)} up" ${i===0?'disabled':''}>↑</button><button class="icon-button" data-move="${c.id}" data-direction="1" aria-label="Move ${esc(c.label)} down" ${i===ordered.length-1?'disabled':''}>↓</button></div>`).join('')}</div><div class="modal-footer"><button class="button" id="reset-columns">Default fields</button><button class="button primary" id="save-columns">Apply</button></div>`;
 $('.close').onclick=()=>$('#editor').close();
 document.querySelectorAll('[data-column]').forEach(input=>input.onchange=()=>input.checked?selected.add(input.dataset.column):selected.delete(input.dataset.column));
 document.querySelectorAll('[data-move]').forEach(b=>b.onclick=()=>{const i=ordered.findIndex(c=>c.id===b.dataset.move),j=i+Number(b.dataset.direction);[ordered[i],ordered[j]]=[ordered[j],ordered[i]];draw();});
 $('#reset-columns').onclick=()=>{const defaults=visibleColumns(state,{});selected.clear();defaults.forEach(c=>selected.add(c.id));ordered=[...defaults,...available.filter(c=>!selected.has(c.id))];draw();};
 $('#save-columns').onclick=async e=>{e.target.disabled=true;if(await mutate(()=>{currentProject().listColumns=ordered.filter(c=>selected.has(c.id)).map(c=>c.id);})){ $('#editor').close();toast('List fields updated'); }else e.target.disabled=false;};
 }
 draw();$('#editor').showModal();
}
function download(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function openExport(){
 if(!tasks().length){toast('No scheduled tasks available for export');return;}
 const snapshot=structuredClone(state);
 openExportDialog({dialog:$('#editor'),state:snapshot,project:snapshot.projects.find(p=>p.id===project)||{name:'Workspace'},tasks:structuredClone(tasks()),timeline:projectTimeline(),download,toast,appearance:document.documentElement.dataset.theme});
}
function exportData(){const ts=orderTaskTree(tasks(),state.tasks);if(!ts.length){toast('No tasks available for export');return;}
 const columns=visibleColumns(state,currentProject());
 const content=[['Task name',...columns.map(c=>c.label)],...ts.map(t=>[t.title,...columns.map(c=>columnValue(state,t,c))])].map(row=>row.map(v=>'"'+String(v).replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"').join(',')).join('\n');
 download(new Blob([content],{type:'text/csv;charset=utf-8'}),'project-tasks.csv');toast('Export downloaded');
}
try{const r=await fetch('/api/workspace');if(!r.ok)throw Error();state=normalize(await r.json());project=state.projects[0]?.id;render();}catch{$('#app').innerHTML='<div class="load-error"><h1>Workspace unavailable</h1><p>Server connection error</p><button onclick="location.reload()">Retry</button></div>';}
