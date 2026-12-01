
import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import authRoutes from './routes/auth.js';
import passwordResetRoutes from './routes/passwordReset.js'; // [Sprint 6 · M1] US-04 password reset
import projectRoutes from './routes/projects.js';
import taskRoutes from './routes/tasks.js';
import myTaskRoutes from './routes/myTasks.js';
import milestoneRoutes from './routes/milestones.js';
import { projectActivityRoutes, myActivityRoutes } from './routes/activity.js';
import profileRoutes from './routes/profile.js';
import channelRoutes from './routes/channels.js'; // [Sprint 2 final] US-16
import notificationRoutes from './routes/notifications.js'; // [Sprint 3 · M7 Part 1] US-30
import joinRequestRoutes from './routes/joinRequests.js'; // [Sprint 3 · M2] US-12, US-47
import threadRoutes from './routes/threads.js'; // [Sprint 3] US-17 thread replies
import taskCommentRoutes from './routes/taskComments.js'; // [Sprint 3] US-20 task comments
import { projectInvitationRoutes, myInvitationRoutes } from './routes/invitations.js'; // [Sprint 3 · M1] US-10, US-11
import decisionRoutes from './routes/decisions.js'; // [Sprint 3 · M8] US-35/US-36
import { projectGithubRoutes, githubCallbackRoutes } from './routes/github.js'; // [Sprint 4 · M1] US-31
import { githubRepositoriesRoutes, githubRepositoryRoutes } from './routes/githubRepository.js'; // [Sprint 4 · M2] US-32
import dashboardRoutes from './routes/dashboard.js'; // [Sprint 4 · M7] US-39
import healthRoutes from './routes/health.js'; // [Sprint 4 · M8] US-40
import projectFileRoutes from './routes/projectFiles.js'; // [Sprint 4 · M5] US-37
import docRoutes from './routes/docs.js'; // [Sprint 4 · M6] US-38
import publicProjectRoutes from './routes/publicProjects.js'; // [Sprint 5 · M1] US-45 public Discover (no login)
import { portfolioRoutes, publicPortfolioRoutes } from './routes/portfolio.js'; // [Sprint 5 · M5] US-49 portfolio
import postCommentRoutes from './routes/postComments.js'; // [Sprint 7 · M3] comments and replies on posts
import postRoutes from './routes/posts.js'; // [Sprint 5 · M6] US-50, US-51 public posts
import postVoteRoutes from './routes/postVotes.js'; // [Sprint 5 · M7] US-52 vote on a post
import postReportRoutes from './routes/postReports.js'; // [Sprint 6 · M6] US-55 report a post
import trendingRoutes from './routes/trending.js'; // [Sprint 5 · M8] US-53 trending feed
import followRoutes from './routes/follows.js'; // [Sprint 5 · M8] US-54 follow / unfollow
import directMessageRoutes from './routes/directMessages.js'; // [Sprint 6 · M2] US-19 direct messages
import { githubWebhookRoutes, githubDeliveriesRoutes } from './routes/githubWebhook.js'; // [Sprint 4 · M4] US-34
import copilotRoutes from './routes/copilot.js'; // [Sprint 6 · M3] US-41 Ask the Copilot
import catchUpRoutes from './routes/catchUp.js'; // [Sprint 6 · M5] US-44 Catch Me Up
import adminRoutes from './routes/admin.js'; // [Sprint 6 · M8] US-57, US-58 Platform Admin
import moderationRoutes from './routes/moderation.js'; // [Sprint 6 · M8] moderator-only routes (M7 adds the queue)
import settingsRoutes from './routes/settings.js'; // [Sprint 7 · M5] Settings page: change password
import githubCodeRoutes from './routes/githubCode.js'; // [Sprint 7 · M8] D3 real Code & files
import githubMissedEventsRoutes from './routes/githubMissedEvents.js'; // [Sprint 7 · M8] missed GitHub events
import queryRoutes from './routes/queries.js'; // [Sprint 7 · Auth: Queries] project Queries (non-members ask, members answer)
import { uploadRoot, findAvatar, openAvatar, avatarMimeType } from './lib/avatar.js';
import { trustProxySetting } from './lib/trustProxy.js'; // [Sprint 6 · M1] D1 fix
import { rateLimitKey } from './lib/rateLimitKey.js'; // [Sprint 7 · M8] D5 fix

