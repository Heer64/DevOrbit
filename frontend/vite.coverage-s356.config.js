/**
 * DevOrbit — Sprint 3/5/6 frontend coverage, without changing Urvish's
 * established vite.config.js or its Sprint 1/2/4 coverage scopes.
 *
 * From frontend/ (PowerShell):
 *   $env:COVERAGE_SPRINT_S356='3'
 *   npx vitest run --config vite.coverage-s356.config.js --coverage
 *   Remove-Item Env:COVERAGE_SPRINT_S356
 *
 * Repeat for 5 and 6. HTML and LCOV go to coverage/s356-sprint-N.
 */
import { defineConfig } from 'vite';
import baseConfig from './vite.config.js';

const SCOPE = {
  3: [
    'src/components/InvitationsPanel.jsx',
    'src/components/MyInvitations.jsx',
    'src/components/JoinRequestsPanel.jsx',
    'src/components/JoinRequestCard.jsx',
    'src/components/ThreadPanel.jsx',
    'src/components/TaskComments.jsx',
    'src/components/DecisionsPanel.jsx',
    'src/components/NotificationBell.jsx',
    'src/components/ActivityPanel.jsx',
    'src/components/invitationDisplay.js',
    'src/components/celebrate.js',
  ],
  5: [
    'src/pages/DiscoverPage.jsx',
    'src/pages/PublicProjectPage.jsx',
    'src/pages/UserProfilePage.jsx',
    'src/pages/PortfolioPage.jsx',
    'src/pages/FeedPage.jsx',
    'src/components/PrivacySettings.jsx',
    'src/components/MyPortfolioPanel.jsx',
    'src/components/PortfolioView.jsx',
    'src/components/PostComposer.jsx',
    'src/components/PostCard.jsx',
    'src/components/PostVotes.jsx',
    'src/components/FollowButton.jsx',
    'src/components/TrendingFeed.jsx',
    'src/lib/publicLinks.js',
  ],
  6: [
    'src/pages/ForgotPasswordPage.jsx',
    'src/pages/ResetPasswordPage.jsx',
    'src/pages/MessagesPage.jsx',
    'src/pages/ModerationPage.jsx',
    'src/pages/AdminPage.jsx',
    'src/components/DmInbox.jsx',
    'src/components/DmConversation.jsx',
    'src/components/DmUnreadBadge.jsx',
    'src/components/CopilotPanel.jsx',
    'src/components/CatchMeUpPanel.jsx',
    'src/components/ReportPostDialog.jsx',
    'src/components/MessageUserButton.jsx',
  ],
};

const sprint = process.env.COVERAGE_SPRINT_S356;
if (!Object.hasOwn(SCOPE, sprint)) {
  throw new Error('Set COVERAGE_SPRINT_S356 to 3, 5 or 6 before running this config.');
}

export default defineConfig({
  ...baseConfig,
  test: {
    ...baseConfig.test,
    coverage: {
      ...baseConfig.test.coverage,
      include: SCOPE[sprint],
      reportsDirectory: `./coverage/s356-sprint-${sprint}`,
    },
  },
});
