// Sprint 3 frontend-only coverage. Does not modify the existing Sprint 1/2/4 config.
import baseConfig from './vite.config.js';

const sprint3Files = [
  'src/components/ActivityPanel.jsx',       // activity feed
  'src/components/DecisionsPanel.jsx',      // project decisions
  'src/components/InvitationsPanel.jsx',    // invite management
  'src/components/MyInvitations.jsx',       // accept/decline invitations
  'src/components/invitationDisplay.js',    // invitation helpers
  'src/components/JoinRequestCard.jsx',     // public project join requests
  'src/components/JoinRequestsPanel.jsx',   // approve/reject join requests
  'src/components/NotificationBell.jsx',    // notifications
  'src/components/TaskComments.jsx',        // task comments
  'src/components/ThreadPanel.jsx',         // threaded replies
];

export default {
  ...baseConfig,
  test: {
    ...baseConfig.test,
    coverage: {
      ...baseConfig.test.coverage,
      provider: 'v8',
      include: sprint3Files,
      reporter: ['text', 'html', 'lcov'],
      reportsDirectory: './coverage/sprint-3',
    },
  },
};
