import { useEffect } from 'react';
import { useScene } from '../store/sceneStore';
import { isDemoScene } from '../lib/demoScene';
import { useT } from '../i18n';
import { ToolbarIcon } from './ToolbarIcons';

const SEEN_KEY = 'irp:demoNoticeSeen';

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

/**
 * First visit: tells the user the room on screen is a sample project, with a
 * shortcut to start their own. Closing it (or leaving the sample) hides it for good.
 */
export function DemoNotice({ onClose }: { onClose: () => void }) {
  const t = useT();
  const isDemo = useScene((s) => isDemoScene(s.scene));

  const close = () => {
    markSeen();
    onClose();
  };

  // opening or creating another project ends the notice
  useEffect(() => {
    if (!isDemo) close();
  }, [isDemo]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="demo-notice" role="status">
      <span className="demo-notice-icon" aria-hidden="true"><ToolbarIcon name="project" size={18} /></span>
      <div className="demo-notice-text">
        <b>{t('demoNotice.title')}</b>
        <span>{t('demoNotice.body')}</span>
      </div>
      <div className="demo-notice-actions">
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
        <button onClick={close}>{t('demoNotice.ok')}</button>
      </div>
    </div>
  );
}
