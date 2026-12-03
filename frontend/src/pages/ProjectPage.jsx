import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Activity, ArrowLeft, CircleHelp, ArrowUpRight, BookOpen, Globe2, LayoutDashboard, ListTodo, Lock, MessageCircle, Milestone as MilestoneIcon, Paperclip, Scale, Check, CheckCircle2, ChevronDown, Circle, Code2, ExternalLink, File, FileCode2, FileText, Folder, GitBranch, GitCommitHorizontal, GitFork, GitPullRequest, Github, MoreHorizontal, Plus, Settings, Sparkles, Users, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { assetUrl, liveApi, milestoneApi, projectApi, taskApi, toWorkspaceProject } from '../api';
import { AVATAR_TONES, Avatar, Btn, initialsOf, tone } from '../components/ui';
import TeamPanel from '../components/TeamPanel';
import TasksPanel from '../components/TasksPanel';
import { MOCK_MEMBERS, MOCK_USER_ID, mockTaskApi } from '../taskMock';
import { canManageMembers, canViewProjectHealth, canWriteTasks } from '../roles'; // canViewProjectHealth: [Sprint 4 · M8] US-40
import MilestonesPanel from '../components/MilestonesPanel';
import ActivityPanel from '../components/ActivityPanel';
import ChatPanel from '../components/ChatPanel'; // [Sprint 2 final] US-16
import JoinRequestCard from '../components/JoinRequestCard'; // [Sprint 3 · M2] US-47
import JoinRequestsPanel from '../components/JoinRequestsPanel'; // [Sprint 3 · M2] US-12
import InvitationsPanel from '../components/InvitationsPanel'; // [Sprint 3 · M1] US-10, US-11
import DecisionsPanel from '../components/DecisionsPanel'; // [Sprint 3 · M8] US-35/US-36
import GithubIntegrationPanel from '../components/GithubIntegrationPanel'; // [Sprint 4 · M1] US-31
import ProjectDashboard from '../components/ProjectDashboard'; // [Sprint 4 · M7] US-39
import ProjectHealth from '../components/ProjectHealth'; // [Sprint 4 · M8] US-40
import ProjectCompletion, { formatCompletedOn } from '../components/ProjectCompletion'; // [Sprint 4 · M8] US-15
import FilesPanel from '../components/FilesPanel'; // [Sprint 4 · M5] US-37
import DocsPanel from '../components/DocsPanel'; // [Sprint 4 · M6] US-38
import { publicProjectPath } from '../lib/publicLinks'; // [Sprint 5 · M2] US-46
import CopilotPanel from '../components/CopilotPanel'; // [Sprint 6 · M3] US-41
import CatchMeUpPanel from '../components/CatchMeUpPanel'; // [Sprint 6 · M5] US-44
import ProjectCodePanel from '../components/ProjectCodePanel'; // [Sprint 7 · M8] D3 real Code & files
import ProjectGithubLinks from '../components/ProjectGithubLinks'; // [Sprint 7 · Auth: GitHub ID] GitHub ID + repository link
import QueriesPanel from '../components/QueriesPanel'; // [Sprint 7 · Auth: Queries] project Queries
import ProjectSettingsDialog from '../components/ProjectSettingsDialog'; // [Final fixes] edit / delete the project

