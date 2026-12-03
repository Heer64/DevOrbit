import { useEffect, useState } from 'react';
import { Globe2, Lock, Settings, Trash2, X } from 'lucide-react';
import { projectApi } from '../api';
import { PROJECT_DOMAINS } from '../domains';
import { canDeleteProject } from '../roles';

/*
 * [Final fixes] Project settings (the ⚙ button in the project header).
 *
 * Owners and Admins edit the project's name, description, domain, visibility and tags
 * (PATCH /api/projects/:id; the server checks the same limits and answers 403 for other roles).
 * The Owner also gets a "Danger zone" to delete the project (DELETE /api/projects/:id): they must type
 * the project name first, because deleting removes the project and everything in it for every member.
 *
 * Props
 *   open             show the dialog
 *   projectId        real project id
 *   myRole           caller's role in the project
 *   onClose()        close without changes
 *   onSaved(p)       called with the updated project from the API
 *   onDeleted()      called after the project was deleted
 */
export const NAME_MAX = 80;
export const DESCRIPTION_MAX = 2000;
export const TAGS_MAX = 20;
export const TAG_LENGTH_MAX = 40; // same as the Project model (maxlength 40)

const VISIBILITIES = [
  { value: 'Private', label: 'Private', hint: 'Only members can open it', icon: Lock },
  { value: 'Public', label: 'Public', hint: 'Anyone signed in can find it', icon: Globe2 },
];

// "react, node.js , ,React" -> ['react', 'node.js'] (trimmed, blanks and repeats dropped, case-insensitive).
export function parseTags(text) {
  const seen = new Set();
  const tags = [];
  for (const raw of String(text || '').split(',')) {
    const tag = raw.trim();
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    tags.push(tag);
  }
  return tags;
}

// Same limits as the API (routes/projects.js PATCH), checked before sending. Returns '' when valid.
export function validateSettings({ name, description, tags }) {
  const cleanName = String(name || '').trim();
  if (!cleanName) return 'Project name is required.';
  if (cleanName.length > NAME_MAX) return `Project name must be ${NAME_MAX} characters or fewer.`;
  if (String(description || '').length > DESCRIPTION_MAX) return 'Description must be 2,000 characters or fewer.';
  if (tags.length > TAGS_MAX) return `Use at most ${TAGS_MAX} tags.`;
  if (tags.some((tag) => tag.length > TAG_LENGTH_MAX)) return `Each tag must be ${TAG_LENGTH_MAX} characters or fewer.`;
  return '';
}

