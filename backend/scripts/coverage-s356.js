/**
 * DevOrbit — supplemental coverage for Sprints 3, 5 and 6.
 * Does not edit the established Sprint 1/2/4 coverage script.
 *
 * From backend/:
 *   node scripts/coverage-s356.js --sprint=3
 *   node scripts/coverage-s356.js --sprint=5
 *   node scripts/coverage-s356.js --sprint=6
 *   node scripts/coverage-s356.js --sprint=3 --check
 *
 * A scope is a set of primarily sprint-owned files. Shared Sprint 1/2/4 files
 * are not counted again because Urvish's dedicated suite already measures them.
 * Coverage is measured across the full project test suite for each file scope.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const SCOPE = {
  3: [
    // Project invitations, join requests, threads and task comments,
    // notifications, activity, due-date rules, decisions.
    'src/routes/invitations.js',
    'src/routes/joinRequests.js',
    'src/routes/threads.js',
    'src/routes/taskComments.js',
    'src/routes/notifications.js',
    'src/routes/activity.js',
    'src/routes/decisions.js',
    'src/lib/activity.js',
    'src/lib/deadlines.js',
    'src/lib/dueDates.js',
    'src/lib/decisions.js',
    'src/lib/notifications.js',
    'src/lib/taskNotifications.js',
    'src/models/Invitation.js',
    'src/models/JoinRequest.js',
    'src/models/TaskComment.js',
    'src/models/Notification.js',
    'src/models/Decision.js',
    'src/models/Activity.js',
  ],
  5: [
    // Discover/public profiles, posts, votes, follows, trending, portfolio.
    'src/routes/publicProjects.js',
    'src/routes/follows.js',
    'src/routes/portfolio.js',
    'src/routes/posts.js',
    'src/routes/postVotes.js',
    'src/routes/trending.js',
    'src/lib/publicDiscovery.js',
    'src/lib/publicProjectPage.js',
    'src/lib/userProfile.js',
    'src/lib/userProfileRules.js',
    'src/lib/skillSearchRules.js',
    'src/lib/portfolio.js',
    'src/lib/portfolioRules.js',
    'src/lib/postRules.js',
    'src/lib/postImages.js',
    'src/lib/postVotes.js',
    'src/lib/voteRules.js',
    'src/lib/voteEngine.js',
    'src/lib/trending.js',
    'src/lib/trendingRules.js',
    'src/lib/trendingRanker.js',
    'src/lib/follows.js',
    'src/lib/followRules.js',
    'src/models/Post.js',
    'src/models/PostVote.js',
    'src/models/PostVoteLog.js',
    'src/models/PostCreateLog.js',
    'src/models/Follow.js',
    'src/models/PortfolioStat.js',
  ],
  6: [
    // Password reset, DMs, Copilot, Catch me up, join outcome notifications, post reports, moderation/admin.
    'src/routes/passwordReset.js',
    'src/routes/directMessages.js',
    'src/routes/copilot.js',
    'src/routes/catchUp.js',
    'src/routes/postReports.js',
    'src/routes/moderation.js',
    'src/routes/admin.js',
    'src/lib/passwordResetRules.js',
    'src/lib/directMessages.js',
    'src/lib/directMessageRules.js',
    'src/lib/copilotRules.js',
    'src/lib/copilotContext.js',
    'src/lib/copilotGrounding.js',
    'src/lib/llmClient.js',
    'src/lib/catchUpRules.js',
    'src/lib/joinRequestNotifications.js',
    'src/lib/postReports.js',
    'src/lib/reportRules.js',
    'src/lib/moderation.js',
    'src/lib/moderationRules.js',
    'src/lib/platformAdmin.js',
    'src/lib/platformRoleRules.js',
    'src/lib/mailer.js',
    'src/models/DirectConversation.js',
    'src/models/DirectMessage.js',
    'src/models/PasswordResetToken.js',
    'src/models/PostReport.js',
    'src/models/ModerationAction.js',
    'src/models/ModerationLock.js',
  ],
};

const sprint = process.argv.find((arg) => arg.startsWith('--sprint='))?.split('=')[1];
if (!Object.hasOwn(SCOPE, sprint)) {
  console.error('Choose a sprint: --sprint=3, --sprint=5 or --sprint=6');
  process.exit(2);
}

const files = SCOPE[sprint];
const missingOnDisk = files.filter((file) => !fs.existsSync(file));
if (missingOnDisk.length) {
  console.error('Listed files missing from disk:', missingOnDisk);
  process.exit(2);
}

fs.mkdirSync('coverage', { recursive: true });
const dest = `coverage/lcov-sprint${sprint}.info`;
const check = process.argv.includes('--check');
console.log(`Sprint ${sprint}: running full backend tests, measuring ${files.length} sprint-owned files`);
const args = [
  '--test',
  '--test-concurrency=2',
  '--experimental-test-coverage',
  ...files.map((file) => `--test-coverage-include=${file}`),
  ...(check ? ['--test-coverage-lines=100', '--test-coverage-branches=100', '--test-coverage-functions=100'] : []),
  '--test-reporter=spec',
  '--test-reporter-destination=stdout',
  '--test-reporter=lcov',
  `--test-reporter-destination=${dest}`,
];
const result = spawnSync(process.execPath, args, { stdio: 'inherit' });

// Prevent overstating coverage if a scoped file never loaded in this run.
if (fs.existsSync(dest)) {
  const sourceLines = fs.readFileSync(dest, 'utf8').split(/\r?\n/)
    .filter((line) => line.startsWith('SF:'))
    .map((line) => line.slice(3).replaceAll('\\', '/'));
  const notMeasured = files.filter((file) => !sourceLines.some((source) =>
    source === file || source.endsWith(`/${file}`) || path.normalize(source) === path.normalize(file)));
  if (notMeasured.length) {
    console.warn('\nNOT MEASURED (do not count as covered):');
    for (const file of notMeasured) console.warn(`  ${file}`);
    console.warn('Add a test that loads these files, or document their scope exclusions.');
  } else {
    console.log(`\nAll ${files.length} scoped files appear in the coverage data.`);
  }
  console.log(`LCOV evidence: backend/${dest}`);
}
process.exit(result.status ?? 1);
