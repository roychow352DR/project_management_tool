import { sortedMilestones, validateMilestones, validateMilestoneDate, milestoneLabel, hasMilestonePeriod } from './milestones.js';
import { formatTaskId } from './task-ids.js';
import { figtreeFontFace } from './fonts/figtree.js';
import { ganttTheme } from './gantt-style.js';

const DAY = 86400000;
const WIDTH = 1120, LEFT = 60, RIGHT = WIDTH - 60, LABEL_WIDTH = 208, LABEL_PADDING = 12, BAR_HEIGHT = 48;
const day = value => Date.parse(value + 'T00:00:00Z') / DAY;
const esc = value => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
export const milestoneDate = value => new Date(value + 'T00:00:00Z').toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric', timeZone:'UTC' });

// Use the viewer's calendar date rather than UTC, including around midnight.
export function currentMilestoneDate(now = new Date(), timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en', {timeZone, year:'numeric', month:'2-digit', day:'2-digit'}).formatToParts(now).map(part => [part.type, part.value]));
  return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`;
}

// Conservative widths handle long words and wide Unicode without truncation.
function wrap(value, width, size = 12) {
  const lines = [], advanceFor = character => size * (/[^\u0000-\u00ff]/u.test(character) ? 1.1 : 0.72);
  for (const paragraph of String(value).split('\n')) {
    let line = '', used = 0;
    for (const character of paragraph) {
      const advance = advanceFor(character);
      if (used + advance > width && line) {
        const space = line.lastIndexOf(' ');
        if (space > line.length / 2) { lines.push(line.slice(0, space)); line = line.slice(space + 1); }
        else { lines.push(line); line = ''; }
        used = Array.from(line).reduce((sum, letter) => sum + advanceFor(letter), 0);
      }
      line += character; used += advance;
    }
    lines.push(line);
  }
  return lines;
}

function chartEntries(milestones) {
  return milestones.map(milestone => ({milestone, title:wrap(milestoneLabel(milestone), LABEL_WIDTH - LABEL_PADDING * 2, 13), notes:milestone.notes ? wrap(milestone.notes, WIDTH - 88) : [], continued:false}));
}

export function milestoneRange(task) {
  if (!hasMilestonePeriod(task)) throw Error('Set the task start and due dates before viewing the chart');
  return { start:day(task.start), end:day(task.end) };
}
const position = (value, range) => LEFT + (range.end === range.start ? 0.5 : (value - range.start) / (range.end - range.start)) * (RIGHT - LEFT);

// Labels alternate above/below the bar. Overlapping horizontal intervals get
// separate vertical lanes, including checkpoints with exactly the same date.
export function layoutMilestoneTimeline({ task, milestones = sortedMilestones(task), entries = chartEntries(milestones) }) {
  const range = milestoneRange(task), taskLines = wrap(task.title, WIDTH - 64, 22);
  const headingBottom = 144 + (taskLines.length - 1) * 28, lanes = {above:[], below:[]};
  const callouts = entries.map((entry, index) => {
    const x = position(day(entry.milestone.date), range);
    // At the due-date endpoint, align the label's right edge with the marker
    // instead of pushing left-aligned text away from its date on the bar.
    const atDueDate = range.end > range.start && entry.milestone.date === task.end;
    const left = Math.max(28, Math.min(WIDTH - 28 - LABEL_WIDTH, x - (atDueDate ? LABEL_WIDTH : LABEL_WIDTH / 2)));
    const textAnchor = atDueDate ? 'end' : 'start', textX = atDueDate ? left + LABEL_WIDTH - LABEL_PADDING : left + LABEL_PADDING;
    const side = index % 2 ? 'below' : 'above', height = 38 + entry.title.length * 18;
    let lane = lanes[side].findIndex(candidate => candidate.right + 16 <= left);
    if (lane < 0) { lane = lanes[side].length; lanes[side].push({right:0, height:0}); }
    lanes[side][lane].right = left + LABEL_WIDTH;
    lanes[side][lane].height = Math.max(lanes[side][lane].height, height);
    return {...entry, x, left, textX, textAnchor, width:LABEL_WIDTH, height, side, lane};
  });
  const extent = list => list.reduce((sum, lane) => sum + lane.height + 20, 0);
  const above = extent(lanes.above), below = extent(lanes.below), barY = headingBottom + above + 60;
  const offset = (side, lane) => extent(lanes[side].slice(0, lane));
  for (const item of callouts) item.top = item.side === 'above' ? barY - 60 - offset(item.side, item.lane) - item.height : barY + BAR_HEIGHT + 60 + offset(item.side, item.lane);
  const timelineBottom = barY + BAR_HEIGHT + 60 + below;
  let notesY = timelineBottom + 30;
  const details = entries.filter(entry => entry.notes.length).map(entry => {
    const title = wrap(`${milestoneDate(entry.milestone.date)} · ${milestoneLabel(entry.milestone)}${entry.continued ? ' (continued)' : ''}`, WIDTH - 88);
    const detail = {...entry, title, top:notesY};
    notesY += title.length * 18 + entry.notes.length * 16 + 22;
    return detail;
  });
  const height = (details.length ? notesY : timelineBottom) + 42;
  return {width:WIDTH, height, range, taskLines, headingBottom, callouts, barY, barHeight:BAR_HEIGHT, timelineBottom, details};
}

function calendarPeriods(range) {
  const first = new Date(range.start * DAY), last = new Date(range.end * DAY);
  const firstMonth = first.getUTCFullYear() * 12 + first.getUTCMonth(), lastMonth = last.getUTCFullYear() * 12 + last.getUTCMonth();
  const count = lastMonth - firstMonth + 1, step = count <= 12 ? 1 : count <= 36 ? 3 : Math.ceil(count / 12 / 8) * 12;
  const monthDay = index => { const value = new Date(0); value.setUTCFullYear(Math.floor(index / 12), index % 12, 1); value.setUTCHours(0,0,0,0); return value.getTime() / DAY; };
  const periods = [];
  for (let index = Math.floor(firstMonth / step) * step; index <= lastMonth; index += step) {
    const start = Math.max(range.start, monthDay(index)), end = Math.min(range.end, monthDay(index + step));
    if (end <= start && range.start !== range.end) continue;
    const year = Math.floor(index / 12), month = index % 12;
    const label = step === 1 ? new Date(monthDay(index) * DAY).toLocaleDateString('en', {month:'short',year:'numeric',timeZone:'UTC'}) : step === 3 ? `Q${Math.floor(month / 3) + 1} ${year}` : step === 12 ? String(year) : `${year}–${Math.min(last.getUTCFullYear(), year + step / 12 - 1)}`;
    periods.push({start, end, label});
  }
  return periods;
}

export function buildMilestoneSVG({ project, task, milestones = sortedMilestones(task), appearance = 'light', pageLabel = '', embedFont = true, today = currentMilestoneDate(), entries = chartEntries(milestones) }) {
  const theme = ganttTheme(appearance), layout = layoutMilestoneTimeline({task, entries});
  const {width, height, range, taskLines, headingBottom, callouts, barY, barHeight, timelineBottom, details} = layout;
  const text = (x, y, value, attributes = '') => `<text x="${x}" y="${y}" ${attributes}>${esc(value)}</text>`;
  const todayDay = day(today), inPeriod = todayDay >= range.start && todayDay <= range.end;
  const todayStatus = todayDay < range.start ? 'Before task start' : todayDay > range.end ? 'After task due date' : 'Within task period';
  let body = `<rect width="${width}" height="${height}" fill="${theme.background}"/><rect x="1" y="1" width="${width-2}" height="${height-2}" rx="8" fill="none" stroke="${theme.grid}"/>`;
  taskLines.forEach((line, index) => { body += text(28, 40 + index * 28, line, 'font-size="22" font-weight="700"'); });
  body += text(28, headingBottom - 70, `${project.name} · ${formatTaskId(task.id)}`, `fill="${theme.muted}"`);
  body += text(28, headingBottom - 38, 'TASK MILESTONES', `fill="${theme.muted}" font-size="11" letter-spacing="1.5"`);
  body += text(28, headingBottom - 15, `Start: ${milestoneDate(task.start)} · Due: ${milestoneDate(task.end)}`, `fill="${theme.muted}"`);
  body += text(width - 28, headingBottom - 38, `TODAY · ${milestoneDate(today)}`, `class="milestone-current-date" text-anchor="end" fill="${theme.today}" font-size="13" font-weight="700"`);
  body += text(width - 28, headingBottom - 15, todayStatus, `text-anchor="end" fill="${theme.muted}" font-size="11"`);

  const periods = calendarPeriods(range), colors = appearance === 'dark' ? ['#38578b','#5d487e'] : ['#bcd2f4','#d8c8ef'];
  body += `<defs><clipPath id="task-timeline-clip"><rect x="${LEFT}" y="${barY}" width="${RIGHT-LEFT}" height="${barHeight}" rx="7"/></clipPath></defs>`;
  body += `<rect class="task-timeline-bar" x="${LEFT}" y="${barY}" width="${RIGHT-LEFT}" height="${barHeight}" rx="7" fill="${colors[0]}"/>`;
  periods.forEach((period, index) => {
    const x = range.start === range.end ? LEFT : position(period.start, range), end = range.start === range.end ? RIGHT : position(period.end, range);
    body += `<g class="task-calendar-period"><title>${esc(period.label)}</title><rect x="${x}" y="${barY}" width="${end-x}" height="${barHeight}" fill="${colors[index % colors.length]}" clip-path="url(#task-timeline-clip)"/>`;
    if (index) body += `<path d="M${x} ${barY}v${barHeight}" stroke="${theme.background}" stroke-opacity="0.5"/>`;
    if (end - x >= 82) body += text((x + end) / 2, barY + 29, period.label, `text-anchor="middle" font-size="14" font-weight="600"`);
    body += '</g>';
  });
  body += text(LEFT, barY + barHeight + 28, milestoneDate(task.start), `class="task-start-date" fill="${theme.muted}" font-size="11"`);
  // Leave room for a milestone stem at the right edge of the bar.
  const dueDateX = callouts.some(item => item.x === RIGHT) ? RIGHT - LABEL_PADDING : RIGHT;
  body += text(dueDateX, barY + barHeight + 28, milestoneDate(task.end), `class="task-due-date" text-anchor="end" fill="${theme.muted}" font-size="11"`);

  // Draw connectors first, then opaque label backgrounds, so outer lanes never
  // draw through nearer text. Every diamond remains on its exact bar date.
  for (const item of callouts) {
    const edge = item.side === 'above' ? barY : barY + barHeight;
    const targetY = item.side === 'above' ? item.top + item.height : item.top;
    const targetX = Math.max(item.left + 12, Math.min(item.left + item.width - 12, item.x));
    body += `<path class="milestone-connector" d="M${item.x} ${edge}V${targetY}H${targetX}" fill="none" stroke="${theme.text}" stroke-opacity="0.65" stroke-width="1.3"/>`;
  }
  for (const item of callouts) {
    body += `<g class="milestone-callout" data-side="${item.side}"><title>${esc(milestoneLabel(item.milestone))} · ${esc(item.milestone.date)}</title><rect class="milestone-label-background" x="${item.left}" y="${item.top}" width="${item.width}" height="${item.height}" rx="5" fill="${theme.background}"/>`;
    body += text(item.textX, item.top + 17, milestoneDate(item.milestone.date), `class="milestone-callout-date" text-anchor="${item.textAnchor}" fill="${theme.muted}" font-size="11"`);
    item.title.forEach((line, index) => { body += text(item.textX, item.top + 39 + index * 18, line, `text-anchor="${item.textAnchor}" font-size="13" font-weight="600"`); });
    body += '</g>';
    const y = item.side === 'above' ? barY : barY + barHeight;
    body += `<path class="milestone-marker" d="M${item.x} ${y-7}l7 7 -7 7 -7 -7Z" fill="${theme.text}" stroke="${theme.background}" stroke-width="1.5"/>`;
  }
  if (inPeriod) {
    const x = position(todayDay, range), labelX = Math.max(LEFT + 28, Math.min(RIGHT - 28, x));
    body += `<g class="milestone-today-marker" data-date="${esc(today)}"><path d="M${x} ${barY-12}V${barY+barHeight+10}" stroke="${theme.today}" stroke-width="2" stroke-dasharray="4 3"/>`;
    body += `<rect x="${labelX-28}" y="${barY-36}" width="56" height="20" rx="4" fill="${theme.today}"/>`;
    body += text(labelX, barY - 22, 'TODAY', 'text-anchor="middle" fill="#ffffff" font-size="10" font-weight="700"');
    body += '</g>';
  }
  if (!callouts.length) body += text(width / 2, headingBottom + 20, 'Add milestones to mark key dates on this timeline.', `text-anchor="middle" fill="${theme.muted}"`);
  if (details.length) {
    body += `<path d="M28 ${timelineBottom-10}H${width-28}" stroke="${theme.grid}"/>`;
    body += text(28, timelineBottom + 12, 'Milestone notes', 'font-weight="600"');
    for (const detail of details) {
      detail.title.forEach((line, index) => { body += text(44, detail.top + 18 + index * 18, line, 'font-weight="600"'); });
      detail.notes.forEach((line, index) => { body += text(44, detail.top + detail.title.length * 18 + 20 + index * 16, line, `fill="${theme.muted}"`); });
    }
  }
  body += text(28, height - 18, `${milestones.length} ${milestones.length === 1 ? 'milestone' : 'milestones'} · Full task period`, `fill="${theme.muted}" font-size="11"`);
  if (pageLabel) body += text(width - 28, height - 18, pageLabel, `fill="${theme.muted}" text-anchor="end" font-size="11"`);
  return {width, height, svg:`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Task timeline with milestones" font-family="QA Figtree, Figtree, Arial, sans-serif" font-size="12" fill="${theme.text}">${embedFont ? `<style>${figtreeFontFace}</style>` : ''}${body}</svg>`};
}

