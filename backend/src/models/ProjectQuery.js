import mongoose from 'mongoose';
import { QUERY_BODY_MAX, QUERY_MAX_REPLIES, QUERY_STATUSES } from '../lib/queryRules.js';

/*
 * [Sprint 7 · Auth: Queries] Project Queries: a question about a Public project from someone who is not a
 * member yet, answered by the project's members. Separate from project channels / chat (US-16) and
 * from direct messages (US-19): one row is one question with its replies, and it has a status
 * (open / answered).
 *
 * Who sees a query (lib/queryRules.js): the person who asked it, and every member of the project.
 * Nobody else, so it is not a public Q&A board.
 *
 * Replies live inside the query (at most QUERY_MAX_REPLIES), because a query is a short exchange
 * and is always read as a whole. fromTeam says whether a project member wrote the reply (true) or
 * the person who asked (false, a follow-up).
 */
const replySchema = new mongoose.Schema(
  {
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    body: { type: String, required: true, trim: true, minlength: 1, maxlength: QUERY_BODY_MAX },
    fromTeam: { type: Boolean, default: false },
    createdAt: { type: Date, required: true, default: Date.now },
  },
  { _id: true }
);

const projectQuerySchema = new mongoose.Schema(
  {
    project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    body: { type: String, required: true, trim: true, minlength: 1, maxlength: QUERY_BODY_MAX },
    status: { type: String, enum: QUERY_STATUSES, default: 'open' },
    answeredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    answeredAt: { type: Date, default: null },
    replies: {
      type: [replySchema],
      default: [],
      validate: [(list) => list.length <= QUERY_MAX_REPLIES, `A query can have at most ${QUERY_MAX_REPLIES} replies.`],
    },
    // Last question or reply, so the busiest queries come first.
    lastActivityAt: { type: Date, required: true, default: Date.now },
  },
  { timestamps: true }
);

// Members read a project's queries newest activity first; an asker reads their own.
projectQuerySchema.index({ project: 1, lastActivityAt: -1, _id: -1 });
projectQuerySchema.index({ project: 1, author: 1, lastActivityAt: -1 });
// Rate limits count one person's recent queries.
projectQuerySchema.index({ author: 1, createdAt: -1 });

export default mongoose.model('ProjectQuery', projectQuerySchema);
