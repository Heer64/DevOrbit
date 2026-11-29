import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// [Testing · Sprints 1, 2, 4] Files whose main purpose belongs to a Sprint 1, 2 or 4 user story.
// `npm run test:coverage` reports line / branch / function / statement coverage for exactly these files;
// `npm run test:coverage:check` also fails if any of the four totals is below 100 %.
// Per sprint (PowerShell): $env:COVERAGE_SPRINT = '2'; npm run test:coverage; Remove-Item Env:COVERAGE_SPRINT
const coverageScopes = {
  1: [
    // Sprint 1: US-01, 02, 03 (sign up, log in, log out), US-05 (profile), US-08 (create project), US-09 (roles)
    'src/pages/LoginPage.jsx',
    'src/pages/SignupPage.jsx',
    'src/components/AuthLayout.jsx',
    'src/context/AuthContext.jsx',
    'src/pages/ProfilePage.jsx',
    'src/components/TeamPanel.jsx',
    'src/roles.js',
    'src/domains.js',
  ],
  2: [
    // Sprint 2: US-16, 18, 63 (channels, @mentions, new channel), US-21, 22, 24, 67 (tasks), US-25, 26 (milestones),
    // US-27, 28 (Kanban), US-71 (personal dashboard)
    'src/components/ChatPanel.jsx',
    'src/components/MentionTextarea.jsx',
    'src/components/MentionText.jsx',
    'src/components/mentions.js',
    'src/components/TasksPanel.jsx',
    'src/components/KanbanBoard.jsx',
    'src/components/kanbanLogic.js',
    'src/components/MilestonesPanel.jsx',
    'src/realtime.js',
    'src/pages/DashboardPage.jsx',
    'src/components/DashboardTasks.jsx',
  ],
  4: [
    // Sprint 4: US-31-34 (GitHub), US-37 (files), US-38 (docs), US-39 (dashboard), US-15, 40 (complete, health)
    'src/components/GithubIntegrationPanel.jsx',
    'src/components/GithubRepositoryPicker.jsx',
    'src/components/GithubWebhookStatus.jsx',
    'src/components/activityDisplay.js',
    'src/components/FilesPanel.jsx',
    'src/components/DocsPanel.jsx',
    'src/components/markdown.jsx',
    'src/components/ProjectDashboard.jsx',
    'src/components/ProjectCompletion.jsx',
    'src/components/ProjectHealth.jsx',
  ],
};
// COVERAGE_SPRINT=1 | 2 | 4 limits the report to one sprint's files (all tests still run); HTML goes to coverage/sprint-N.
const coverageSprint = process.env.COVERAGE_SPRINT || '';
const coverageScope = coverageSprint ? coverageScopes[coverageSprint] || [] : Object.values(coverageScopes).flat();

export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
  // [Pair D] Frontend tests: `npm test` (Vitest + Testing Library in a simulated browser).
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.js',
    include: ['src/**/*.test.{js,jsx}'],
    coverage: {
      provider: 'v8',
      include: coverageScope,
      reporter: ['text', 'html', 'lcov'],
      reportsDirectory: coverageSprint ? `./coverage/sprint-${coverageSprint}` : './coverage',
    },
  },
});
