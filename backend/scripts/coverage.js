/*
 * [Testing · Sprints 1, 2, 4] White-box code coverage for the Sprint 1, 2 and 4 backend code.
 *
 *   npm run test:coverage          runs every backend test and prints line / branch / function
 *                                  coverage for the files listed below (and writes coverage/lcov.info)
 *   npm run test:coverage -- --sprint=2   the same for ONE sprint's files only (1, 2 or 4), for a per-sprint report
 *   npm run test:coverage:check    the same, but fails (exit code 1) if any of the three totals is
 *                                  below 100 % — this is the proof of the "100 % code coverage" target
 *
 * It uses Node's built-in V8 coverage (node --test --experimental-test-coverage), so nothing extra is
 * installed. Point MONGODB_URI_TEST at a local MongoDB to avoid the in-memory server download.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

// Files whose main purpose belongs to a Sprint 1, 2 or 4 user story.
export const SCOPE = {
  'Sprint 1 (US-01, 02, 03, 05, 08, 09)': [
    'src/routes/auth.js',
    'src/routes/profile.js',
    'src/routes/projects.js',
    'src/middleware/auth.js',
    'src/lib/permissions.js',
    'src/lib/projectAccess.js',
    'src/lib/avatar.js',
    'src/lib/projectSetup.js',
    'src/models/User.js',
    'src/models/Project.js',
    'src/models/Session.js',
  ],
  'Sprint 2 (US-16, 18, 21, 22, 24-28; Revision 2 adds US-63, 67, 71)': [
    'src/routes/channels.js',
    'src/lib/channels.js',
    'src/lib/mentions.js',
    'src/models/Channel.js',
    'src/models/Message.js',
    'src/routes/tasks.js',
    'src/models/Task.js',
    'src/routes/milestones.js',
    'src/models/Milestone.js',
    'src/lib/realtime.js',
    'src/routes/myTasks.js',
  ],
  'Sprint 4 (US-31-34, 37-40, 15)': [
    'src/lib/githubCrypto.js',
    'src/lib/githubOAuth.js',
    'src/lib/githubRepos.js',
    'src/lib/githubConnection.js',
    'src/lib/githubWebhookSetup.js',
    'src/lib/githubWebhooks.js',
    'src/lib/githubEvents.js',
    'src/lib/githubEventGate.js',
    'src/routes/github.js',
    'src/routes/githubRepository.js',
    'src/routes/githubWebhook.js',
    'src/models/GithubConnection.js',
    'src/models/GithubFeedKey.js',
    'src/models/GithubOAuthState.js',
    'src/models/GithubOAuthCancelledState.js',
    'src/models/WebhookDelivery.js',
    'src/lib/projectFiles.js',
    'src/routes/projectFiles.js',
    'src/models/ProjectFile.js',
    'src/lib/docs.js',
    'src/routes/docs.js',
    'src/models/DocPage.js',
    'src/lib/projectDashboard.js',
    'src/lib/dashboardRules.js',
    'src/routes/dashboard.js',
    'src/lib/projectCompletion.js',
    'src/lib/projectHealth.js',
    'src/lib/healthRules.js',
  ],
};

// --sprint=1 | 2 | 4 limits the report to that sprint's files (all tests still run).
const sprintArg = process.argv.find((arg) => arg.startsWith('--sprint='));
const sprint = sprintArg ? sprintArg.slice('--sprint='.length) : '';
const groups = Object.entries(SCOPE).filter(([name]) => !sprint || name.startsWith(`Sprint ${sprint} `));
if (!groups.length) {
  console.error(`Unknown sprint "${sprint}". Use --sprint=1, --sprint=2 or --sprint=4.`);
  process.exit(2);
}
const files = groups.flatMap(([, list]) => list);
console.log(`Coverage report for: ${groups.map(([name]) => name).join(' + ')} (${files.length} files)`);
const missing = files.filter((file) => !fs.existsSync(file));
if (missing.length) {
  console.error(`Coverage scope lists files that do not exist: ${missing.join(', ')}`);
  process.exit(2);
}

fs.mkdirSync('coverage', { recursive: true });
const check = process.argv.includes('--check');
const args = [
  '--test',
  '--test-concurrency=2',
  '--experimental-test-coverage',
  ...files.map((file) => `--test-coverage-include=${file}`),
  ...(check ? ['--test-coverage-lines=100', '--test-coverage-branches=100', '--test-coverage-functions=100'] : []),
  '--test-reporter=spec',
  '--test-reporter-destination=stdout',
  '--test-reporter=lcov',
  `--test-reporter-destination=coverage/${sprint ? `lcov-sprint${sprint}` : 'lcov'}.info`,
];

const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
process.exit(result.status ?? 1);
