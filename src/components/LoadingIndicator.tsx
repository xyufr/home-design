/**
 * Shared animated loading primitives:
 * - LoadingSpinner: compact dual-arc spinner for inline status pills & overlays
 * - LoadingScreen: full-screen or stage-overlay card with dual orbital spinner,
 *   optional header bar with instant Back/Close button, message & shimmer/determinate progress bar
 */
export function LoadingSpinner({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <span
      className={`ui-spinner${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
      role="status"
      aria-hidden="true"
    />
  );
}

export interface LoadingScreenProps {
  /** Header bar title (rendered when `title` or `onBack` is provided) */
  title?: string;
  /** Primary status text under the orbital loader */
  message: string;
  /** Optional subtle secondary note */
  hint?: string;
  /** 0..1 determinate progress, or null/undefined for smooth indeterminate shimmer */
  progress?: number | null;
  /** Optional instant back/close action shown in the top bar */
  onBack?: () => void;
  backLabel?: string;
  /** Render as a frosted translucent overlay covering its positioned parent */
  overlay?: boolean;
  /** Extra root class names (e.g. "studio dark" or "refstudio") */
  className?: string;
}

export function LoadingScreen({
  title,
  message,
  hint,
  progress,
  onBack,
  backLabel,
  overlay = false,
  className = '',
}: LoadingScreenProps) {
  const hasProgress = typeof progress === 'number' && Number.isFinite(progress) && progress > 0;
  const pct = hasProgress ? Math.max(0, Math.min(100, Math.round(progress * 100))) : null;

  return (
    <div className={`${overlay ? 'ui-loading-overlay' : 'ui-loading-page'}${className ? ` ${className}` : ''}`}>
      {!overlay && (title || onBack) && (
        <header className="studio-bar">
          {title && <strong>{title}</strong>}
          <div className="spacer" />
          {onBack && backLabel && (
            <button type="button" onClick={onBack}>
              {backLabel}
            </button>
          )}
        </header>
      )}
      <div className="ui-loading-stage">
        <div className="ui-loading-card" role="status" aria-live="polite">
          <div className="ui-orbital" aria-hidden="true">
            <span className="ui-orbital-outer" />
            <span className="ui-orbital-inner" />
            <span className="ui-orbital-core" />
          </div>
          <div className="ui-loading-msg">
            <span>{message}</span>
            {pct !== null && <span className="mono ui-loading-pct">{pct}%</span>}
          </div>
          {hint && <div className="ui-loading-hint">{hint}</div>}
          <div className="ui-loading-bar">
            {pct !== null ? (
              <div className="ui-loading-bar-fill" style={{ width: `${pct}%` }} />
            ) : (
              <div className="ui-loading-bar-shimmer" />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