const projects = {
  'orbit-dashboard': { name: 'Orbit dashboard', description: 'A shared home for project progress and team momentum.', domain: 'Developer tools', repo: 'devorbit/orbit-dashboard', color: 'violet', members: ['AM', 'RK', 'JS', 'NK', '+1'], health: 'On track', goal: 'Make team work feel clear, connected, and calm.', progress: 72 },
  'pulse-api': { name: 'Pulse API', description: 'Reliable, thoughtful APIs for the next generation.', domain: 'Backend', repo: 'devorbit/pulse-api', color: 'orange', members: ['AM', 'NK', 'MP'], health: 'On track', goal: 'Build a simple, dependable API foundation.', progress: 46 },
  greenlight: { name: 'Greenlight', description: 'A greener way to track everyday impact.', domain: 'Community', repo: 'devorbit/greenlight', color: 'teal', members: ['RK', 'AM', 'JS', 'DM'], health: 'Ahead of schedule', goal: 'Make everyday environmental impact more visible.', progress: 88 },
  'campus-connect': { name: 'CampusConnect', description: 'Helping students find teammates and build beyond the classroom.', domain: 'Education', repo: 'community/campus-connect', color: 'orange', members: ['RK', 'JS', 'DM', '+5'], health: 'Needs attention', goal: 'Help students find the right collaborators for their next idea.', progress: 58 },
  papertrail: { name: 'Papertrail', description: 'Turn research notes into searchable team knowledge.', domain: 'Research', repo: 'miralabs/papertrail', color: 'pink', members: ['MP', 'AM', '+4'], health: 'On track', goal: 'Keep research context easy to find and maintain.', progress: 39 },
  launchpad: { name: 'Launchpad UI', description: 'Accessible components for fast-moving teams.', domain: 'Design systems', repo: 'devmalhotra/launchpad-ui', color: 'yellow', members: ['DM', 'RK', '+5'], health: 'On track', goal: 'Make good interface patterns accessible to every team.', progress: 63 },
};
const files = [
  { name: 'src', type: 'folder', meta: 'Frontend source', tone: 'blue' },
  { name: 'server', type: 'folder', meta: 'API & services', tone: 'green' },
  { name: 'README.md', type: 'md', meta: 'Updated 2h ago', tone: 'purple' },
  { name: 'package.json', type: 'json', meta: 'Updated yesterday', tone: 'orange' },
  { name: '.env.example', type: 'env', meta: 'Updated yesterday', tone: 'gray' },
];
const commitGroups = [
  { range: 'COMMITS 18–14 · TODAY', title: 'Foundation and auth flow', count: 5, color: 'violet', dot: '', text: 'Registration and sign-in forms are wired, validation is clearer, and the protected route flow is in place.', tags: ['Auth', 'Frontend'], author: 'Aarav + Riya' },
  { range: 'COMMITS 13–10 · YESTERDAY', title: 'Dashboard structure', count: 4, color: 'blue', dot: 'c1', text: 'Project cards, progress indicators, empty states, and responsive spacing were introduced across the workspace.', tags: ['Dashboard', 'UI'], author: 'Riya Kapoor' },
  { range: 'COMMITS 9–5 · OCT 08', title: 'Task and activity groundwork', count: 5, color: 'green', dot: 'c2', text: 'Task status helpers and activity event shapes were added; API errors now return a consistent response format.', tags: ['Tasks', 'API'], author: 'Nikhil Rao' },
  { range: 'COMMITS 4–1 · OCT 07', title: 'Repository setup', count: 4, color: 'orange', dot: 'c3', text: 'Starter structure, lint rules, environment example, and CI checks were added to make local development predictable.', tags: ['Setup', 'CI'], author: 'Team' },
];
const activityIcon = { violet: 'purple', green: 'green', blue: 'blue', orange: 'orange' };

// [Sprint 2 final] Workspace tabs. The open tab (and what is open inside it) lives in the URL,
// e.g. /project/<id>?tab=tasks&task=<taskId> or ?tab=chat&channel=<channelId>&message=<messageId>,
// so notifications, the activity feed and decisions can link straight to a task or a message.
// [Sprint 3 · M8] US-35/US-36: 'Decisions' added. [Sprint 4 · M7] US-39: 'Dashboard' added (?tab=dashboard).
// [Sprint 4 · M5] US-37: 'Files' added (?tab=files).
// Tasks stays the default tab when the URL has none, so existing links and journeys are unchanged.
// [Sprint 4 · M6] US-38: 'Docs' added (?tab=docs&doc=<id> opens a page).
// [Sprint 6 · M4] US-42: ?tab=decisions&decision=<id> scrolls to and highlights one decision (Copilot sources).
// [Sprint 7 · Auth: Queries] 'Queries' added at the end (?tab=queries&query=<id> highlights one query from a notification).
export const PROJECT_TABS = ['Dashboard', 'Tasks', 'Chat', 'Milestones', 'Decisions', 'Files', 'Docs', 'Activity', 'Queries'];
export function tabFromParam(value) {
  return PROJECT_TABS.find((tab) => tab.toLowerCase() === String(value || '').toLowerCase()) || 'Tasks';
}

