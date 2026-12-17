import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, removeItem, restoreItem, saveTask } from '../public/model.js';
import { saveMilestone, removeMilestone, sortedMilestones, validateMilestones, validateWorkspaceMilestones, milestoneInTask, assignProjectMilestone, milestoneLabel } from '../public/milestones.js';
import { buildMilestoneSVG, createMilestoneExportPlan, milestoneRange, layoutMilestoneTimeline, currentMilestoneDate } from '../public/milestone-chart.js';

const milestone = (id, date='2026-12-18', extra={}) => ({id, date, title:`Release ${id}`, notes:'QA acceptance criteria', ...extra});
const task = (id='1', extra={}) => ({id, projectId:'a', title:'Regression', start:'2026-12-15', end:'2027-01-08', dependencies:[], status:'To do', priority:'Medium', group:'Development', milestones:[], ...extra});
const project = {id:'a', name:'QA project'};
const workspace = () => normalize({projects:[{...project}, {id:'b', name:'Beta'}], tasks:[task(),task('2'),task('3',{projectId:'b'})]});

test('task milestones persist independently and survive task and project Trash restoration', () => {
  const state = workspace();
  saveMilestone(state.tasks[0], milestone('first'));
  const reloaded = normalize(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(reloaded.tasks[0].milestones, [milestone('first')]);
  assert.deepEqual(reloaded.tasks.slice(1).map(item=>item.milestones), [[],[]]);
  removeItem(reloaded, 'task', '1');
  const restored = normalize(JSON.parse(JSON.stringify(reloaded)));
  restoreItem(restored, restored.trash[0].id);
  assert.deepEqual(restored.tasks.find(item=>item.id==='1').milestones, [milestone('first')]);
  removeItem(restored, 'project', 'a');
  restoreItem(restored, restored.trash[0].id);
  assert.deepEqual(restored.tasks.find(item=>item.id==='1').milestones, [milestone('first')]);
});

test('legacy tasks gain empty milestones without overwriting project milestones or deleted tasks', () => {
  const legacy = {projects:[{...project,milestones:[milestone('legacy')]}], tasks:[task('old',{milestones:undefined})]};
  const state = normalize(legacy);
  assert.deepEqual(state.tasks[0].milestones,[]);
  assert.deepEqual(state.projects[0].milestones,[milestone('legacy')]);
  removeItem(state,'task',state.tasks[0].id); delete state.trash[0].tasks[0].milestones;
  assert.deepEqual(normalize(state).trash[0].tasks[0].milestones,[]);
});

test('editing and removing milestones retain other tasks and actual task progress', () => {
  const a=task('1',{progress:10}),b=task('2');
  saveMilestone(a,milestone('same'));saveMilestone(a,milestone('second'));saveMilestone(b,milestone('same'));
  saveMilestone(a,milestone('same','2027-01-02',{title:' Updated ',notes:' Notes ',completion:75}));
  assert.equal(a.milestones.length,2);assert.equal(a.milestones[0].title,'Updated');assert.equal(a.milestones[0].notes,'Notes');
  assert.equal(milestoneLabel(a.milestones[0]),'Updated · 75% completed');assert.equal(a.progress,10);
  removeMilestone(a,'same');assert.deepEqual(a.milestones,[milestone('second')]);assert.deepEqual(b.milestones,[milestone('same')]);
});

test('regression example supports completion targets across the year and includes the due date', () => {
  const regression=task();
  for(const [id,completion,date] of [['a',20,'2026-12-18'],['b',50,'2026-12-25'],['c',75,'2027-01-01'],['d',100,'2027-01-08']])saveMilestone(regression,milestone(id,date,{title:'',completion}));
  assert.deepEqual(regression.milestones.map(m=>m.title),['20% completed','50% completed','75% completed','100% completed']);
  assert.equal(milestoneInTask(regression,regression.milestones.at(-1)),true);
  for(const format of ['pdf','png']){
    const plan=createMilestoneExportPlan({project,task:regression,format});const svg=plan.page(0).svg;
    assert.match(svg,/Regression/);assert.match(svg,/Start: 15 Dec 2026 · Due: 08 Jan 2027/);
    assert.equal((svg.match(/class="milestone-marker"/g)||[]).length,4);
    for(const label of ['20% completed','50% completed','75% completed','100% completed'])assert.ok(svg.includes(label));
    assert.match(svg,/class="milestone-marker" d="M1060 /);
    assert.match(plan.name,/QA-1-Regression-milestones/);
  }
});

test('new milestones require both task dates and remain within inclusive task boundaries', () => {
  const t=task();
  for(const date of ['2026-12-14','2027-01-09'])assert.throws(()=>saveMilestone(t,milestone('a',date)),/between/);
  for(const incomplete of [task('1',{start:''}),task('1',{end:''}),task('1',{start:'2027-01-09'})])assert.throws(()=>saveMilestone(incomplete,milestone('a')),/start and due/);
  saveMilestone(t,milestone('start',t.start));saveMilestone(t,milestone('end',t.end));
  assert.equal(t.milestones.length,2);
});

test('invalid dates, percentage values and duplicate IDs are rejected atomically', () => {
  for(const value of [null,{},[null],[milestone('a'),milestone('a')],[milestone('')],[milestone('a','')],[milestone('a','2026-02-29')],[milestone('a','0000-01-01')],[milestone('a',undefined,{title:' '})],[milestone('a',undefined,{notes:null})],[milestone('a',undefined,{notes:'a'.repeat(1001)})]])assert.throws(()=>validateMilestones(value));
  for(const completion of [-1,101,20.5,'20',null,NaN,Infinity])assert.throws(()=>validateMilestones([milestone('a',undefined,{completion})]),/Completion/);
  for(const completion of [0,20,50,75,100])assert.doesNotThrow(()=>validateMilestones([milestone('a',undefined,{completion})]));
  assert.doesNotThrow(()=>validateMilestones(undefined));
  const t=task('1',{milestones:[milestone('saved')]});assert.throws(()=>saveMilestone(t,milestone('new','invalid')));
  assert.deepEqual(t.milestones,[milestone('saved')]);
});

test('task date edits preserve milestones, flag out-of-range dates and block exports until corrected', () => {
  const state=workspace();saveMilestone(state.tasks[0],milestone('saved'));
  const before=structuredClone(state);
  saveTask(state,{...state.tasks[0],start:'2026-12-20'});
  assert.doesNotThrow(()=>validateWorkspaceMilestones(state,before));
  assert.equal(state.tasks[0].milestones[0].date,'2026-12-18');assert.equal(milestoneInTask(state.tasks[0],state.tasks[0].milestones[0]),false);
  assert.throws(()=>createMilestoneExportPlan({project,task:state.tasks[0],format:'pdf'}),/between/);
  saveMilestone(state.tasks[0],milestone('saved','2026-12-22'));
  assert.doesNotThrow(()=>createMilestoneExportPlan({project,task:state.tasks[0],format:'pdf'}));
  const previous=structuredClone(state);state.tasks[0].end='';
  assert.doesNotThrow(()=>validateWorkspaceMilestones(state,previous));
  assert.throws(()=>createMilestoneExportPlan({project,task:state.tasks[0],format:'pdf'}),/start and due/);
});

test('workspace validation rejects new/moved out-of-period milestones but permits recovery of existing ones', () => {
  const before=workspace();saveMilestone(before.tasks[0],milestone('saved'));
  const changed=structuredClone(before);changed.tasks[0].milestones[0].date='2027-01-09';
  assert.throws(()=>validateWorkspaceMilestones(changed,before),/between/);
  changed.tasks[0].milestones.push(milestone('new','2026-01-01'));assert.throws(()=>validateWorkspaceMilestones(changed,before));
  const rescheduled=structuredClone(before);rescheduled.tasks[0].start='2026-12-20';
  removeItem(rescheduled,'task','1');assert.doesNotThrow(()=>validateWorkspaceMilestones(rescheduled,before));
  const trashed=structuredClone(rescheduled);restoreItem(rescheduled,rescheduled.trash[0].id);
  assert.doesNotThrow(()=>validateWorkspaceMilestones(rescheduled,trashed));
});

test('legacy project milestones can be assigned without loss or cross-project ownership', () => {
  const parent={...project,milestones:[milestone('legacy')]},target=task();
  assert.throws(()=>assignProjectMilestone(parent,task('2',{projectId:'b'}),'legacy'),/this project/);
  assert.throws(()=>assignProjectMilestone(parent,task('2',{start:'2027-01-01'}),'legacy'),/between/);
  assert.equal(parent.milestones.length,1);
  saveMilestone(target,milestone('legacy'));
  assignProjectMilestone(parent,target,'legacy');
  assert.equal(parent.milestones.length,0);assert.equal(target.milestones.length,2);
  assert.notEqual(target.milestones[0].id,target.milestones[1].id);
});

test('sorting is stable for shared dates and does not change stored order', () => {
  const t=task('1',{milestones:[milestone('later','2027-01-01'),milestone('first'),milestone('same-day')]});
  assert.deepEqual(sortedMilestones(t).map(m=>m.id),['first','same-day','later']);assert.equal(t.milestones[0].id,'later');
  assert.doesNotMatch(buildMilestoneSVG({project,task:t,embedFont:false}).svg,/NaN|Infinity/);
});

test('single-day, leap-day and year-boundary task periods produce finite geometry', () => {
  for(const date of ['0001-01-01','2024-02-29','2026-12-31','9999-12-31']){
    const t=task('1',{start:date,end:date,milestones:[milestone('a',date),milestone('b',date)]});
    const range=milestoneRange(t);assert.equal(range.start,range.end);
    assert.doesNotMatch(buildMilestoneSVG({project,task:t,embedFont:false}).svg,/NaN|Infinity/);
  }
});

test('chart and exports escape user content and retain full Unicode labels and notes', () => {
  const parent={...project,name:'QA <release> & 驗收'},t=task('1',{title:'Regression <script>',milestones:[milestone('a',undefined,{title:'<script>測試 & launch</script>',notes:'<image onload="alert(1)">\nAcceptance & final review'})]});
  for(const format of ['png','pdf']){
    const svg=createMilestoneExportPlan({project:parent,task:t,format}).page(0).svg;
    assert.match(svg,/QA &lt;release&gt; &amp; 驗收/);assert.match(svg,/Regression &lt;script&gt;/);assert.match(svg,/Acceptance &amp; final review/);assert.doesNotMatch(svg,/<script>|<image/);
  }
});

test('PDF paginates every milestone and long notes with the full task period on each page', () => {
  const t=task('1',{end:'2027-01-31',milestones:Array.from({length:45},(_,i)=>milestone(String(i),`2027-01-${String(i%28+1).padStart(2,'0')}`))});
  const plan=createMilestoneExportPlan({project,task:t,format:'pdf'});assert.ok(plan.pageCount>1);let rows=0;
  for(let i=0;i<plan.pageCount;i++){
    const page=plan.page(i);rows+=(page.svg.match(/class="milestone-marker"/g)||[]).length;
    assert.match(page.svg,/Start: 15 Dec 2026 · Due: 31 Jan 2027/);assert.match(page.svg,new RegExp(`Page ${i+1} of ${plan.pageCount}`));assert.ok(page.height<1000);
  }
  assert.equal(rows,45);assert.throws(()=>plan.page(plan.pageCount));assert.equal(createMilestoneExportPlan({project,task:t,format:'png'}).pageCount,1);
  const notes=Array.from({length:100},(_,i)=>`Line ${i}`).join('\n');t.milestones=[milestone('long',undefined,{notes})];
  const long=createMilestoneExportPlan({project,task:t,format:'pdf'});assert.ok(long.pageCount>1);
  const pages=Array.from({length:long.pageCount},(_,i)=>long.page(i));assert.ok(pages.every(page=>page.height<1000));
  const svg=pages.map(page=>page.svg).join('');for(let i=0;i<100;i++)assert.match(svg,new RegExp(`>Line ${i}</text>`));
});

test('empty tasks, invalid formats and oversized PNGs are rejected', () => {
  assert.throws(()=>createMilestoneExportPlan({project,task:task(),format:'pdf'}),/Add a milestone/);
  const t=task('1',{milestones:[milestone('a')]});assert.throws(()=>createMilestoneExportPlan({project,task:t,format:'svg'}),/Invalid export format/);
  t.milestones=Array.from({length:500},(_,i)=>milestone(String(i)));assert.throws(()=>createMilestoneExportPlan({project,task:t,format:'png'}),/choose PDF/);
});

test('one continuous bar spans the task, with exact milestone anchors on alternating sides', () => {
  const t=task('1',{milestones:[milestone('start','2026-12-15'),milestone('middle','2026-12-27'),milestone('end','2027-01-08')]});
  const layout=layoutMilestoneTimeline({task:t});
  assert.deepEqual(layout.callouts.map(item=>item.side),['above','below','above']);
  const [start,middle,end]=layout.callouts;
  assert.equal(middle.x,(start.x+end.x)/2);
  assert.ok(start.top+start.height<layout.barY);assert.ok(middle.top>layout.barY+layout.barHeight);
  const svg=buildMilestoneSVG({project,task:t,today:'2026-12-17',embedFont:false}).svg;
  assert.equal((svg.match(/class="task-timeline-bar"/g)||[]).length,1);
  assert.equal((svg.match(/class="milestone-connector"/g)||[]).length,3);
  assert.match(svg,/Dec 2026/);assert.match(svg,/Jan 2027/);
});

test('dense, shared-date and edge labels stay within bounds without overlapping', () => {
  const t=task('1',{milestones:Array.from({length:30},(_,i)=>milestone(String(i),i<10?'2026-12-15':i<20?'2026-12-16':'2027-01-08',{title:'長い検証項目 '.repeat(10)}))});
  const layout=layoutMilestoneTimeline({task:t});
  for(const [index,a] of layout.callouts.entries()){
    assert.ok(a.left>=28&&a.left+a.width<=layout.width-28);
    assert.ok(a.top>=layout.headingBottom&&a.top+a.height<layout.height);
    for(const b of layout.callouts.slice(index+1)){
      const overlaps=a.left<b.left+b.width&&a.left+a.width>b.left&&a.top<b.top+b.height&&a.top+a.height>b.top;
      assert.equal(overlaps,false,`Labels ${index} and ${b.milestone.id} overlap`);
    }
  }
  const shared=layout.callouts.slice(0,10);assert.ok(shared.every(item=>item.x===shared[0].x));
});

test('current date uses the viewer timezone through midnight and New Year', () => {
  assert.equal(currentMilestoneDate(new Date('2026-12-17T16:01:00Z'),'Asia/Hong_Kong'),'2026-12-18');
  assert.equal(currentMilestoneDate(new Date('2026-12-17T16:01:00Z'),'America/Los_Angeles'),'2026-12-17');
  assert.equal(currentMilestoneDate(new Date('2026-12-31T16:01:00Z'),'Asia/Hong_Kong'),'2027-01-01');
});

test('today is positioned by date inside the bar and remains mentioned outside the task period', () => {
  const t=task('1',{milestones:[milestone('m')]});
  for(const today of [t.start,'2026-12-27',t.end]){
    const svg=buildMilestoneSVG({project,task:t,today,embedFont:false}).svg;
    assert.match(svg,/class="milestone-today-marker"/);assert.match(svg,/Within task period/);
  }
  const midpoint=buildMilestoneSVG({project,task:t,today:'2026-12-27',embedFont:false}).svg;
  assert.match(midpoint,/class="milestone-today-marker"[^>]*><path d="M560 /);
  for(const [today,label] of [['2026-12-14','Before task start'],['2027-01-09','After task due date']]){
    const svg=buildMilestoneSVG({project,task:t,today,embedFont:false}).svg;
    assert.match(svg,/class="milestone-current-date"/);assert.ok(svg.includes(label));assert.doesNotMatch(svg,/class="milestone-today-marker"/);
  }
  const single=task('1',{start:'2026-12-17',end:'2026-12-17',milestones:[milestone('m','2026-12-17')]});
  assert.match(buildMilestoneSVG({project,task:single,today:'2026-12-17',embedFont:false}).svg,/class="milestone-today-marker"[^>]*><path d="M560 /);
});

test('every exported page keeps the full timeline and the same captured current date', () => {
  const t=task('1',{milestones:Array.from({length:18},(_,i)=>milestone(String(i),'2026-12-18'))});
  for(const format of ['pdf','png'])for(const appearance of ['light','dark']){
    const plan=createMilestoneExportPlan({project,task:t,format,appearance,today:'2026-12-17'});
    for(let i=0;i<plan.pageCount;i++){
      const svg=plan.page(i).svg;
      assert.match(svg,/TODAY · 17 Dec 2026/);assert.match(svg,/class="milestone-today-marker"/);
      assert.equal((svg.match(/class="task-timeline-bar"/g)||[]).length,1);
      assert.match(svg,/Start: 15 Dec 2026 · Due: 08 Jan 2027/);
    }
  }
});

test('a scheduled task shows its full bar and today even before milestones are added', () => {
  const svg=buildMilestoneSVG({project,task:task(),today:'2026-12-17',embedFont:false}).svg;
  assert.match(svg,/class="task-timeline-bar"/);assert.match(svg,/class="milestone-today-marker"/);
  assert.match(svg,/Add milestones to mark key dates/);assert.doesNotMatch(svg,/NaN|Infinity/);
});

test('due-date milestone labels sit beside the endpoint with clear space for the stem above or below', () => {
  for(const earlierCount of [0,1,2,3]){
    const t=task('1',{milestones:[...Array.from({length:earlierCount},(_,i)=>milestone(String(i),'2026-12-18')),milestone('due','2027-01-08',{title:'100% completed'})]});
    const {callouts}=layoutMilestoneTimeline({task:t}),due=callouts.at(-1);
    assert.equal(due.side,earlierCount%2?'below':'above');
    assert.equal(due.textAnchor,'end');
    assert.ok(due.textX<due.x&&due.x-due.textX>=10&&due.x-due.textX<=16);
    assert.ok(due.textX>due.left&&due.textX<due.left+due.width);
    for(const format of ['pdf','png'])for(const appearance of ['light','dark']){
      const svg=createMilestoneExportPlan({project,task:t,format,appearance}).page(0).svg;
      assert.match(svg,new RegExp(`<text x="${due.textX}"[^>]+class="milestone-callout-date"[^>]+text-anchor="end"[^>]*>08 Jan 2027</text>`));
      const taskDateX=Number(svg.match(/<text x="([\d.]+)"[^>]+class="task-due-date"/)[1]);
      assert.ok(taskDateX<=due.x-10,'The task due-date label must end before the milestone stem');
      assert.match(svg,/class="milestone-marker" d="M1060 /);
    }
  }
});

test('shared due-date labels stay in their lanes and single-day milestones stay centered', () => {
  const t=task('1',{milestones:Array.from({length:6},(_,i)=>milestone(String(i),'2027-01-08',{title:'Final completion milestone with a long label'}))});
  const {callouts}=layoutMilestoneTimeline({task:t});
  assert.ok(callouts.every(item=>item.textAnchor==='end'&&item.x===callouts[0].x));
  for(const [i,a] of callouts.entries())for(const b of callouts.slice(i+1))assert.ok(a.top+a.height<=b.top||b.top+b.height<=a.top);
  const single=task('1',{start:'2027-01-08',end:'2027-01-08',milestones:[milestone('single','2027-01-08')]});
  const layout=layoutMilestoneTimeline({task:single});
  assert.equal(layout.callouts[0].x,layout.width/2);
  assert.equal(layout.callouts[0].textAnchor,'start');
});
