/* Standalone design prototype. Fictional records only; no network, API or storage. */
'use strict';
const root = document.getElementById('prototype');
const screenSelect = document.getElementById('screen-select');
const dialog = document.getElementById('dialog');
const paths = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  people: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/><circle cx="9" cy="7" r="4"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 3H20v19H6.5A2.5 2.5 0 0 1 4 19.5v-14A2.5 2.5 0 0 1 6.5 3ZM8 7h8m-8 4h6"/>',
  clipboard: '<rect x="5" y="4" width="14" height="18" rx="2"/><rect x="9" y="2" width="6" height="4" rx="1"/><path d="m9 13 2 2 4-4"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>', chevron: '<path d="m9 5 7 7-7 7"/>', down: '<path d="m6 9 6 6 6-6"/>',
  check: '<path d="m5 12 4 4L19 6"/>', circle: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/>',
  alert: '<path d="m10.3 3.9-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3.1l-8-14a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 3v1"/>',
  search: '<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
  settings: '<path d="M4 7h16M4 17h16"/><circle cx="8" cy="7" r="3"/><circle cx="16" cy="17" r="3"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="M19 12H5m6 6-6-6 6-6"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 12-2l2 7M4 12l2 7a7 7 0 0 0 12-2"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8m-8 4h6"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.info}</svg>`;
const escapeHTML = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const badge = (text, tone = '', symbol = '') => `<span class="badge ${tone}">${symbol ? icon(symbol) : ''}${text}</span>`;
const link = (text, screen, cls = 'btn', symbol = '') => `<a class="${cls}" href="#${screen}" data-screen="${screen}">${symbol ? icon(symbol) : ''}${text}</a>`;
const action = (text, name, cls = 'btn secondary', symbol = '') => `<button type="button" class="${cls}" data-action="${name}">${symbol ? icon(symbol) : ''}${text}</button>`;
const brand = () => '<a class="brand" href="#workspaces" data-screen="workspaces"><img src="assets/khaliduo-logo.png" alt=""><span><span class="brand-name">Khaliduo</span><span class="brand-caption">Kent Business College</span></span></a>';
const person = (initials, name, detail = '', cls = '') => `<div class="person"><span class="avatar ${cls}" aria-hidden="true">${initials}</span><div><strong>${name}</strong>${detail ? `<p class="small subtle">${detail}</p>` : ''}</div></div>`;
const notice = (title, text, tone = '', symbol = 'info') => `<div class="notice ${tone}">${icon(symbol)}<div><strong>${title}</strong><p>${text}</p></div></div>`;
const pageHead = (title, description, actions = '', eyebrow = '') => `<header class="page-head"><div>${eyebrow ? `<p class="eyebrow">${eyebrow}</p>` : ''}<h1 tabindex="-1">${title}</h1><p>${description}</p></div>${actions ? `<div class="actions">${actions}</div>` : ''}</header>`;
const routes = ['workspaces', 'overview', 'profile', 'library', 'assignments', 'assessment', 'style', 'components', 'teams'];
let screen = routes.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'workspaces';
let dirty = false;
let savedProfile = { department: 'Academic Quality', specialization: '', level: '' };
let draftProfile = { ...savedProfile };
let libraryQuery = '';
let libraryStatus = 'all';
let assignmentTab = 'open';
let assessmentStage = 'entry';
let currentActivity = 'programme';
let priorFocus = null;
let toastTimer;
let pickerState = null;