export function createApp() {
  const app = express();
  const clientOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  const skip = () => process.env.NODE_ENV === 'test';

  app.disable('x-powered-by');
  // [Sprint 6 · M1] D1 fix: behind Render's proxy (TRUST_PROXY=1) req.ip is the real client, so each
  // user gets their own rate-limit bucket. Set before any middleware that reads req.ip (the limiters).
  const trustProxy = trustProxySetting(process.env.TRUST_PROXY);
  if (trustProxy.warning) console.warn(trustProxy.warning);
  app.set('trust proxy', trustProxy.value);
  app.use(cors({ origin: clientOrigins, credentials: true }));
  // [Sprint 4 · M4] US-34: GitHub webhooks need the raw body for the X-Hub-Signature-256 check, so this
  // is mounted before express.json() and the /api rate limiter (it has its own limiter).
  app.use('/api/github/webhook', githubWebhookRoutes);
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  app.use('/api', rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
    skip,
    keyGenerator: rateLimitKey, // [Sprint 7 · M8] D5: same client = same bucket, whatever port X-Forwarded-For shows
  }));

  app.use('/api/auth/login', rateLimit({
    windowMs: 15 * 60_000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    skip,
    keyGenerator: rateLimitKey, // [Sprint 7 · M8] D5: same client = same bucket, whatever port X-Forwarded-For shows
  }));

  app.use('/api/auth/signup', rateLimit({
    windowMs: 60 * 60_000,
    limit: 15,
    standardHeaders: true,
    legacyHeaders: false,
    skip,
    keyGenerator: rateLimitKey, // [Sprint 7 · M8] D5: same client = same bucket, whatever port X-Forwarded-For shows
  }));

  app.use('/uploads', (_req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    next();
  });

  // [Sprint 1 · gaps] Profile photos live in MongoDB GridFS (lib/avatar.js). Same URL as before.
  // Anything not found there falls through to the old uploads folder (photos from before the move).
  app.get('/uploads/avatars/:filename', async (req, res, next) => {
    try {
      const file = await findAvatar(req.params.filename);
      if (!file) return next();
      res.set('Content-Type', file.metadata?.contentType || avatarMimeType(file.filename));
      // Every upload gets a new random name, so a URL never changes content.
      res.set('Cache-Control', 'public, max-age=31536000, immutable');
      const stream = openAvatar(file._id);
      stream.once('error', (error) => {
        if (!res.headersSent) {
          res.removeHeader('Cache-Control');
          res.removeHeader('Content-Type');
          next(error);
        }
        else res.destroy(error);
      });
      return stream.pipe(res);
    } catch (error) {
      return next(error);
    }
  });

  app.use(
    '/uploads',
    express.static(uploadRoot(), {
      index: false,
      dotfiles: 'deny',
    })
  );

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'devorbit-api' });
  });

  app.use('/api/auth', passwordResetRoutes); // [Sprint 6 · M1] US-04: forgot / reset password (no login)
  app.use('/api/auth', authRoutes);
  app.use('/api/projects', projectRoutes);
  // [Sprint 3] US-20. Mounted before the task routes so only comment URLs reach it.
  app.use('/api/projects/:id/tasks/:taskId/comments', taskCommentRoutes);
  app.use('/api/projects/:id/tasks', taskRoutes);
  app.use('/api/tasks', myTaskRoutes);
  app.use('/api/projects/:id/milestones', milestoneRoutes);
  app.use('/api/projects/:id/activity', projectActivityRoutes);
  app.use('/api/activity', myActivityRoutes);
  app.use('/api/profile/users/:username/follow', followRoutes); // [Sprint 5 · M8] US-54 (before /api/profile)
  app.use('/api/profile', profileRoutes);
  // [Sprint 3] US-17. Mounted before the channel routes so only thread URLs reach it.
  app.use('/api/projects/:id/channels/:channelId/messages/:messageId/replies', threadRoutes);
  app.use('/api/projects/:id/channels', channelRoutes); // [Sprint 2 final] US-16
  app.use('/api/notifications', notificationRoutes); // [Sprint 3 · M7 Part 1] US-30
  app.use('/api/projects/:id/join-requests', joinRequestRoutes); // [Sprint 3 · M2] US-12, US-47
  app.use('/api/projects/:id/invitations', projectInvitationRoutes); // [Sprint 3 · M1] US-10
  app.use('/api/invitations', myInvitationRoutes); // [Sprint 3 · M1] US-11
  app.use('/api/projects/:id/decisions', decisionRoutes); // [Sprint 3 · M8] US-35/US-36
  // [Sprint 4 · M2] US-32: choose the repository. Mounted before the M1 routes so only these URLs reach them.
  app.use('/api/projects/:id/github/repositories', githubRepositoriesRoutes);
  app.use('/api/projects/:id/github/repository', githubRepositoryRoutes);
  app.use('/api/projects/:id/github/deliveries', githubDeliveriesRoutes); // [Sprint 4 · M4] US-34 webhook delivery log
  app.use('/api/projects/:id/github/code', githubCodeRoutes); // [Sprint 7 · M8] D3: real repository stats + top-level files (members)
  app.use('/api/projects/:id/github/webhook', githubMissedEventsRoutes); // [Sprint 7 · M8] POST /recheck: missed events (Owner/Admin)
  app.use('/api/projects/:id/github', projectGithubRoutes); // [Sprint 4 · M1] US-31 integration settings
  app.use('/api/github', githubCallbackRoutes); // [Sprint 4 · M1] US-31 OAuth callback from GitHub
  app.use('/api/projects/:id/dashboard', dashboardRoutes); // [Sprint 4 · M7] US-39 project dashboard
  app.use('/api/projects/:id/health', healthRoutes); // [Sprint 4 · M8] US-40 project health
  app.use('/api/projects/:id/files', projectFileRoutes); // [Sprint 4 · M5] US-37 project files (stored in GridFS)
  app.use('/api/projects/:id/docs', docRoutes); // [Sprint 4 · M6] US-38 documentation pages
  app.use('/api/projects/:id/copilot', copilotRoutes); // [Sprint 6 · M3] US-41 Ask the Copilot (members only)
  app.use('/api/projects/:id/catch-up', catchUpRoutes); // [Sprint 6 · M5] US-44 Catch Me Up (members only)
  app.use('/api/projects/:id/queries', queryRoutes); // [Sprint 7 · Auth: Queries] project Queries (login; asker + members only)
  app.use('/api/public/projects', publicProjectRoutes); // [Sprint 5 · M1] US-45 Discover: no login, Public projects only
  app.use('/api/portfolio', portfolioRoutes); // [Sprint 5 · M5] US-49 my portfolio (login)
  app.use('/api/public/portfolio', publicPortfolioRoutes); // [Sprint 5 · M5] US-49 shared portfolio link (no login, read-only)
  // [Sprint 5 · M7] US-52. Mounted before the post routes so only vote URLs reach it.
  app.use('/api/posts/trending', trendingRoutes); // [Sprint 5 · M8] US-53 (before /api/posts, so "trending" is not a post ID)
  app.use('/api/posts/:postId/vote', postVoteRoutes);
  app.use('/api/posts/:postId/comments', postCommentRoutes); // [Sprint 7 · M3] comments + replies (before /api/posts)
  app.use('/api/posts/:postId/report', postReportRoutes); // [Sprint 6 · M6] US-55 (before /api/posts, so only report URLs reach it)
  app.use('/api/posts', postRoutes); // [Sprint 5 · M6] US-50/US-51 public posts (login; only /:postId/image is open)
  app.use('/api/direct-messages', directMessageRoutes); // [Sprint 6 · M2] US-19 direct messages (only the two participants)
  app.use('/api/admin', adminRoutes); // [Sprint 6 · M8] US-57, US-58: Platform Admins only (guard inside the router)
  app.use('/api/moderation', moderationRoutes); // [Sprint 6 · M8] Content Moderators and Platform Admins only
  app.use('/api/settings', settingsRoutes); // [Sprint 7 · M5] change password (old one required, other sessions end)

  app.use((_req, res) => {
    res.status(404).json({ message: 'API endpoint not found.' });
  });

  app.use((error, _req, res, _next) => {
    if (error.name === 'ValidationError') {
      return res.status(400).json({
        message: 'Some fields are invalid.',
        details: Object.values(error.errors).map((item) => item.message),
      });
    }

    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        message: 'Profile photo must be 2 MB or smaller.',
      });
    }

    if (error.name === 'MulterError') {
      return res.status(400).json({
        message: 'Upload a single image in the "avatar" field.',
      });
    }

    if (error.type === 'entity.parse.failed') {
      return res.status(400).json({
        message: 'Request body is not valid JSON.',
      });
    }

    if (error.code === 11000) {
      return res.status(409).json({
        message: 'A record with that value already exists.',
      });
    }

    console.error(error);

    return res.status(error.status || 500).json({
      message: error.status
        ? error.message
        : 'Something went wrong. Please try again.',
    });
  });

  return app;
}