export default function ProjectSettingsDialog({ open, projectId, myRole, onClose, onSaved, onDeleted }) {
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [original, setOriginal] = useState(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [domain, setDomain] = useState('Other');
  const [visibility, setVisibility] = useState('Private');
  const [tagsText, setTagsText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [deleteError, setDeleteError] = useState('');

  // Load the stored values (not the display defaults the page shows) each time the dialog opens.
  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setLoading(true);
    setLoadError('');
    setError('');
    setConfirmOpen(false);
    setConfirmName('');
    setDeleteError('');
    projectApi.get(projectId)
      .then((result) => {
        if (!active) return;
        const project = result.project || result;
        setOriginal(project);
        setName(project.name || '');
        setDescription(project.description || '');
        setDomain(project.domain || 'Other');
        setVisibility(project.visibility === 'Public' ? 'Public' : 'Private');
        setTagsText(Array.isArray(project.tags) ? project.tags.join(', ') : '');
      })
      .catch((err) => { if (active) setLoadError(err.message || 'Could not load the project settings.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, projectId]);

  const busy = saving || deleting;

  // Escape closes (not while saving or deleting).
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  // An older project may have a domain from before the fixed list; keep it selectable so saving does not fail.
  const domains = PROJECT_DOMAINS.includes(domain) ? PROJECT_DOMAINS : [domain, ...PROJECT_DOMAINS];
  const isOwner = canDeleteProject(myRole);
  const projectName = original?.name || '';
  const nameConfirmed = confirmName.trim() === projectName.trim() && projectName.trim() !== '';

  async function save(e) {
    e.preventDefault();
    const tags = parseTags(tagsText);
    const problem = validateSettings({ name, description, tags });
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError('');
    try {
      const result = await projectApi.update(projectId, { name: name.trim(), description: description.trim(), domain, visibility, tags });
      window.dispatchEvent(new Event('devorbit:projects-updated'));
      onSaved?.(result.project);
    } catch (err) {
      setError(err.message || 'Could not save the project settings.');
    } finally {
      setSaving(false);
    }
  }

  async function deleteProject() {
    setDeleting(true);
    setDeleteError('');
    try {
      await projectApi.remove(projectId, confirmName.trim());
      window.dispatchEvent(new Event('devorbit:projects-updated'));
      onDeleted?.();
    } catch (err) {
      setDeleteError(err.message || 'Could not delete the project.');
      setDeleting(false);
    }
  }

  return (
    <div className="modal-back" onClick={() => { if (!busy) onClose?.(); }}>
      <div className="modal create-modal project-settings" role="dialog" aria-modal="true" aria-labelledby="project-settings-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-top">
          <span className="modal-icon"><Settings size={19} /></span>
          <button type="button" className="iconbtn" aria-label="Close" disabled={busy} onClick={onClose}><X size={17} /></button>
        </div>
        <h2 id="project-settings-title">Project settings</h2>
        <p>Change how this project is described and who can find it. Owners and Admins can edit these details.</p>

        {loading && <p className="tiny-note" role="status">Loading settings…</p>}
        {loadError && <div className="form-error" role="alert">{loadError}</div>}

        {!loading && !loadError && original && (
          <>
            <form onSubmit={save}>
              <label>Project name
                <input className="field-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={NAME_MAX} required />
              </label>
              <label>Description
                <textarea className="field-input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={DESCRIPTION_MAX} />
                <span className="char-count">{description.length}/{DESCRIPTION_MAX}</span>
              </label>
              <label>Domain
                <select className="field-input" value={domain} onChange={(e) => setDomain(e.target.value)}>
                  {domains.map((item) => <option key={item}>{item}</option>)}
                </select>
              </label>
              <div className="field-wrap" role="radiogroup" aria-label="Visibility">
                <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--muted)' }}>Visibility</span>
                <div className="segmented">
                  {VISIBILITIES.map(({ value, label, hint, icon: Icon }) => (
                    <label key={value} className={visibility === value ? 'on' : ''}>
                      <input type="radio" name="project-settings-visibility" value={value} checked={visibility === value} onChange={() => setVisibility(value)} />
                      <Icon size={14} /><span>{label}<small>{hint}</small></span>
                    </label>
                  ))}
                </div>
              </div>
              <label>Tags
                <input className="field-input" value={tagsText} onChange={(e) => setTagsText(e.target.value)} placeholder="e.g. react, node, mongodb" aria-describedby="project-settings-tags-hint" />
                <span className="field-hint" id="project-settings-tags-hint">Separate tags with commas (up to {TAGS_MAX}).</span>
              </label>
              {error && <div className="form-error" role="alert">{error}</div>}
              <div className="modal-actions">
                <button type="button" className="btn secondary" disabled={busy} onClick={onClose}>Cancel</button>
                <button type="submit" className="btn" disabled={busy}>{saving ? 'Saving…' : 'Save changes'}</button>
              </div>
            </form>

            {isOwner && (
              <section className="danger-zone" aria-labelledby="danger-zone-title">
                <h3 id="danger-zone-title">Danger zone</h3>
                {!confirmOpen ? (
                  <div className="danger-row">
                    <p>Delete this project and everything in it for every member. This cannot be undone.</p>
                    <button type="button" className="btn danger" disabled={busy} onClick={() => setConfirmOpen(true)}><Trash2 size={15} /> Delete project</button>
                  </div>
                ) : (
                  <div className="danger-confirm">
                    <p>This permanently deletes <b>{projectName}</b>: its tasks, milestones, chat, decisions, docs, files, activity and GitHub connection. Members lose access at once.</p>
                    <label>Type <b>{projectName}</b> to confirm
                      <input className="field-input" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} autoComplete="off" aria-label="Type the project name to confirm" />
                    </label>
                    {deleteError && <div className="form-error" role="alert">{deleteError}</div>}
                    <div className="modal-actions">
                      <button type="button" className="btn secondary" disabled={deleting} onClick={() => { setConfirmOpen(false); setConfirmName(''); setDeleteError(''); }}>Keep project</button>
                      <button type="button" className="btn danger" disabled={!nameConfirmed || busy} onClick={deleteProject}>{deleting ? 'Deleting…' : 'Delete forever'}</button>
                    </div>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