function sidebar(active, isHr = false) {
  const items = isHr ? [['teams', 'people', 'Teams'], ['profile', 'file', 'Employee profile'], ['workspaces', 'grid', 'Workspaces']] : [['overview', 'grid', 'Overview'], ['profile', 'people', 'Employee profiles'], ['library', 'book', 'Content library'], ['assignments', 'clipboard', 'Assignments']];
  return `<aside class="sidebar" aria-label="Workspace navigation">${brand()}<button class="workspace-switch" data-screen="workspaces">${icon(isHr ? 'people' : 'target')}<span><small>Workspace</small><br><strong>${isHr ? 'HR Manager' : 'Human Capital'}</strong></span>${icon('down')}</button><div><p class="nav-label">${isHr ? 'PEOPLE & WORK' : 'INTELLIGENCE'}</p><nav class="side-nav" aria-label="${isHr ? 'HR' : 'HCI'}">${items.map(([id, sym, title]) => `<a class="side-link ${active === id ? 'active' : ''}" ${active === id ? 'aria-current="page"' : ''} href="#${id}" data-screen="${id}">${icon(sym)}${title}</a>`).join('')}</nav></div><div class="sidebar-bottom"><div class="sidebar-note"><strong>Built around your people</strong><p style="margin-top:8px">One employee profile across both workspaces.</p></div>${person('AM', 'Avery Morgan', 'People administrator')}</div></aside>`;
}
function shell(active, content, opts = {}) {
  const participant = opts.participant;
  const topbar = `<header class="topbar"><div class="row">${participant ? '' : '<button class="btn secondary icon-only mobile-menu" data-action="nav-toggle" aria-label="Open navigation" aria-expanded="false">' + icon('menu') + '</button>'}<span class="topbar-title">${participant ? 'My development' : opts.hr ? 'HR Manager' : 'Human Capital Intelligence'}</span></div><div class="row">${badge('Fictional data', 'proposed')}<span class="avatar user-name" aria-label="${participant ? 'Jordan Park' : 'Avery Morgan'}">${participant ? 'JP' : 'AM'}</span>${participant ? link('Workspaces', 'workspaces', 'btn ghost') : ''}</div></header>`;
  if (participant) return `${topbar}<main id="page-main" class="page participant-page">${content}</main>`;
  return `<div class="app-shell">${sidebar(active, opts.hr)}<div class="shell-main">${topbar}<main id="page-main" class="page">${content}</main></div></div>`;
}
function workspaces() {
  return `<header class="entry-header">${brand()}${person('AM', 'Avery Morgan', 'People administrator')}</header><main id="page-main" class="entry-page"><p class="eyebrow">YOUR KHALIDUO WORKSPACE</p><h1 class="entry-title" tabindex="-1">Good people.<br>A clearer way forward.</h1><p class="entry-description">Manage the everyday. Make room for development.<br>Choose a workspace to get started.</p><div class="workspace-grid"><a class="workspace-card" href="#teams" data-screen="teams" aria-label="Open HR Manager design"><div class="row" style="justify-content:space-between"><span class="icon-tile">${icon('people')}</span>${badge('Existing workspace', 'success', 'circle')}</div><div><h2>HR Manager</h2><p>Keep your people, teams and daily work connected.</p><div class="feature-tags"><span>Employees & teams</span><span>Attendance & time</span><span>Requests & skills</span></div></div><span class="card-cta">Open HR Manager ${icon('arrow')}</span></a><a class="workspace-card" href="#overview" data-screen="overview" aria-label="Explore Human Capital Intelligence design"><div class="row" style="justify-content:space-between"><span class="icon-tile pink">${icon('target')}</span>${badge('Growing workspace', 'info', 'target')}</div><div><h2>Human Capital Intelligence</h2><p>Understand capabilities. Turn development into clear next steps.</p><div class="feature-tags"><span>Employee profiles</span><span>Assessment content</span><span>Development plans</span></div></div><span class="card-cta">Explore Human Capital ${icon('arrow')}</span></a></div><div class="entry-note">${notice('The same people. A shared foundation.', 'Both workspaces use the same employee identities. Your access determines what you can view and manage.', '', 'lock')}</div><footer class="entry-footer"><span>Kent Business College · Khaliduo</span><span>Design proposal · All people and records are fictional</span></footer></main>`;
}
function metric(title, value, detail, symbol, pink = false) {
  return `<section class="panel metric" aria-label="${title}: ${value}"><div class="metric-top"><span>${title}</span><span class="icon-tile ${pink ? 'pink' : ''}">${icon(symbol)}</span></div><strong class="metric-number">${value}</strong><p class="metric-bottom">${detail}</p></section>`;
}
function overview() {
  const priorities = `<section class="panel"><div class="panel-header"><div><h2>Needs your attention</h2><p>Start with the next useful action.</p></div>${badge('3 actions', 'warning')}</div><div class="list-row"><div class="row"><span class="icon-tile pink">${icon('people')}</span><div><strong>Complete assessment setup</strong><p class="small subtle">3 employee profiles need a confirmed track.</p></div></div>${link('Review profiles', 'profile', 'btn secondary')}</div><div class="list-row"><div class="row"><span class="icon-tile">${icon('book')}</span><div><strong>Review content before use</strong><p class="small subtle">1 content version is waiting for review.</p></div></div>${link('Open library', 'library', 'btn secondary')}</div><div class="list-row"><div class="row"><span class="icon-tile">${icon('clipboard')}</span><div><strong>Check upcoming assignments</strong><p class="small subtle">2 identified development activities are due soon.</p></div></div>${link('View assignments', 'assignments', 'btn secondary')}</div></section>`;
  const setup = `<section class="panel"><div class="panel-header"><div><h2>Profile readiness</h2><p>Confirmed setup by department</p></div></div>${[['Academic Quality', 3, 4], ['Learning Operations', 4, 4], ['Engineering', 2, 4]].map(([name, a, b]) => `<div class="progress-row"><div class="progress-label"><span>${name}</span><strong>${a} of ${b}</strong></div><progress aria-label="${name} profiles ready" value="${a}" max="${b}"></progress></div>`).join('')}<p class="helper" style="margin-top:20px">Readiness means the required profile fields are confirmed. It is not an assessment score.</p></section>`;
  return shell('overview', `${pageHead('People first. Progress next.', 'A clear view of profile readiness and development activity.', link('View content library', 'library', 'btn', 'book'), 'HCI OVERVIEW')}<div class="stack"><div class="grid-3">${metric('Employee profiles', '12', '9 ready · 3 need setup', 'people')}${metric('Open assignments', '4', '2 due soon · 2 on track', 'clipboard')}${metric('Content in review', '1', 'Review before publication', 'book', true)}</div><div class="main-grid"><div class="stack">${priorities}<section class="panel"><div class="panel-header"><div><h2>Upcoming development</h2><p>Identified activities allocated to employees</p></div>${badge('Proposed workflow', 'proposed')}</div><div class="list-row">${person('JP', 'Jordan Park', 'Programme review reflection') }<div><strong>18 Dec 2026</strong><p class="small subtle">17:00 · Europe/London</p></div></div><div class="list-row">${person('RH', 'Robin Hale', 'Service improvement reflection', 'pink')}<div><strong>20 Dec 2026</strong><p class="small subtle">17:00 · Europe/London</p></div></div></section></div><div class="stack">${setup}${notice('Development plans', 'Proposed next step: agree an action, an owner and a review date after a permitted result is available.', 'info', 'target')}</div></div>${notice('Design proposal', 'Workflow counts and all records are fictional. Assignment delivery and development planning are proposed screens; this preview does not run assessments.')}</div>`);
}
const departmentTracks = {
  'Academic Quality': ['Academic quality', 'Programme review'],
  'Learning Operations': ['Learning operations', 'Service improvement'],
  'Engineering': ['Backend', 'Frontend', 'Cloud & DevOps', 'Software QA'],
};
function selectField(id, label, options, value, helper = '', blank = 'Choose an option') {
  return `<div class="field"><label for="${id}">${label}</label><select id="${id}" ${helper ? `aria-describedby="${id}-help"` : ''}><option value="">${blank}</option>${options.map((s) => `<option value="${s}" ${value === s ? 'selected' : ''}>${s}</option>`).join('')}</select>${helper ? `<p class="helper" id="${id}-help">${helper}</p>` : ''}</div>`;
}
function specializationMarkup() {
  if (!draftProfile.department) return notice('Confirm a department first', 'The appropriate assessment tracks will appear once the department or job family is confirmed.', 'info');
  return `<div class="field"><label id="track-label" for="track-trigger">Assessment specialization <span class="subtle">(required)</span></label><div class="picker" id="track-picker"><button type="button" id="track-trigger" class="btn secondary picker-trigger" aria-haspopup="listbox" aria-expanded="false" aria-describedby="track-help" data-action="picker-toggle"><span>${draftProfile.specialization || 'Choose a specialization'}</span>${icon('down')}</button><div class="picker-popover" id="track-popover" hidden><label for="track-search" class="sr-only">Search eligible specializations</label><input id="track-search" role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls="track-options" autocomplete="off" placeholder="Search specializations"><div class="picker-list" role="listbox" id="track-options" aria-labelledby="track-label"></div></div></div><p class="helper" id="track-help">Only tracks for ${draftProfile.department} are shown. This does not change the HR job title.</p></div>`;
}
function profile() {
  const complete = !!(savedProfile.department && savedProfile.specialization && savedProfile.level);
  const setup = `<section class="panel"><div class="panel-header"><div><h2>Assessment setup</h2><p>Confirm the employee’s work context before choosing a track.</p></div>${badge(complete ? 'Ready for allocation' : 'Needs setup', complete ? 'success' : 'warning', complete ? 'circle' : 'alert')}</div><form id="profile-form" novalidate><div class="stack"><div class="form-grid">${selectField('department', 'Department (required)', Object.keys(departmentTracks), draftProfile.department, 'Confirmed department or job family, selected by an authorized editor. Never inferred from a job title.', 'Confirm a department')}${selectField('level', 'Development level (required)', ['Junior', 'Mid', 'Senior', 'Lead'], draftProfile.level, 'Selected and confirmed by a reviewer; never inferred from a score.', 'Choose a level')}</div><div class="form-grid"><div id="specialization-slot">${specializationMarkup()}</div><div class="field"><span class="field-label">Setup guidance</span><p class="helper">“Quality Coordinator” is an HR title. In Academic Quality, it does not automatically mean software quality assurance.</p></div></div></div><div id="profile-errors" hidden></div><div class="form-footer"><p id="save-status" class="helper" role="status">${dirty ? 'You have unsaved changes.' : complete ? 'Assessment setup saved in this preview.' : 'Choose a specialization and level to complete setup.'}</p><div class="actions">${action('Reset changes', 'reset-profile', 'btn secondary')}<button class="btn" type="submit" id="save-profile">Save assessment setup</button></div></div></form></section>`;
  return shell('profile', `<nav class="breadcrumbs" aria-label="Breadcrumb">${link('HCI overview', 'overview', '')}${icon('chevron')}<span>Employee profile</span></nav><section class="panel profile-summary"><div style="width:100%"><div class="row" style="justify-content:space-between;flex-wrap:wrap"><div class="person"><span class="avatar large" aria-hidden="true">JP</span><div><h1 tabindex="-1">Jordan Park</h1><p class="subtle" style="margin-top:4px">Quality Coordinator</p><p class="small subtle" style="margin-top:4px">Employee KBC-DEMO-014</p></div></div>${badge('Active employee', 'success', 'circle')}</div><dl class="profile-facts"><div><dt>HR department</dt><dd>Academic Quality</dd></div><div><dt>Team</dt><dd>Programme Excellence</dd></div><div><dt>Work email</dt><dd>jordan.park@example.invalid</dd></div></dl></div></section><nav class="tabs" aria-label="Profile sections"><a class="tab active" href="#assessment-setup" aria-current="location">Profile & setup</a>${link('Assignments', 'assignments', 'tab')}${action('Results & development', 'future-results', 'tab')}</nav><div class="stack" id="assessment-setup">${complete ? notice('Setup complete', 'The confirmed profile can be used when an eligible assessment is allocated.', 'success', 'circle') : notice('One clear next step', 'Choose an assessment specialization and development level below, then save the setup.', 'warning', 'alert')}<div class="main-grid"><div class="stack">${setup}<section class="panel"><h3>HR identity stays connected</h3><p class="subtle" style="margin-top:8px">Employee name, code, job title and status come from HR Manager. Assessment setup is maintained separately.</p></section></div><aside class="stack"><section class="panel"><span class="icon-tile pink">${icon('target')}</span><h3 style="margin-top:16px">A useful starting point</h3><p class="subtle" style="margin-top:8px">The right work context helps reviewers select relevant development activities.</p><ul class="checklist" style="margin-top:20px"><li>${icon('circle')}<span>Keep the existing employee identity.</span></li><li>${icon('circle')}<span>Confirm the work family.</span></li><li>${icon('circle')}<span>Select a relevant assessment track.</span></li></ul></section>${notice('Results & plans', 'Proposed designs will show only results the viewer is allowed to see. No scores are created by profile setup.', 'info')}</aside></div></div>`);
}
const instruments = [
  { name: 'Programme review reflection', category: 'Development reflection', audience: 'Academic Quality', version: 'v1.2', status: 'Published', tone: 'success', duration: 'About 15 min', language: 'English', updated: '06 Dec 2026' },
  { name: 'Service improvement reflection', category: 'Development reflection', audience: 'Learning Operations', version: 'v1.0', status: 'Under review', tone: 'info', duration: 'About 15 min', language: 'English', updated: '05 Dec 2026' },
  { name: 'Technical foundations', category: 'Technical assessment', audience: 'Engineering · Backend', version: 'v0.3', status: 'Draft', tone: '', duration: 'Not confirmed', language: 'English', updated: '04 Dec 2026' },
  { name: 'Communication practice', category: 'Practice activity', audience: 'Eligible employees', version: 'v0.2', status: 'Draft', tone: '', duration: 'Not confirmed', language: 'English / Arabic', updated: '03 Dec 2026' },
  { name: 'Teamwork questionnaire', category: 'Questionnaire', audience: 'Eligibility under review', version: '—', status: 'No versions yet', tone: 'warning', duration: 'Not confirmed', language: 'Not confirmed', updated: '02 Dec 2026' },
  { name: 'Service improvement reflection', category: 'Development reflection', audience: 'Learning Operations', version: 'v0.9', status: 'Retired', tone: '', duration: 'About 15 min', language: 'English', updated: '01 Dec 2026' },
];
function libraryRows() {
  const filtered = instruments.filter((i) => `${i.name} ${i.category} ${i.audience}`.toLowerCase().includes(libraryQuery.toLowerCase()) && (libraryStatus === 'all' || i.status === libraryStatus));
  if (!filtered.length) return `<div class="empty">${icon('search')}<h3>No matching content</h3><p>Try another search or clear your filters.</p>${action('Clear filters', 'clear-library', 'btn secondary')}</div>`;
  return `<div class="table-wrap"><table class="library-table"><caption>Illustrative content records · Publication does not establish scientific validity.</caption><thead><tr><th scope="col">Content & audience</th><th scope="col">Version</th><th scope="col">Status</th><th scope="col">Updated</th><th scope="col"><span class="sr-only">Action</span></th></tr></thead><tbody>${filtered.map((i) => `<tr><td class="library-title"><strong>${i.name}</strong><p class="subtle">${i.category} · ${i.audience}</p></td><td data-label="Version">${i.version}</td><td data-label="Status">${badge(i.status, i.tone, i.status === 'Published' ? 'circle' : '')}</td><td data-label="Updated">${i.updated}</td><td><button class="btn secondary" data-content="${instruments.indexOf(i)}" aria-label="View ${i.name} ${i.version}">View ${icon('chevron')}</button></td></tr>`).join('')}</tbody></table></div><nav class="pagination" aria-label="Content pagination"><span>Showing ${filtered.length} of ${filtered.length} records</span><div class="actions"><button class="btn secondary" disabled>Previous</button><span aria-current="page">1</span><button class="btn secondary" disabled>Next</button></div></nav>`;
}
function library() {
  return shell('library', `${pageHead('Content library', 'Keep assessment content versioned, reviewed and appropriate for its audience.', action('New content', 'new-content', 'btn', 'plus'))}<div class="stack"><div class="notice info">${icon('info')}<div><strong>Know what is ready to use</strong><p>A published version is approved for library use. It does not allocate an assessment or establish scientific validity.</p></div></div><section aria-label="Search and filter content"><div class="toolbar"><div class="field search-field"><label for="library-search">Search content</label><div class="search-wrap">${icon('search')}<input id="library-search" type="search" placeholder="Search by title, type or audience" value="${escapeHTML(libraryQuery)}"></div></div><div class="field filter-field"><label for="library-status">Status</label><select id="library-status"><option value="all">All statuses</option>${['Draft', 'Under review', 'Published', 'Retired', 'No versions yet'].map((s) => `<option ${libraryStatus === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>${action('Clear filters', 'clear-library', 'btn ghost')}</div><div id="library-count" class="sr-only" role="status"></div><div id="library-results" class="panel table-panel">${libraryRows()}</div></section>${notice('Participant-safe content', 'Answer keys and assessor-only materials are kept outside participant views. This proposal contains no restricted material.', '', 'lock')}</div>`);
}
function assignmentCard(title, purpose, due, status, tone, next, id = 'assessment', progressText = '', activity = 'programme') {
  return `<article class="panel assignment-card"><div><div class="row" style="flex-wrap:wrap">${badge('Development reflection')}${badge(status, tone, status === 'Completed' ? 'circle' : status === 'In progress' ? 'clock' : '')}</div><h2 style="margin-top:16px">${title}</h2><p class="subtle" style="margin-top:8px">${purpose}</p><dl class="assignment-meta"><div><dt>Due date</dt><dd>${due}</dd></div><div><dt>Time to set aside</dt><dd>About 15 minutes</dd></div><div><dt>Language</dt><dd>English</dd></div></dl>${progressText ? `<p class="small subtle" style="margin-top:16px">${progressText}</p>` : ''}</div><div class="assignment-action"><span class="small subtle">${status === 'Completed' ? 'Submitted 05 Dec 2026' : 'For your development'}</span>${next === 'View submission' ? action(next, 'submission', 'btn secondary') : `<a class="btn" href="#${id}" data-screen="${id}" data-activity="${activity}">${next}${icon('arrow')}</a>`}</div></article>`;
}
function assignmentList() {
  if (assignmentTab === 'completed') return assignmentCard('Service improvement reflection', 'Identify one practical change to support colleagues.', '05 Dec 2026 · 17:00 London', 'Completed', 'success', 'View submission');
  return assignmentCard('Programme review reflection', 'Reflect on your approach to reviewing a learning programme.', '18 Dec 2026 · 17:00 London', 'Not started', 'info', 'View instructions') + assignmentCard('Service improvement reflection', 'Identify one practical change to support colleagues.', '20 Dec 2026 · 17:00 London', 'In progress', 'warning', 'Resume activity', 'assessment', 'Your assigned version stays available even if a newer library version is published.', 'service');
}
function assignments() {
  return shell('assignments', `<nav class="breadcrumbs" aria-label="Breadcrumb">${link('My development', 'overview', '')}${icon('chevron')}<span>Assignments</span></nav>${pageHead('My assignments', 'Your next development activities, in one place.', '', 'JORDAN PARK · KBC-DEMO-014')}<div class="stack">${notice('What is an assignment?', 'An assessment or activity allocated to you or your group, with a purpose, a due date and a clear next step.')}<div><div class="tabs" role="tablist" aria-label="Assignment status"><button id="tab-open" class="tab ${assignmentTab === 'open' ? 'active' : ''}" role="tab" aria-selected="${assignmentTab === 'open'}" aria-controls="assignment-list" tabindex="${assignmentTab === 'open' ? 0 : -1}" data-assignment-tab="open">To do ${badge('2')}</button><button id="tab-completed" class="tab ${assignmentTab === 'completed' ? 'active' : ''}" role="tab" aria-selected="${assignmentTab === 'completed'}" aria-controls="assignment-list" tabindex="${assignmentTab === 'completed' ? 0 : -1}" data-assignment-tab="completed">Completed ${badge('1')}</button></div><div class="stack" id="assignment-list" role="tabpanel" aria-labelledby="tab-${assignmentTab}">${assignmentList()}</div></div>${notice('Proposed employee experience', 'All assignments in this preview are fictional. No live assessment is allocated, saved or submitted.', 'info')}</div>`, { participant: true });
}
function assessment() {
  const service = currentActivity === 'service';
  const title = service ? 'Service improvement reflection' : 'Programme review reflection';
  const purpose = service ? 'Identify one practical change to support colleagues.' : 'Reflect on reviewing a programme and choose an area for discussion.';
  const due = service ? '20 Dec 2026' : '18 Dec 2026';
  const version = service ? '0.9' : '1.2';
  const choices = service ? ['Planning a service improvement', 'Supporting a colleague', 'Communicating a next step'] : ['Planning a programme review', 'Organizing review evidence', 'Communicating a next step'];
  if (assessmentStage === 'question') return shell('assessment', `<nav class="breadcrumbs" aria-label="Breadcrumb">${link('My assignments', 'assignments', '')}${icon('chevron')}<span>${title}</span></nav>${pageHead('A moment to reflect', 'Practice the interaction with a fictional, unscored prompt.')}<section class="panel reading stack"><div class="row" style="justify-content:space-between;flex-wrap:wrap">${badge('Interaction sample', 'proposed')}<span class="small subtle">1 sample prompt · No score</span></div><fieldset><legend>Which activity would you like to discuss in your next development conversation?</legend><div class="stack-sm">${choices.map((s, n) => `<label class="radio-option"><input type="radio" name="sample-answer" value="${n}"><span>${s}</span></label>`).join('')}</div></fieldset><p class="helper">This sample has no correct answer, assessment model or scientific scoring.</p><div class="form-footer"><span id="sample-status" role="status" class="helper">Nothing submitted.</span>${action('Finish preview', 'finish-preview', 'btn', 'check')}</div></section>`, { participant: true });
  return shell('assessment', `<nav class="breadcrumbs" aria-label="Breadcrumb">${link('My assignments', 'assignments', '')}${icon('chevron')}<span>Activity instructions</span></nav>${pageHead(title, 'Take a few minutes to reflect before your development conversation.', '', 'BEFORE YOU BEGIN')}<div class="stack"><div class="assessment-layout"><div class="stack"><section class="panel"><div class="panel-header"><h2>What to expect</h2>${badge('Proposed activity', 'proposed')}</div><ul class="checklist"><li>${icon('circle')}<div><strong>A clear purpose</strong><p class="subtle">${purpose}</p></div></li><li>${icon('circle')}<div><strong>Time to think</strong><p class="subtle">Set aside about 15 minutes. This example is untimed.</p></div></li><li>${icon('circle')}<div><strong>Your own perspective</strong><p class="subtle">The preview prompt has no correct answer and produces no score.</p></div></li></ul><div style="margin-top:24px">${notice('Need an adjustment?', 'Contact your assessment coordinator before starting if you need an accessible format or additional support.', 'info')}</div></section><section class="panel"><h2>Your response and next step</h2><p class="subtle" style="margin-top:12px">In the proposed activity, you can review your response before submitting. Your coordinator will explain who may see it before you begin.</p><details style="margin-top:16px"><summary class="text-link">How progress is saved</summary><p class="subtle" style="margin-top:8px">The intended design shows “Saved” only after the service confirms receipt. A failed save keeps the response and offers retry. This preview stores nothing.</p></details><label class="check-label" style="margin-top:16px"><input type="checkbox" id="ready-check"><span>I have read the instructions and am ready to view the sample.</span></label><div class="form-footer">${link('Back to assignments', 'assignments', 'btn secondary', 'back')}<button class="btn" id="start-preview" data-action="start-preview" disabled>${service ? 'Resume sample' : 'Start sample'} ${icon('arrow')}</button></div></section></div><aside class="panel"><h3>Activity details</h3><dl class="assessment-meta" style="margin-top:20px"><div><dt>Allocated to</dt><dd>Jordan Park</dd></div><div><dt>Purpose</dt><dd>Development conversation</dd></div><div><dt>Due date</dt><dd>${due}<br>17:00 · Europe/London</dd></div><div><dt>Content version</dt><dd>1.2 · Fixed for this activity</dd></div><div><dt>Language</dt><dd>English</dd></div><div><dt>Who can see the response?</dt><dd>Proposed: you and your named development reviewer.</dd></div></dl><p class="helper" style="margin-top:20px">Final access and retention details require product approval before launch.</p></aside></div>${notice('Design preview only', 'This entry demonstrates an untimed reflection activity. Timed exams, scientific questionnaires and their rules need separate approved content and policies.')}</div>`, { participant: true });
}
function styleBoard() {
  const swatches = [['Primary', '--primary', '#30264F'], ['Brand accent', '--brand-accent', '#BA0053'], ['Background', '--background', '#F5F3F8'], ['Surface', '--card', '#FFFFFF'], ['Text', '--foreground', '#242033'], ['Secondary text', '--muted-foreground', '#625C70'], ['Success', '--success', '#176346'], ['Warning', '--warning', '#805300'], ['Error', '--destructive', '#B42335'], ['Information', '--info', '#245E99'], ['Control border', '--input', '#8A8299'], ['Focus ring', '--ring', '#BA0053']];
  return shell('style', `${pageHead('Calm clarity. Shared purpose.', 'One recommended direction for HR Manager and Human Capital Intelligence.', '', 'VISUAL STYLE BOARD / 01')}<div class="stack"><section class="panel"><div class="panel-header"><div><h2>Familiar, with room to grow</h2><p>Deep violet for structure. A restrained rose accent. Space to read.</p></div><img src="assets/khaliduo-logo.png" alt="Existing Khaliduo logo, preserved unchanged" style="width:72px;height:72px;object-fit:contain"></div><div class="swatches">${swatches.map(([name, token, hex]) => `<div class="swatch"><div class="swatch-color" style="background:var(${token})"></div><strong>${name}</strong><code>${hex}</code></div>`).join('')}</div></section><div class="grid-2"><section class="panel"><p class="eyebrow">TYPE / INTER</p><h2>Information you can act on.</h2><p class="subtle" style="margin-top:12px">One highly readable family, with a 16px base and comfortable line spacing.</p><div class="type-specimen"><span style="font-size: 2rem;line-height:1.2;font-weight:650">Page heading</span><span class="spec-label">32 / 38.4 · 650</span></div><div class="type-specimen"><h2>Section heading</h2><span class="spec-label">24 / 31.2 · 650</span></div><div class="type-specimen"><h3>Card heading</h3><span class="spec-label">18 / 25.2 · 650</span></div><div class="type-specimen"><span>Body and table content</span><span class="spec-label">16 / 24 · 400</span></div><div class="type-specimen"><span class="helper">Helper text with sufficient contrast</span><span class="spec-label">14 / 21 · 400</span></div></section><section class="panel"><p class="eyebrow">COMPONENT LANGUAGE</p><div class="stack"><div><div class="row" style="justify-content:space-between">${person('JP', 'Jordan Park', 'Quality Coordinator')}${badge('Active', 'success', 'circle')}</div><p class="subtle" style="margin-top:16px">A familiar employee identity, carried through both workspaces.</p></div><div class="component-group">${link('Complete setup', 'profile', 'btn', 'arrow')}${link('View profile', 'profile', 'btn secondary')}</div><div class="component-group">${badge('Needs setup', 'warning', 'alert')}${badge('In progress', 'info', 'clock')}${badge('Proposed', 'proposed')}</div>${notice('A clear next step', 'Show useful information first, then reveal the detail.')}</div></section></div><div class="grid-3"><section class="panel"><span class="icon-tile">${icon('grid')}</span><h3 style="margin-top:16px">Predictable by design</h3><p class="subtle" style="margin-top:8px">A stable sidebar, clear page titles and familiar card anatomy reduce reorientation.</p></section><section class="panel"><span class="icon-tile">${icon('people')}</span><h3 style="margin-top:16px">Comfort in daily use</h3><p class="subtle" style="margin-top:8px">16px body text, 44px controls and visible focus support comfortable everyday tasks.</p></section><section class="panel"><span class="icon-tile pink">${icon('target')}</span><h3 style="margin-top:16px">Purpose before metrics</h3><p class="subtle" style="margin-top:8px">Prioritize setup, deadlines and actions. Avoid invented scores and decorative charts.</p></section></div></div>`);
}
function componentSheet() {
  return shell('components', `${pageHead('Components that work together', 'Inspectable states, built from the same semantic tokens as every proposed screen.', '', 'REUSABLE COMPONENT SHEET')}<div class="stack"><section class="panel"><div class="panel-header"><h2>Actions & states</h2><span class="token">44px minimum target</span></div><div class="component-group"><div class="state-label">Default<button class="btn" data-action="sample-save">Save changes</button></div><div class="state-label">Hover<button class="btn hover-demo" data-action="sample-save">Save changes</button></div><div class="state-label">Keyboard focus<button class="btn static-focus" data-action="sample-save">Save changes</button></div><div class="state-label">Secondary${action('Cancel', 'sample-cancel', 'btn secondary')}</div><div class="state-label">Disabled<button class="btn" disabled>Save changes</button></div><div class="state-label">Loading<button class="btn" aria-busy="true" disabled>Saving…</button></div></div><div class="component-group" style="margin-top:24px">${badge('Active', 'success', 'circle')}${badge('Needs setup', 'warning', 'alert')}${badge('Not saved', 'error', 'alert')}${badge('In progress', 'info', 'clock')}${badge('Draft')}${badge('Proposed', 'proposed')}</div></section><div class="grid-2"><section class="panel"><h2>Forms & validation</h2><div class="stack-sm" style="margin-top:20px"><div class="field"><label for="component-input">Content title</label><input id="component-input" value="Programme review reflection"><p class="helper">Use the title from the approved source.</p></div><div class="field"><label for="component-error">Approval reference (required)</label><input id="component-error" aria-invalid="true" aria-describedby="component-error-help" placeholder="Enter the approval reference"><p id="component-error-help" class="helper error-text">Enter an approval reference before publishing.</p></div><div class="field"><label for="component-disabled">Employee code</label><input id="component-disabled" disabled value="KBC-DEMO-014"><p class="helper">Managed in HR Manager.</p></div>${action('Try searchable specialization', 'open-profile', 'btn secondary', 'search')}</div></section><section class="panel"><h2>Navigation & identity</h2><div style="margin-top:16px" class="stack"><nav class="breadcrumbs" aria-label="Example breadcrumb">${link('Human Capital', 'overview', '')}${icon('chevron')}<span>Employee profile</span></nav><div class="tabs" role="tablist" aria-label="Example tabs"><button class="tab active" role="tab" aria-selected="true" aria-controls="sample-tab-panel" id="sample-tab-details" data-sample-tab="details">Details</button><button class="tab" role="tab" aria-selected="false" aria-controls="sample-tab-panel" tabindex="-1" id="sample-tab-history" data-sample-tab="history">History</button></div><div id="sample-tab-panel" role="tabpanel" aria-labelledby="sample-tab-details">${person('JP', 'Jordan Park', 'Quality Coordinator')}</div><article class="team-card"><h3>Programme Excellence</h3><p>Academic Quality · 4 team members</p><div class="team-avatars" aria-label="Sample team members: Jordan Park, Alex Reed, Sam Ellis, Robin Hale"><span class="avatar">JP</span><span class="avatar pink">AR</span><span class="avatar">SE</span><span class="avatar pink">RH</span></div><div class="team-foot">${badge('Active', 'success', 'circle')}${link('View team', 'teams', 'text-link')}</div></article></div></section></div><div class="grid-2"><section class="panel"><div class="empty">${icon('clipboard')}<h3>No assignments yet</h3><p>Activities allocated to this employee will appear here.</p>${action('Review profile setup', 'open-profile', 'btn secondary')}</div></section><section class="panel" id="retry-example"><div class="empty">${icon('alert')}<h3>Could not load assignments</h3><p>We could not retrieve this information. Try again.</p>${action('Try again', 'retry-example', 'btn secondary', 'refresh')}</div></section></div><div class="grid-2"><section class="panel"><h3>Loading</h3><p class="helper" style="margin:8px 0 20px">Loading employee profiles…</p><div aria-hidden="true"><div class="skeleton"></div><div class="skeleton short"></div></div></section><section class="panel"><h3>Permission denied</h3><div style="margin-top:16px">${notice('You do not have access', 'Ask your workspace administrator if this content is part of your role.', 'info', 'lock')}</div>${link('Back to overview', 'overview', 'text-link')}</section></div><section class="panel"><h2>Feedback & safe continuation</h2><div class="stack-sm" style="margin-top:20px">${notice('Assessment setup saved', 'Your confirmed selections are now available.', 'success', 'circle')}${notice('Not saved', 'Your changes are still here. Try saving again.', 'error', 'alert')}<div class="component-group">${action('Show unsaved changes dialog', 'sample-unsaved', 'btn secondary')}${action('Show save success', 'sample-save', 'btn secondary')}${action('Show notification', 'notification', 'btn secondary')}</div></div></section></div>`);
}
function teams() {
  return shell('teams', `${pageHead('Teams', 'Organize your people around shared work.', action('New team', 'new-team', 'btn', 'plus'))}<div class="stack"><div class="grid-3">${metric('Teams', '3', 'All active', 'people')}${metric('Team members', '12', 'Shared employee identities', 'people')}${metric('Team owners', '3', 'One named owner per team', 'lock')}</div><div class="grid-3">${[['Programme Excellence', 'Academic Quality', 'JP', 'Jordan Park'], ['Learning Support', 'Learning Operations', 'RH', 'Robin Hale'], ['Digital Services', 'Engineering', 'AR', 'Alex Reed']].map(([name, dep, initials, owner]) => `<article class="panel team-card"><div class="row" style="justify-content:space-between"><span class="icon-tile">${icon('people')}</span>${badge('Active', 'success', 'circle')}</div><h3 style="margin-top:20px">${name}</h3><p>${dep}</p>${person(initials, owner, 'Team owner')}<div class="team-foot"><div class="team-avatars" aria-label="Four fictional members"><span class="avatar">${initials}</span><span class="avatar pink">SE</span><span class="avatar">CW</span><span class="avatar pink">+1</span></div><span class="small subtle">4 members</span></div>${link('View employee profile', 'profile', 'text-link')}</article>`).join('')}</div>${notice('Continuity reference', 'This proposed HR view retains the existing Teams patterns: organized cards, avatars, status badges and compact summaries.')}</div>`, { hr: true });
}

function render(moveFocus = false) {
  root.innerHTML = ({ workspaces, overview, profile, library, assignments, assessment, style: styleBoard, components: componentSheet, teams })[screen]();
  screenSelect.value = screen;
  document.title = `Khaliduo — ${screenSelect.selectedOptions[0].textContent.replace(/^\d+ · /, '')} · Design proposal`;
  if (moveFocus) root.querySelector('h1')?.focus({ preventScroll: true });
}
function navigate(next, skipGuard = false) {
  if (!routes.includes(next)) return;
  if (dirty && screen === 'profile' && next !== 'profile' && !skipGuard) {
    screenSelect.value = screen;
    showDialog('Leave without saving?', '<p>Your assessment setup has unsaved changes. Keep editing or discard these changes before leaving.</p>', [
      { text: 'Keep editing', cls: 'btn secondary', run: () => closeDialog() },
      { text: 'Discard changes', cls: 'btn danger', run: () => { draftProfile = { ...savedProfile }; dirty = false; closeDialog(); navigate(next, true); } },
    ]);
    return;
  }
  screen = next;
  history.replaceState(null, '', `#${screen}`);
  closePicker();
  render(true);
  window.scrollTo({ top: 0, behavior: 'instant' });
}
function showDialog(title, body, buttons = [{ text: 'Close', cls: 'btn secondary', run: closeDialog }]) {
  priorFocus = document.activeElement;
  document.getElementById('dialog-content').innerHTML = `<div class="dialog-body"><h2 id="dialog-title">${title}</h2>${body}<div class="dialog-actions">${buttons.map((b, i) => `<button type="button" class="${b.cls}" data-dialog-button="${i}">${b.text}</button>`).join('')}</div></div>`;
  buttons.forEach((b, i) => dialog.querySelector(`[data-dialog-button="${i}"]`).addEventListener('click', b.run));
  dialog.showModal();
  dialog.querySelector('button')?.focus();
}
function closeDialog() { dialog.close(); priorFocus?.focus(); }
dialog.addEventListener('cancel', (e) => { e.preventDefault(); closeDialog(); });
dialog.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  const controls = [...dialog.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')];
  const first = controls[0]; const last = controls.at(-1);
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
});
function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 6000);
}
function markDirty() {
  dirty = JSON.stringify(draftProfile) !== JSON.stringify(savedProfile);
  const status = document.getElementById('save-status');
  if (status) { status.textContent = dirty ? 'You have unsaved changes.' : 'No unsaved changes.'; status.className = 'helper'; }
}
function openPicker() {
  const popup = document.getElementById('track-popover');
  if (!popup) return;
  popup.hidden = false;
  document.getElementById('track-trigger').setAttribute('aria-expanded', 'true');
  pickerState = { active: 0, options: departmentTracks[draftProfile.department] || [] };
  filterTracks(''); document.getElementById('track-search').focus();
}
function closePicker(focus = false) {
  const popup = document.getElementById('track-popover');
  if (popup) popup.hidden = true;
  const trigger = document.getElementById('track-trigger');
  if (trigger) { trigger.setAttribute('aria-expanded', 'false'); if (focus) trigger.focus(); }
  pickerState = null;
}
function filterTracks(q) {
  if (!pickerState) return;
  pickerState.options = (departmentTracks[draftProfile.department] || []).filter((t) => t.toLowerCase().includes(q.toLowerCase()));
  pickerState.active = Math.max(0, Math.min(pickerState.active, pickerState.options.length - 1));
  document.getElementById('track-options').innerHTML = pickerState.options.length ? pickerState.options.map((t, i) => `<div class="picker-option" role="option" id="track-option-${i}" aria-selected="${i === pickerState.active}" data-track="${t}">${t}</div>`).join('') : '<p class="helper" role="status" style="padding:12px">No matching specializations.</p>';
  const input = document.getElementById('track-search');
  if (pickerState.options.length) input.setAttribute('aria-activedescendant', `track-option-${pickerState.active}`); else input.removeAttribute('aria-activedescendant');
}
function chooseTrack(track) {
  draftProfile.specialization = track; closePicker();
  document.getElementById('specialization-slot').innerHTML = specializationMarkup();
  document.getElementById('track-trigger').focus(); markDirty();
}
function updateLibrary() {
  document.getElementById('library-results').innerHTML = libraryRows();
  const count = instruments.filter((i) => `${i.name} ${i.category} ${i.audience}`.toLowerCase().includes(libraryQuery.toLowerCase()) && (libraryStatus === 'all' || i.status === libraryStatus)).length;
  document.getElementById('library-count').textContent = `${count} matching records`;
}
function setAssignmentTab(tab, focus = false) {
  assignmentTab = tab;
  document.querySelectorAll('[data-assignment-tab]').forEach((el) => { const on = el.dataset.assignmentTab === tab; el.classList.toggle('active', on); el.setAttribute('aria-selected', String(on)); el.tabIndex = on ? 0 : -1; });
  document.getElementById('assignment-list').innerHTML = assignmentList();
  document.getElementById('assignment-list').setAttribute('aria-labelledby', `tab-${tab}`);
  if (focus) document.getElementById(`tab-${tab}`).focus();
}
root.addEventListener('click', (e) => {
  const screenLink = e.target.closest('[data-screen]');
  if (screenLink) { e.preventDefault(); if (screenLink.dataset.activity) { currentActivity = screenLink.dataset.activity; assessmentStage = 'entry'; } navigate(screenLink.dataset.screen); return; }
  const track = e.target.closest('[data-track]');
  if (track) { chooseTrack(track.dataset.track); return; }
  const content = e.target.closest('[data-content]');
  if (content) {
    const i = instruments[Number(content.dataset.content)];
    showDialog(i.name, `<p>${badge(i.status, i.tone)} ${badge(i.version)}</p><dl class="assessment-meta" style="margin-top:20px"><div><dt>Who is this for?</dt><dd>${i.audience}</dd></div><div><dt>Content type</dt><dd>${i.category}</dd></div><div><dt>Estimated time</dt><dd>${i.duration}</dd></div><div><dt>Available languages</dt><dd>${i.language}</dd></div></dl><p>These are fictional metadata examples. No source questions, answer keys or scoring rules are included.</p>`); return;
  }
  const tab = e.target.closest('[data-assignment-tab]');
  if (tab) { setAssignmentTab(tab.dataset.assignmentTab); return; }
  const sampleTab = e.target.closest('[data-sample-tab]');
  if (sampleTab) { setSampleTab(sampleTab.dataset.sampleTab); return; }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  if (a === 'nav-toggle') { const open = root.querySelector('.app-shell').classList.toggle('nav-open'); el.setAttribute('aria-expanded', String(open)); el.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation'); }
  else if (a === 'picker-toggle') { if (pickerState) closePicker(true); else openPicker(); }
  else if (a === 'reset-profile') { draftProfile = { ...savedProfile }; dirty = false; render(); document.getElementById('save-status').textContent = 'Changes reset.'; }
  else if (a === 'clear-library') { libraryQuery = ''; libraryStatus = 'all'; document.getElementById('library-search').value = ''; document.getElementById('library-status').value = 'all'; updateLibrary(); }
  else if (a === 'open-profile') navigate('profile');
  else if (a === 'sample-save') toast('Changes saved in this preview.');
  else if (a === 'sample-cancel') toast('No changes to cancel.');
  else if (a === 'retry-example') { el.disabled = true; el.textContent = 'Retrying…'; setTimeout(() => { document.getElementById('retry-example').innerHTML = '<div class="empty">' + icon('circle') + '<h3>Information loaded</h3><p>This fictional retry succeeded. No assignments were found.</p></div>'; }, 600); }
  else if (a === 'sample-unsaved') showDialog('Leave without saving?', '<p>Your changes have not been saved. Choose whether to continue editing or discard them.</p>', [{ text: 'Keep editing', cls: 'btn secondary', run: closeDialog }, { text: 'Discard changes', cls: 'btn danger', run: closeDialog }]);
  else if (a === 'notification') showDialog('Assignment due soon', '<p>Programme review reflection is due 18 Dec 2026 at 17:00 Europe/London.</p><p>Allocated to Jordan Park for a development conversation.</p>', [{ text: 'Close', cls: 'btn secondary', run: closeDialog }, { text: 'View assignment', cls: 'btn', run: () => { closeDialog(); navigate('assignments'); } }]);
  else if (a === 'future-results') showDialog('Results & development', '<p>Proposed view: share permitted results, then agree an action, an owner and a review date.</p><p>No assessment result has been generated in this preview.</p>');
  else if (a === 'submission') showDialog('Submission received', '<p>Service improvement reflection · Submitted 05 Dec 2026.</p><p>A future participant view will show the employee’s permitted submission and next step. This proposal includes no assessment answers or scores.</p>');
  else if (a === 'start-preview') { assessmentStage = 'question'; render(true); }
  else if (a === 'finish-preview') showDialog('Finish this preview?', '<p>This sample is unscored. Nothing is submitted or stored.</p>', [{ text: 'Keep reviewing', cls: 'btn secondary', run: closeDialog }, { text: 'Finish preview', cls: 'btn', run: () => { closeDialog(); assessmentStage = 'entry'; navigate('assignments'); toast('Preview complete. No response was submitted.'); } }]);
  else if (a === 'new-content') showDialog('Create a content draft', '<p>Start with the approved source and record its title, version, audience and review requirements.</p><p>This design preview does not create or publish content.</p>');
  else if (a === 'new-team') showDialog('Create a team', '<p>The existing HR workflow remains the implementation reference. This continuity view uses fictional teams only.</p>');
});
root.addEventListener('input', (e) => {
  if (e.target.id === 'library-search') { libraryQuery = e.target.value; updateLibrary(); }
  if (e.target.id === 'track-search') { pickerState.active = 0; filterTracks(e.target.value); }
});
root.addEventListener('change', (e) => {
  if (e.target.id === 'department') { draftProfile.department = e.target.value; draftProfile.specialization = ''; document.getElementById('specialization-slot').innerHTML = specializationMarkup(); closePicker(); markDirty(); }
  if (e.target.id === 'level') { draftProfile.level = e.target.value; markDirty(); }
  if (e.target.id === 'library-status') { libraryStatus = e.target.value; updateLibrary(); }
  if (e.target.id === 'ready-check') document.getElementById('start-preview').disabled = !e.target.checked;
});
root.addEventListener('submit', (e) => {
  if (e.target.id !== 'profile-form') return;
  e.preventDefault();
  const errors = [];
  if (!draftProfile.department) errors.push('Confirm a department or job family.');
  if (!draftProfile.level) errors.push('Choose a development level.');
  if (draftProfile.department && !draftProfile.specialization) errors.push('Choose a specialization for the confirmed department.');
  ['department', 'level', 'track-trigger'].forEach((id) => document.getElementById(id)?.removeAttribute('aria-invalid'));
  const errorBox = document.getElementById('profile-errors');
  if (errors.length) {
    errorBox.hidden = false; errorBox.innerHTML = `<div class="notice error" role="alert" style="margin-top:24px">${icon('alert')}<div><strong>Complete assessment setup</strong>${errors.map((t) => `<p>${t}</p>`).join('')}</div></div>`;
    const id = !draftProfile.department ? 'department' : !draftProfile.level ? 'level' : 'track-trigger';
    document.getElementById(id).setAttribute('aria-invalid', 'true'); document.getElementById(id).setAttribute('aria-describedby', 'profile-errors'); document.getElementById(id).focus(); return;
  }
  errorBox.hidden = true;
  const b = document.getElementById('save-profile'); b.disabled = true; b.textContent = 'Saving…'; b.setAttribute('aria-busy', 'true');
  document.getElementById('save-status').textContent = 'Saving assessment setup…';
  root.querySelectorAll('#profile-form input, #profile-form select, #profile-form button').forEach((control) => { control.disabled = true; });
  const pending = { ...draftProfile };
  setTimeout(() => { savedProfile = pending; draftProfile = { ...pending }; dirty = false; if (screen === 'profile') { render(); document.getElementById('save-profile').focus(); } toast('Assessment setup saved in this preview.'); }, 650);
});
function setSampleTab(name) {
  root.querySelectorAll('[data-sample-tab]').forEach((tab) => { const active = tab.dataset.sampleTab === name; tab.classList.toggle('active', active); tab.setAttribute('aria-selected', String(active)); tab.tabIndex = active ? 0 : -1; });
  document.getElementById('sample-tab-panel').innerHTML = name === 'details' ? person('JP', 'Jordan Park', 'Quality Coordinator') : '<p class="subtle">No profile changes in this fictional history.</p>';
  document.getElementById('sample-tab-panel').setAttribute('aria-labelledby', `sample-tab-${name}`);
}
root.addEventListener('keydown', (e) => {
  if (e.target.id === 'track-trigger' && ['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); openPicker(); }
  if (pickerState && e.target.id === 'track-search') {
    if (e.key === 'Escape') { e.preventDefault(); closePicker(true); }
    else if (['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); const n = pickerState.options.length; if (n) { pickerState.active = (pickerState.active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; filterTracks(e.target.value); document.getElementById(`track-option-${pickerState.active}`)?.scrollIntoView({ block: 'nearest' }); } }
    else if (e.key === 'Enter') { e.preventDefault(); const value = pickerState.options[pickerState.active]; if (value) chooseTrack(value); }
    else if (e.key === 'Tab') closePicker();
  }
  if (e.target.matches('[data-assignment-tab]') && ['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) { e.preventDefault(); setAssignmentTab(e.key === 'Home' ? 'open' : e.key === 'End' ? 'completed' : assignmentTab === 'open' ? 'completed' : 'open', true); }
  if (e.target.matches('[data-sample-tab]') && ['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) { e.preventDefault(); const name = e.key === 'Home' ? 'details' : e.key === 'End' ? 'history' : e.target.dataset.sampleTab === 'details' ? 'history' : 'details'; setSampleTab(name); document.getElementById(`sample-tab-${name}`).focus(); }
});
document.addEventListener('pointerdown', (e) => { if (pickerState && !e.target.closest('#track-picker')) closePicker(); });
screenSelect.addEventListener('change', () => navigate(screenSelect.value));
document.getElementById('mobile-toggle').addEventListener('click', (e) => { const active = root.classList.toggle('mobile'); e.currentTarget.setAttribute('aria-pressed', String(active)); e.currentTarget.textContent = active ? 'Full width preview' : 'Mobile preview'; });
window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('hashchange', () => { const next = location.hash.slice(1); if (routes.includes(next) && next !== screen) navigate(next); });
render();
