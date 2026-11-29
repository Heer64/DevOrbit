/*
 * [Testing · white box] Makes the database misbehave for ONE model, so the code paths that only run when
 * MongoDB fails (every route's `catch (error) { return next(error); }`) or when a record vanished between two
 * reads ("User not found." after requireAuth) can be tested. Used by the *.whitebox.test.js files.
 *
 *   const restore = breakDatabase('Task');                    // every Task read/write rejects
 *   const restore = breakDatabase('User', { skip: 1 });       // the 1st User query works (requireAuth), the next ones fail
 *   const restore = breakDatabase('User', { skip: 1, mode: 'missing' }); // ... the next ones find nothing (null)
 *   ...request...
 *   restore();                                                // always restore (use try/finally)
 *
 * It wraps the three places Mongoose talks to MongoDB: Query#exec (find, findOne, findById, exists,
 * countDocuments, updateOne, deleteOne, findByIdAndUpdate ...), Aggregate#exec and Document#save / $save
 * (also used by Model.create). Nothing else in the app is changed, and the wrapping is removed by restore().
 */
import mongoose from 'mongoose';

export const SIMULATED_FAILURE = 'Simulated database failure';

export function breakDatabase(modelName, { skip = 0, mode = 'error' } = {}) {
  let seen = 0;
  const hits = (name) => name === modelName && ++seen > skip;
  const outcome = () => (mode === 'missing' ? Promise.resolve(null) : Promise.reject(new Error(`${SIMULATED_FAILURE} (${modelName})`)));

  const undo = [];
  const wrap = (target, key, nameOf) => {
    if (typeof target[key] !== 'function') return;
    const original = target[key];
    target[key] = function wrapped(...args) {
      return hits(nameOf(this)) ? outcome() : original.apply(this, args);
    };
    undo.push(() => {
      target[key] = original;
    });
  };

  wrap(mongoose.Query.prototype, 'exec', (query) => query?.model?.modelName);
  wrap(mongoose.Aggregate.prototype, 'exec', (aggregate) => aggregate?._model?.modelName);
  // Model.create() saves through $save; documents use save. In Mongoose 8 both are the same function,
  // so wrapping both never counts one save twice.
  wrap(mongoose.Model.prototype, 'save', (doc) => doc?.constructor?.modelName);
  wrap(mongoose.Model.prototype, '$save', (doc) => doc?.constructor?.modelName);

  return () => {
    while (undo.length) undo.pop()();
  };
}

// Runs fn with the database broken for modelName and always restores it afterwards.
export async function withBrokenDatabase(modelName, options, fn) {
  const restore = breakDatabase(modelName, options);
  try {
    return await fn();
  } finally {
    restore();
  }
}