export default function ProjectPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [liveProject, setLiveProject] = useState(null);
  const [projectLoadError, setProjectLoadError] = useState('');
  const [membershipRole, setMembershipRole] = useState(null);
  const [github, setGithub] = useState(null); // [Sprint 7 · Auth: GitHub ID] GitHub ID + repository link for the header
  const [team, setTeam] = useState(null);
  // [Sprint 3 · M3] Bumped when the server says I was removed from (or left) this project, to reload it.
  const [accessVersion, setAccessVersion] = useState(0);
  // [Sprint 3 · M2] Bumped after a join request is approved so the team list reloads.
  const [teamVersion, setTeamVersion] = useState(0);
  let localProjects = [];
  try { localProjects = JSON.parse(localStorage.getItem('devorbit_local_projects') || '[]'); } catch { localProjects = []; }
  const localProject = localProjects.find((p) => p.id === id);

  useEffect(() => {
    let active = true;
    if (!user || user.isDemo || !/^[a-f0-9]{24}$/i.test(id || '')) {
      setLiveProject(null);
      setMembershipRole(null);
      setGithub(null); // [Sprint 7 · Auth: GitHub ID]
      setTeam(null);
      setProjectLoadError('');
      return () => { active = false; };
    }
    projectApi.get(id)
      .then((result) => {
        if (!active) return;
        const loaded = result.project || result;
        // [Sprint 5 · M2] US-46: non-members of a Public project get its public read-only page instead of
        // the workspace (AC2: no channels, messages, tasks or files). That page also has "Request to join".
        if (!result.membershipRole && loaded?.visibility === 'Public') {
          navigate(publicProjectPath(id), { replace: true });
          return;
        }
        setLiveProject(toWorkspaceProject(loaded, user)); setMembershipRole(result.membershipRole || null); setGithub(result.github || null); setTeam(null); setProjectLoadError('');
      })
      .catch((error) => { if (active) { setLiveProject(null); setMembershipRole(null); setProjectLoadError(error.message || 'Could not load project details.'); } });
    return () => { active = false; };
  }, [id, user, accessVersion, navigate]);

  const project = liveProject || projects[id] || (localProject
    ? { ...localProject, domain: localProject.domain || 'Developer tools', repo: localProject.repo || 'your-team/new-repo', members: ['AM'], health: 'Just getting started', goal: 'Bring your project idea to life.' }
    : { name: 'Project workspace', description: 'Your project details and team workspace.', domain: 'New project', repo: 'your-team/new-repo', color: 'violet', members: ['AM'], health: 'Just getting started', goal: 'Bring your project idea to life.', progress: 0 });

  // Real projects (24-char Mongo ID, signed-in user) use the tasks API; demo/sample projects use the in-memory mock.
  const isLive = Boolean(user && !user.isDemo && /^[a-f0-9]{24}$/i.test(id || ''));
  const taskRole = isLive ? membershipRole : 'Owner';
  const [taskList, setTaskList] = useState([]);
  const [addTaskSignal, setAddTaskSignal] = useState(0);
  // [Sprint 2 final] Tab and deep-link targets come from the URL (see PROJECT_TABS above).
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = tabFromParam(searchParams.get('tab'));
  const openTaskId = searchParams.get('task') || '';
  const openChannelId = searchParams.get('channel') || '';
  const openMessageId = searchParams.get('message') || '';
  const openThreadId = searchParams.get('thread') || ''; // [Sprint 3] US-17/US-18: from a mention notification
  const openDocId = searchParams.get('doc') || ''; // [Sprint 4 · M6] US-38: documentation page to open
  const openDecisionId = searchParams.get('decision') || ''; // [Sprint 6 · M4] US-42: decision linked from a Copilot source
  const openQueryId = searchParams.get('query') || ''; // [Sprint 7 · Auth: Queries] query linked from a notification
  const setActiveTab = useCallback((tab, extra = {}) => {
    const next = new URLSearchParams({ tab: tab.toLowerCase() });
    for (const [key, value] of Object.entries(extra)) if (value) next.set(key, value);
    setSearchParams(next, { replace: true });
  }, [setSearchParams]);
  const [showAllCommits, setShowAllCommits] = useState(false);
  const [notice, setNotice] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false); // [Final fixes] Project settings dialog

  // [Sprint 3 · M3] US-13: if an Owner/Admin removes me while this page is open, say so and reload the
  // project at once (a Private project then shows "no access", a Public one the visitor view).
  useEffect(() => {
    if (!isLive || !membershipRole) return undefined;
    return liveApi.onProject(id, 'project:access-removed', (payload) => {
      window.dispatchEvent(new Event('devorbit:projects-updated'));
      // [Final fixes] The Owner deleted the project: nothing is left to show, so go back to the dashboard.
      if (payload?.reason === 'deleted') {
        navigate('/dashboard', { replace: true, state: { notice: 'This project was deleted by its Owner.' } });
        return;
      }
      setNotice(payload?.reason === 'left' ? 'You left this project.' : 'You were removed from this project.');
      setAccessVersion((n) => n + 1);
    });
  }, [id, isLive, membershipRole, navigate]);

  // [Sprint 7 · M7] Ownership was transferred to or from me (possibly from another tab): use my new role
  // at once and reload the team list. The server checks every request with the role it has stored anyway.
  useEffect(() => {
    if (!isLive || !membershipRole) return undefined;
    return liveApi.onProject(id, 'project:role-changed', (payload) => {
      if (!payload?.role) return;
      setMembershipRole(payload.role);
      setTeamVersion((n) => n + 1);
      setNotice(payload.role === 'Owner' ? 'You are now the Owner of this project.' : `Your role is now ${payload.role}.`);
    });
  }, [id, isLive, membershipRole]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), 3200);
    return () => clearTimeout(timer);
  }, [notice]);

  // The server recalculates project.progress after every task change, so fetch the project again to show it.
  // Bumped after every task change so the Milestones and Activity tabs reload fresh numbers.
  const [workVersion, setWorkVersion] = useState(0);
  // Milestone choices for the task form. Reloaded when tasks or milestones change.
  const [milestoneOptions, setMilestoneOptions] = useState([]);
  useEffect(() => {
    let active = true;
    if (!isLive) { setMilestoneOptions([]); return () => { active = false; }; }
    milestoneApi.list(id)
      .then((result) => { if (active) setMilestoneOptions(result.milestones || []); })
      .catch(() => { if (active) setMilestoneOptions([]); });
    return () => { active = false; };
  }, [id, isLive, workVersion]);
  const refreshProgress = useCallback(() => {
    if (!isLive) return;
    setWorkVersion((n) => n + 1);
    projectApi.get(id)
      .then((result) => { setLiveProject(toWorkspaceProject(result.project || result, user)); if (result.github !== undefined) setGithub(result.github || null); })
      .catch(() => {});
  }, [id, isLive, user]);
  const openAddTask = () => { setActiveTab('Tasks'); setAddTaskSignal((n) => n + 1); };
  // [Solar Ember] "Ask Copilot" in the header scrolls to the project's Copilot panel and focuses its question box.
  const askCopilot = () => {
    const panel = document.getElementById('project-copilot');
    if (!panel) { setNotice('Copilot is available to project members in real projects.'); return; }
    panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => panel.querySelector('textarea, input')?.focus({ preventScroll: true }), 350);
  };
  // [Sprint 4 · M8] US-15: show the new status at once after the Owner completes or reopens the project.
  const onCompletionChanged = useCallback((updated) => {
    if (updated) setLiveProject(toWorkspaceProject(updated, user));
    setWorkVersion((n) => n + 1);
  }, [user]);
  const isCompleted = project.status === 'Completed';

  const color = tone(project.color);
  // Once the real team is loaded, show real members; until then fall back to what the project record gave us.
  const shownMembers = team ? team.map((member) => initialsOf(member.name)) : project.members;
  const memberCount = shownMembers.length > 1 ? shownMembers.length : 1;
  const repoLabel = project.repo || 'Repository not connected';

  return (
    <>
      <div className="p-crumb">
        <button className="back-link" onClick={() => navigate('/dashboard')}><ArrowLeft size={15} /> Back to workspace</button>
        <span aria-hidden="true">/</span><span className="p-crumb-name">{project.name}</span>
      </div>
      {projectLoadError && <div className="form-error" role="alert" style={{ marginBottom: 14 }}>{projectLoadError}</div>}

      {/* [UI/UX] The title and the full description use the whole width; members and actions sit below them. */}
      <div className="project-heading project-heading-stacked">
        <div className="project-title">
          <div className="p-title-row">
            <i className={`sq big ${color}`} aria-hidden="true" />
            <h1>{project.name}</h1>
            <span className="health"><i /> {project.health}</span>
            {liveProject?.visibility && <span className="pill">{liveProject.visibility === 'Public' ? <Globe2 size={12} /> : <Lock size={12} />} {liveProject.visibility}</span>}
            <span className="pill">{project.domain}</span>
            {membershipRole && <span className="pill purple">{`Your role · ${membershipRole}`}</span>}
          </div>
          <p>{project.description}</p>
          <div className="meta">{!github?.repository && <span><Github size={13} />{repoLabel}</span>}<span><Users size={13} />{memberCount} members</span><span><GitBranch size={13} /> main</span></div>
          {/* [Sprint 7 · Auth: GitHub ID] GitHub ID + repository link (members also get the link of a private repository). */}
          {isLive && <ProjectGithubLinks github={github} compact />}
        </div>
        <div className="project-actions">
          <div className="stack p-avatars" aria-label={`${memberCount} members`}>{shownMembers.slice(0, 4).map((m, i) => <Avatar key={m + i} initials={m} src={team ? assetUrl(team[i].avatarUrl) : ''} tone={AVATAR_TONES[i % 4]} small />)}{shownMembers.length > 4 && <span className="avatar small more">+{shownMembers.length - 4}</span>}</div>
          <Btn secondary icon={Sparkles} className="ask-copilot" onClick={askCopilot}>Ask Copilot</Btn>
          {canWriteTasks(taskRole) && <Btn icon={Plus} onClick={openAddTask}>Add task</Btn>}
          {/* [Sprint 4 · M8] US-15: Owner only (the component renders nothing for other roles). */}
          {isLive && liveProject && (
            <ProjectCompletion projectId={id} status={liveProject.status} myRole={membershipRole} onChanged={onCompletionChanged} onNotice={setNotice} />
          )}
          {/* [Final fixes] The prototype bell was removed (the top bar's bell has the real notifications).
              Settings: Owners and Admins of a real project edit it (and the Owner can delete it). */}
          {isLive && liveProject && canManageMembers(membershipRole) && (
            <button className="iconbtn" onClick={() => setSettingsOpen(true)} title="Project settings" aria-label="Project settings"><Settings size={16} /></button>
          )}
        </div>
      </div>

      <ProjectTabs activeTab={activeTab} onSelect={(t) => setActiveTab(t)} />

      {/* [UI/UX] The tab content uses the full width; the side panels are laid out in rows below it. */}
      <div className="project-body project-body-wide">
        <section className="panel work-panel" aria-label={`${activeTab} section`}>
          {/* [Sprint 4 · M7] US-39: project dashboard. Members only; numbers come from the API. */}
          {activeTab === 'Dashboard' && isLive && membershipRole && (
            <ProjectDashboard
              projectId={id}
              refreshKey={workVersion}
              onOpenTask={(taskId) => setActiveTab('Tasks', { task: taskId })}
              onOpenMilestones={() => setActiveTab('Milestones')}
            />
          )}
          {/* [Sprint 4 · M8] US-40: project health (overdue, blocked, activity level). Owner and Admin only. */}
          {activeTab === 'Dashboard' && isLive && canViewProjectHealth(membershipRole) && (
            <ProjectHealth
              projectId={id}
              refreshKey={workVersion}
              onOpenTask={(taskId) => setActiveTab('Tasks', { task: taskId })}
            />
          )}
          {activeTab === 'Dashboard' && isLive && liveProject && !membershipRole && (
            <div className="task-empty"><Circle size={20} /><p>The project dashboard is visible to members only.</p></div>
          )}
          {activeTab === 'Dashboard' && !isLive && (
            <div className="task-empty"><Circle size={20} /><p>The dashboard is available in real projects. Sign in and open one of your projects to see milestone progress and upcoming deadlines.</p></div>
          )}
          {/* Kept mounted (just hidden) so tasks are not re-fetched on every tab switch. */}
          {/* [Sprint 5 · M2] US-46 AC2: tasks are for members only (non-members of a Public project are sent to its public page). */}
          {isLive && liveProject && !membershipRole && activeTab === 'Tasks' && (
            <div className="task-empty"><Circle size={20} /><p>Tasks are visible to project members only.</p></div>
          )}
          {(!isLive || membershipRole) && <div hidden={activeTab !== 'Tasks'}>
            <TasksPanel
              projectId={id}
              myRole={taskRole}
              currentUserId={isLive ? user.id : MOCK_USER_ID}
              members={isLive ? (team || []) : MOCK_MEMBERS}
              api={isLive ? taskApi : mockTaskApi}
              addSignal={addTaskSignal}
              onTasksChange={setTaskList}
              onChanged={refreshProgress}
              onNotice={setNotice}
              milestones={milestoneOptions}
              openTaskId={activeTab === 'Tasks' ? openTaskId : ''}
              onCloseTask={() => { if (openTaskId) setActiveTab('Tasks'); }}
            />
          </div>}
          {/* [Sprint 2 final] Project channels (US-16). Members only. */}
          {activeTab === 'Chat' && isLive && membershipRole && (
            <ChatPanel
              projectId={id}
              myRole={membershipRole}
              channelId={openChannelId}
              highlightMessageId={openMessageId}
              onChannelChange={(channelId) => setActiveTab('Chat', { channel: channelId })}
              members={team || []}
              currentUserId={user?.id}
              threadId={openThreadId}
            />
          )}
          {activeTab === 'Chat' && isLive && liveProject && !membershipRole && (
            <div className="task-empty"><Circle size={20} /><p>Project channels are visible to members only.</p></div>
          )}
          {activeTab === 'Chat' && !isLive && (
            <div className="task-empty"><Circle size={20} /><p>Channels are available in real projects. Sign in and open one of your projects to chat with your team.</p></div>
          )}
          {activeTab === 'Milestones' && isLive && (
            <MilestonesPanel projectId={id} myRole={membershipRole} refreshKey={workVersion} onChange={() => setWorkVersion((n) => n + 1)} />
          )}
          {activeTab === 'Milestones' && !isLive && (
            <div className="milestone-list">
              <Milestone title="Project foundation" detail="Repository, auth and project setup" progress={100} tone="green" />
              <Milestone title="Collaboration core" detail="Tasks, messages and team workflow" progress={65} tone="violet" />
              <Milestone title="Public launch" detail="Discovery, profiles and community feed" progress={25} tone="orange" />
            </div>
          )}
          {/* [Sprint 3 · M8] US-35/US-36: project decisions. Members only. */}
          {activeTab === 'Decisions' && isLive && membershipRole && (
            <DecisionsPanel projectId={id} myRole={membershipRole} members={team || []} tasks={taskList} onChange={() => setWorkVersion((n) => n + 1)} highlightId={openDecisionId} />
          )}
          {activeTab === 'Decisions' && isLive && liveProject && !membershipRole && (
            <div className="task-empty"><Circle size={20} /><p>Project decisions are visible to members only.</p></div>
          )}
          {activeTab === 'Decisions' && !isLive && (
            <div className="task-empty"><Circle size={20} /><p>Decisions are available in real projects. Sign in and open one of your projects to record your team's decisions.</p></div>
          )}
          {/* [Sprint 4 · M5] US-37: project files (upload up to 10 MB, list, download). Members only. */}
          {activeTab === 'Files' && isLive && membershipRole && (
            <FilesPanel projectId={id} myRole={membershipRole} onChange={() => setWorkVersion((n) => n + 1)} />
          )}
          {activeTab === 'Files' && isLive && liveProject && !membershipRole && (
            <div className="task-empty"><Circle size={20} /><p>Project files are visible to members only.</p></div>
          )}
          {activeTab === 'Files' && !isLive && (
            <div className="task-empty"><Circle size={20} /><p>Files are available in real projects. Sign in and open one of your projects to upload and download project files.</p></div>
          )}
          {/* [Sprint 4 · M6] US-38: project documentation pages. Members only. */}
          {activeTab === 'Docs' && isLive && membershipRole && (
            <DocsPanel projectId={id} myRole={membershipRole} docId={openDocId} onOpenDoc={(docId) => setActiveTab('Docs', { doc: docId })} />
          )}
          {activeTab === 'Docs' && isLive && liveProject && !membershipRole && (
            <div className="task-empty"><Circle size={20} /><p>Project documentation is visible to members only.</p></div>
          )}
          {activeTab === 'Docs' && !isLive && (
            <div className="task-empty"><Circle size={20} /><p>Documentation pages are available in real projects. Sign in and open one of your projects to write your team's docs.</p></div>
          )}
          {activeTab === 'Activity' && isLive && membershipRole && (
            <ActivityPanel projectId={id} refreshKey={workVersion} />
          )}
          {/* [Sprint 7 · Auth: Queries] Questions from people who are not members yet. Members read them; Owner, Admin and Contributor answer. */}
          {activeTab === 'Queries' && isLive && membershipRole && (
            <QueriesPanel projectId={id} mode="team" highlightId={openQueryId} />
          )}
          {activeTab === 'Queries' && !isLive && (
            <div className="task-empty"><CircleHelp size={20} /><p>Queries are available in real projects. People who are not members can ask your team questions from the project&apos;s public page.</p></div>
          )}
          {activeTab === 'Activity' && isLive && liveProject && !membershipRole && (
            <div className="task-empty"><Circle size={20} /><p>Project activity is visible to members only.</p></div>
          )}
          {activeTab === 'Activity' && !isLive && (
            <div>
              {commitGroups.map((g) => (
                <div className="event" key={g.title}>
                  <span className={`event-icon ${activityIcon[g.color]}`}><GitCommitHorizontal size={15} /></span>
                  <div><b>{g.title}</b><p>{g.text}</p><small>{g.author} · {g.range.toLowerCase()}</small></div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* [UI/UX] The side panels are laid out horizontally in rows instead of one long, narrow column:
            progress and north star full width, then people / invitations & join requests / GitHub & code side by side, then Catch me up + Copilot.
            A column with nothing in it for your role is hidden (:empty), so the others share its space. */}
        <aside className="stack-right project-side">
          <div className="side-row side-overview">
          {/* Project progress and north star sit at the top of the side panels on every tab. */}
          <section className="panel p-progress">
            <div className="panel-head"><div><h2>Project progress</h2><p>{isCompleted && project.completedAt ? `Completed on ${formatCompletedOn(project.completedAt)}.` : 'Keep the work visible and the next step clear.'}</p></div><span className="pill green">{isCompleted ? 'Completed' : project.progress >= 100 ? 'All tasks done' : 'In progress'}</span></div>
            <div className="big-progress">{project.progress}% <small>overall completion</small></div>
            <div className="progress"><i className={color} style={{ width: `${project.progress}%` }} /></div>
            <div className="stats"><div><small>Members</small><b>{memberCount}</b></div><div><small>Open tasks</small><b>{taskList.filter((t) => t.status !== 'Done').length}</b></div><div><small>Status</small><b style={{ fontSize: 13 }}>{project.health}</b></div></div>
          </section>
          <section className="panel north-star">
            <div className="panel-head"><div><div className="eyebrow">PROJECT NORTH STAR</div></div></div>
            <h2>{project.goal}</h2>
            <p>Keep the work visible, the context connected, and the next step clear.</p>
            <div className="about-row" style={{ marginBottom: 0 }}><small>TEAM</small></div>
            <div className="team-row">
              <div className="stack">{shownMembers.map((m, i) => <Avatar key={m + i} initials={m} src={team ? assetUrl(team[i].avatarUrl) : ''} tone={AVATAR_TONES[i % 4]} small />)}</div>
              <button className="link" onClick={() => navigate('/discover')}>Find people <ArrowUpRight size={13} /></button>
            </div>
          </section>
          </div>
          <div className="side-row side-columns">
          <div className="side-col">
          {/* [Sprint 3 · M2] Visitors of a Public project can ask to join (US-47). */}
          {liveProject && !membershipRole && liveProject.visibility === 'Public' && (
            <JoinRequestCard projectId={id} />
          )}
          {liveProject && membershipRole && (
            <TeamPanel key={teamVersion} projectId={id} projectName={liveProject.name} myRole={membershipRole} currentUserId={user.id} onMembers={setTeam} onLeft={() => navigate('/dashboard')} onRoleChange={setMembershipRole} />
          )}
          </div>
          <div className="side-col">
          {/* [Sprint 3 · M1] Owners and Admins invite people and see accepted / declined invitations (US-10, US-11). */}
          {liveProject && canManageMembers(membershipRole) && (
            <InvitationsPanel projectId={id} myRole={membershipRole} />
          )}
          {/* [Sprint 3 · M2] Owners and Admins review join requests (US-12). */}
          {liveProject && canManageMembers(membershipRole) && (
            <JoinRequestsPanel projectId={id} myRole={membershipRole} onApproved={() => setTeamVersion((n) => n + 1)} />
          )}
          </div>
          <div className="side-col">
          {/* [Sprint 4 · M1] US-31: project integration settings. Owner connects GitHub; Admins see the status. */}
          {/* [Sprint 4 · M2] US-32: onChange reloads the project so the header shows the connected repository. */}
          {liveProject && canManageMembers(membershipRole) && (
            <GithubIntegrationPanel projectId={id} onChange={refreshProgress} />
          )}
          {/* [Sprint 7 · M8] D3: real projects show only their connected repository's real numbers and files. */}
          {isLive && membershipRole && (
            <ProjectCodePanel key={`code-${project.repo || 'none'}`} projectId={id} canManage={canManageMembers(membershipRole)} />
          )}
          {/* [Sprint 7 · M8] D3: demo / sample projects keep the sample panel (layout preview only), marked SAMPLE. */}
          {!isLive && <section className="panel">
            <div className="panel-head"><div><div className="eyebrow">DEVELOPMENT</div><h2 className="with-icon" style={{ marginTop: 6 }}><Code2 size={17} /> Code &amp; files</h2></div><span className="ai-chip sample-chip">SAMPLE</span><button className="iconbtn" onClick={() => setNotice('Repository actions are demo-only until GitHub OAuth is configured.')} aria-label="Repository actions"><MoreHorizontal size={17} /></button></div>
            <div className="repo-box"><Github size={19} /><div><b>{repoLabel}</b><small>Repository reference</small></div><span className="pill"><GitBranch size={11} /> main</span></div>
            <div className="repo-stats"><span><GitFork size={13} /> 12 forks</span><span><GitPullRequest size={13} /> 4 open PRs</span><span><GitCommitHorizontal size={13} /> 128 commits</span></div>
            <div>
              {files.map((f) => (
                <button className="file-row" key={f.name} onClick={() => setNotice(`${f.name}: file preview is a placeholder in this visual prototype.`)}>
                  <span className={`file-icon ${f.tone}`}>{f.type === 'folder' ? <Folder size={16} /> : f.type === 'md' ? <FileText size={16} /> : f.type === 'json' ? <FileCode2 size={16} /> : <File size={16} />}</span>
                  <span className="file-copy"><b>{f.name}</b><small>{f.meta}</small></span>
                  <ArrowUpRight size={14} className="file-open" />
                </button>
              ))}
            </div>
            <Btn secondary className="repo-link-btn" onClick={() => setNotice('Connect GitHub OAuth and configure a repository to open live code here.')}>Connect / open repository <ExternalLink size={14} /></Btn>
          </section>}
          </div>
          </div>
          <div className="side-row side-ai">

          {/* [Sprint 6 · M3] US-41: real projects, members of any role, ask the Copilot. */}
          {/* [Sprint 6 · M5] US-44: members catch up on what happened since their previous login. */}
          {isLive && membershipRole && <CatchMeUpPanel projectId={id} />}
          {isLive && membershipRole && <div id="project-copilot"><CopilotPanel projectId={id} /></div>}
          {/* Demo / sample projects keep the sample commit recap (layout preview only). */}
          {!isLive && <section className="panel copilot-panel" id="project-copilot">
            <div className="panel-head"><div><div className="eyebrow">AI PROJECT MEMORY</div><h2 className="with-icon" style={{ marginTop: 6 }}><Sparkles size={17} /> Commit recap</h2></div><span className="ai-chip">DEMO</span></div>
            <div className="ai-summary"><span><Sparkles size={14} /></span><p>Here's the story behind the <strong>last 18 commits</strong> — grouped into the changes that matter.</p></div>
            <div className="commit-list">
              {(showAllCommits ? commitGroups : commitGroups.slice(0, 3)).map((g) => (
                <article className="commit" key={g.title}>
                  <i className={`commit-dot ${g.dot}`} />
                  <div>
                    <span className="range">{g.range}</span>
                    <div className="title-row"><b>{g.title}</b><span>{g.count} commits</span></div>
                    <p>{g.text}</p>
                    <div className="tags">{g.tags.map((t) => <span key={t}>{t}</span>)}</div>
                  </div>
                </article>
              ))}
            </div>
            <Btn secondary className="recap-toggle" onClick={() => setShowAllCommits(!showAllCommits)}>{showAllCommits ? 'Show less' : 'View all 18 commits'} <ChevronDown size={14} className={showAllCommits ? 'rotate' : ''} /></Btn>
            <p className="disclaimer">Sample summary for layout preview. Live summaries require GitHub events and a configured AI provider.</p>
          </section>}
          </div>
        </aside>
      </div>

      {/* [Final fixes] Project settings: edit details (Owner/Admin) and delete the project (Owner). */}
      {isLive && liveProject && canManageMembers(membershipRole) && (
        <ProjectSettingsDialog
          open={settingsOpen}
          projectId={id}
          myRole={membershipRole}
          onClose={() => setSettingsOpen(false)}
          onSaved={(updated) => {
            setSettingsOpen(false);
            if (updated) setLiveProject(toWorkspaceProject(updated, user));
            setWorkVersion((n) => n + 1);
            setNotice('Project settings saved.');
          }}
          onDeleted={() => {
            setSettingsOpen(false);
            navigate('/dashboard', { replace: true, state: { notice: `The project "${project.name}" was deleted.` } });
          }}
        />
      )}
      {notice && <div className="toast" role="status"><CheckCircle2 size={16} />{notice}<button className="task-more" onClick={() => setNotice('')} aria-label="Dismiss"><X size={14} /></button></div>}

    </>
  );
}

// [Solar Ember] Full-width pill tab bar with icons and a sliding indicator. The buttons keep their exact names.
const TAB_ICONS = { Dashboard: LayoutDashboard, Tasks: ListTodo, Chat: MessageCircle, Milestones: MilestoneIcon, Decisions: Scale, Files: Paperclip, Docs: BookOpen, Activity, Queries: CircleHelp }; // [Sprint 7 · Auth: Queries] + Queries
function ProjectTabs({ activeTab, onSelect }) {
  const navRef = useRef(null);
  const [ind, setInd] = useState(null);
  useLayoutEffect(() => {
    const place = () => {
      const nav = navRef.current;
      const btn = nav?.querySelector('button.active');
      if (!nav || !btn) return;
      setInd({ left: btn.offsetLeft, width: btn.offsetWidth });
      if (nav.scrollWidth > nav.clientWidth) btn.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [activeTab]);
  return (
    <nav className="project-tabs" ref={navRef} aria-label="Project sections">
      {ind && <span className="tab-ind" aria-hidden="true" style={{ left: ind.left, width: ind.width }} />}
      {PROJECT_TABS.map((t) => {
        const Icon = TAB_ICONS[t];
        return <button key={t} type="button" className={activeTab === t ? 'active' : ''} aria-pressed={activeTab === t} onClick={() => onSelect(t)}>{Icon && <Icon size={16} aria-hidden="true" />}{t}</button>;
      })}
    </nav>
  );
}

function Milestone({ title, detail, progress, tone: toneName }) {
  return (
    <div className="milestone">
      <div className={`milestone-status ${toneName}`}>{progress === 100 ? <Check size={15} /> : <Circle size={13} />}</div>
      <div className="milestone-copy">
        <div><b>{title}</b><span>{progress}%</span></div>
        <p>{detail}</p>
        <div className={`progress ${toneName}`}><i style={{ width: `${progress}%` }} /></div>
      </div>
    </div>
  );
}
