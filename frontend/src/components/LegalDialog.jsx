import { useEffect } from 'react';
import { FileText, ShieldCheck, X } from 'lucide-react';

/*
 * [Final fixes] Short Terms of use and Privacy policy, opened from the links under the sign-in and
 * sign-up forms (AuthLayout). Before, those links pointed to #terms / #privacy and went nowhere.
 * The text describes what DevOrbit really does with data (see the backend: bcrypt passwords,
 * encrypted GitHub tokens, the AI Copilot only reading the asking member's project records).
 *
 *   <LegalDialog page="terms" | "privacy" | null onClose={...} />
 */
export const LEGAL_PAGES = {
  terms: {
    title: 'Terms of use',
    icon: FileText,
    updated: 'December 2026',
    sections: [
      ['About DevOrbit', 'DevOrbit is a student course project (IT314) for planning and building software projects together. It is provided as is, without any guarantee that it will always be available or free of errors.'],
      ['Your account', 'Use your real name and an email address you can reach. Keep your password private; you are responsible for what is done with your account. You can change your password in Settings.'],
      ['Your content', 'You own what you post: projects, tasks, messages, files, docs and public posts. You allow DevOrbit to store and show it to the people who are allowed to see it (for example, the members of a project, or everyone for a public post).'],
      ['Acceptable use', 'Do not post anything illegal, hateful, harassing or spam, and do not upload files you have no right to share. Public posts can be reported; moderators may remove them, warn the author, or suspend accounts.'],
      ['Projects', 'Project Owners and Admins manage members and settings. The Owner can delete a project; this permanently removes everything in it for all members.'],
      ['AI Copilot', 'AI answers and summaries are generated from project records and can be wrong. Check anything important before you rely on it.'],
    ],
  },
  privacy: {
    title: 'Privacy policy',
    icon: ShieldCheck,
    updated: 'December 2026',
    sections: [
      ['What we store', 'Your name, username, email, profile details (bio, skills, photo) and the content you create in DevOrbit. Your password is stored only as a secure hash, never as plain text.'],
      ['Who can see it', 'Private projects are visible only to their members. Public projects, public posts and your public profile can be seen by other signed-in users. Privacy switches in Settings control whether your profile can be found and whether your portfolio is public.'],
      ['GitHub', 'If a project Owner connects GitHub, the access token is stored encrypted and is never sent to the browser. Commits, issues and pull requests of the connected repository appear in the project feed. Disconnecting stops new events.'],
      ['AI Copilot', 'When a member asks the Copilot or uses Catch Me Up, only that project\'s records that the member is allowed to see are sent to the AI provider to write the answer. The Copilot cannot change anything.'],
      ['Email', 'Your email is used to sign in and to send password reset links. It is not sold or shared for advertising.'],
      ['Your choices', 'You can edit your profile, change privacy settings, leave projects, and delete your own posts and messages. Ask the team to remove your account and data.'],
    ],
  },
};

export default function LegalDialog({ page, onClose }) {
  const content = LEGAL_PAGES[page];

  useEffect(() => {
    if (!content) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [content, onClose]);

  if (!content) return null;
  const Icon = content.icon;

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal legal-dialog" role="dialog" aria-modal="true" aria-labelledby="legal-dialog-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-top">
          <span className="modal-icon"><Icon size={19} /></span>
          <button type="button" className="iconbtn" aria-label="Close" onClick={onClose}><X size={17} /></button>
        </div>
        <h2 id="legal-dialog-title">{content.title}</h2>
        <p className="legal-updated">Last updated {content.updated}</p>
        <div className="legal-body">
          {content.sections.map(([heading, text]) => (
            <section key={heading}>
              <h3>{heading}</h3>
              <p>{text}</p>
            </section>
          ))}
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Got it</button>
        </div>
      </div>
    </div>
  );
}
