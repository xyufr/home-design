import { useEffect } from 'react';
import { useScene } from '../store/sceneStore';
import { isDemoScene } from '../lib/demoScene';
import { useT } from '../i18n';
import { ToolbarIcon } from './ToolbarIcons';

const SEEN_KEY = 'irp:demoNoticeSeen';
const DELETED_KEY = 'irp:deletedProject';

/** has the first-visit "this is a sample project" notice been shown and closed before? */
export function demoNoticeSeen() {
  try {
    return localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return true;
  }
}

function markSeen() {
  try {
    localStorage.setItem(SEEN_KEY, '1');
  } catch {
    /* private mode: the notice just shows again next time */
  }
}

/** remember a deleted project's name across the reload that follows the delete */
export function rememberDeletedProject(name: string, wasOpen: boolean) {
  try {
    sessionStorage.setItem(DELETED_KEY, JSON.stringify({ name, wasOpen }));
  } catch {
    /* no notice then */
  }
}

/** the project deleted just before this load, read once */
export function takeDeletedProject(): DeletedProject | null {
  try {
    const raw = sessionStorage.getItem(DELETED_KEY);
    sessionStorage.removeItem(DELETED_KEY);
    return raw ? (JSON.parse(raw) as DeletedProject) : null;
  } catch {
    return null;
  }
}

/** the project just deleted, and whether it was the one open (so the sample replaced it) */
export type DeletedProject = { name: string; wasOpen: boolean };
export type NoticeInfo = { deleted?: DeletedProject };

/**
 * A card under the toolbar. On a first visit it tells the user the room on
 * screen is a sample project; after a delete it says which project went, and,
 * if the sample opened in its place, that it is a sample.
 */
export function DemoNotice({ info, onClose }: { info: NoticeInfo; onClose: () => void }) {
  const t = useT();
  const demoOpen = useScene((s) => isDemoScene(s.scene));
  const deleted = info.deleted;
  // after deleting another project, the open one stays as it was: no sample talk
  const isDemo = demoOpen && (!deleted || deleted.wasOpen);

  const close = () => {
    if (isDemo) markSeen();
    onClose();
  };

  // opening or creating another project ends the sample notice
  useEffect(() => {
    if (!deleted && !isDemo) {
      markSeen();
      onClose();
    }
  }, [isDemo]); // eslint-disable-line react-hooks/exhaustive-deps

  // a plain "deleted" note fades by itself
  useEffect(() => {
    if (!deleted || isDemo) return;
    const timer = window.setTimeout(onClose, 6000);
    return () => clearTimeout(timer);
  }, [deleted, isDemo, onClose]);

  return (
    <div className={`demo-notice${deleted ? ' deleted' : ''}`} role="status">
      <span className="demo-notice-icon" aria-hidden="true"><ToolbarIcon name={deleted ? 'trash' : 'project'} size={18} /></span>
      <div className="demo-notice-text">
        <b>{deleted ? t('demoNotice.deletedTitle', { name: deleted.name }) : t('demoNotice.title')}</b>
        <span>{deleted ? (isDemo ? t('demoNotice.deletedDemo') : t('demoNotice.deletedBody')) : t('demoNotice.body')}</span>
      </div>
      <div className="demo-notice-actions">
        {isDemo && (
          <button
            className="primary"
            onClick={() => {
              close();
              window.dispatchEvent(new Event('irp:new-project'));
            }}
          >
            <ToolbarIcon name="plus" size={14} />
            {t('demoNotice.new')}
          </button>
        )}
        <button onClick={close}>{t('demoNotice.ok')}</button>
      </div>
    </div>
  );
}
