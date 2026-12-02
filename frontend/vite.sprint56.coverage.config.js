// Isolated frontend coverage for Sprints 5 and 6.
// Reuses existing Vitest tests; does not modify Sprint 1/2/4 coverage config.
// Select with $env:TESTING_SPRINT='5' or '6' in PowerShell.
import baseConfig from './vite.config.js';

const sprintScopes = {
  5: [
    'src/pages/DiscoverPage.jsx',
    'src/pages/PublicProjectPage.jsx',
    'src/pages/FeedPage.jsx',
    'src/pages/UserProfilePage.jsx',
    'src/pages/PortfolioPage.jsx',
    'src/components/FollowButton.jsx',
    'src/components/PortfolioView.jsx',
    'src/components/MyPortfolioPanel.jsx',
    'src/components/PostCard.jsx',
    'src/components/PostComposer.jsx',
    'src/components/PostVotes.jsx',
    'src/components/TrendingFeed.jsx',
    'src/components/PublicProjectFeed.jsx',
    'src/components/PublicShell.jsx',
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
    'src/components/MessageUserButton.jsx',
    'src/components/CopilotPanel.jsx',
    'src/components/CatchMeUpPanel.jsx',
    'src/components/ReportPostDialog.jsx',
    'src/directMessages.js',
    'src/copilotAnswer.js',
    'src/catchUpDisplay.js',
    'src/reports.js',
    'src/platformRoles.js',
  ]
};

const sprint = String(process.env.TESTING_SPRINT || '');
if (!Object.hasOwn(sprintScopes, sprint)) {
  throw new Error('Set TESTING_SPRINT to 5 or 6 to select the frontend coverage scope.');
}

export default {
  ...baseConfig,
  test: {
    ...baseConfig.test,
    coverage: {
      ...baseConfig.test.coverage,
      provider: 'v8',
      include: sprintScopes[sprint],
      reporter: ['text', 'html', 'lcov'],
      reportsDirectory: `./coverage/sprint-${sprint}`,
    },
  },
};