export function createMilestoneExportPlan({ project, task, format, appearance = 'light', today = currentMilestoneDate() }) {
  if (!task) throw Error('Select a task before exporting');
  validateMilestones(task.milestones);
  const milestones = sortedMilestones(task);
  if (!milestones.length) throw Error('Add a milestone before exporting');
  if (!['pdf', 'png'].includes(format)) throw Error('Invalid export format');
  for (const milestone of milestones) validateMilestoneDate(task, milestone);
  const entries = chartEntries(milestones), pages = [];
  if (format === 'pdf') {
    let current = [];
    for (const entry of entries) {
      // Long notes continue with their milestone and the full bar on each page.
      for (let offset = 0; offset < Math.max(1, entry.notes.length); offset += 22) {
        const part = {...entry, notes:entry.notes.slice(offset, offset + 22), continued:offset > 0};
        if (current.length && layoutMilestoneTimeline({task, entries:[...current, part]}).height > 1000) { pages.push(current); current = []; }
        current.push(part);
      }
    }
    if (current.length) pages.push(current);
    if (pages.length > 200) throw Error('Export exceeds 200 pages — remove milestones or shorten notes');
  } else {
    const {height} = layoutMilestoneTimeline({task, entries});
    if (height > 24000 || height * WIDTH > 96000000) throw Error('Chart is too large for PNG — choose PDF');
    pages.push(entries);
  }
  const name = `${project.name}-${formatTaskId(task.id)}-${task.title}`.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-|-$/g, '').slice(0, 160) || 'task';
  return {format, name:`${name}-milestones.${format}`, pageCount:pages.length, page(index) {
    if (!Number.isInteger(index) || index < 0 || index >= pages.length) throw Error('Invalid preview page');
    const entries = pages[index];
    return buildMilestoneSVG({project, task, milestones:entries.map(entry => entry.milestone), entries, appearance, today, pageLabel:format === 'pdf' ? `Page ${index+1} of ${pages.length}` : ''});
  }};
}
