/** 16×16 line icons for the top toolbar, drawn in currentColor (same stroke style as ActionIcons). */

export type ToolbarIconName =
  | 'project'
  | 'upload'
  | 'select'
  | 'pan'
  | 'wall'
  | 'calibrate'
  | 'undo'
  | 'redo'
  | 'save'
  | 'saved'
  | 'layout2d'
  | 'layoutSplit'
  | 'layout3d'
  | 'viewTop'
  | 'viewIso'
  | 'viewPerspective'
  | 'viewWalk'
  | 'render'
  | 'photoRef'
  | 'aiRender'
  | 'settings';

const PATHS: Record<ToolbarIconName, React.ReactNode> = {
  // a folder
  project: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  // a picture with an arrow going up out of it
  upload: (
    <>
      <path d="M14 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6" />
      <path d="m3 16 5-5 4 4 2-2 4 4" />
      <path d="M19 9V2M16 5l3-3 3 3" />
    </>
  ),
  // a mouse pointer
  select: <path d="M5 3l14 7-6 2-2 6z" />,
  // an open hand
  pan: (
    <>
      <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12" />
      <path d="M11 11.5V4a1.5 1.5 0 0 1 3 0v8" />
      <path d="M14 6.5a1.5 1.5 0 0 1 3 0V13" />
      <path d="M17 9.5a1.5 1.5 0 0 1 3 0V15a7 7 0 0 1-7 7h-1a7 7 0 0 1-5.6-2.8L3.5 16a1.6 1.6 0 0 1 2.5-2L8 16" />
    </>
  ),
  // a brick wall
  wall: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="1" />
      <path d="M3 9.7h18M3 14.3h18M9 5v4.7M15 5v4.7M6 9.7v4.6M12 9.7v4.6M18 9.7v4.6M9 14.3V19M15 14.3V19" />
    </>
  ),
  // a ruler
  calibrate: (
    <>
      <rect x="2" y="8" width="20" height="8" rx="1.5" />
      <path d="M6 8v3M10 8v4M14 8v3M18 8v4" />
    </>
  ),
  undo: (
    <>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </>
  ),
  redo: (
    <>
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
    </>
  ),
  // a floppy disk
  save: (
    <>
      <path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
      <path d="M7 3v5h8V3M7 21v-7h10v7" />
    </>
  ),
  // a tick in a circle
  saved: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
  // a floor plan
  layout2d: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 12h8M11 3v13M15 12h6" />
    </>
  ),
  // two panes side by side
  layoutSplit: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M12 4v16" />
    </>
  ),
  // a cube
  layout3d: (
    <>
      <path d="M12 2 21 7v10l-9 5-9-5V7z" />
      <path d="M3 7l9 5 9-5M12 12v10" />
    </>
  ),
  // looking straight down at a square
  viewTop: (
    <>
      <path d="M12 2v6M9 5l3 3 3-3" />
      <rect x="4" y="11" width="16" height="10" rx="1.5" />
    </>
  ),
  // a box seen from a corner
  viewIso: (
    <>
      <path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z" />
      <path d="M4 7.5 12 12l8-4.5M12 12v9" />
      <path d="M8 5.3 16 9.8" strokeDasharray="1.5 2" />
    </>
  ),
  // lines meeting at a vanishing point
  viewPerspective: (
    <>
      <path d="M2 4l10 8 10-8M2 20l10-8 10 8" />
      <path d="M6 7v10M18 7v10" />
    </>
  ),
  // a walking person
  viewWalk: (
    <>
      <circle cx="13" cy="4" r="2" />
      <path d="m9 21 2.5-6.5L14 17v4" />
      <path d="M7 11l3-3h4l2 4 3 1" />
      <path d="M10 8l1.5 6.5" />
    </>
  ),
  // a sparkle
  render: (
    <>
      <path d="M12 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7z" />
      <path d="M19 15c.25 1.6 1 2.4 2.5 2.6-1.5.2-2.25 1-2.5 2.6-.25-1.6-1-2.4-2.5-2.6 1.5-.2 2.25-1 2.5-2.6z" />
    </>
  ),
  // a photo
  photoRef: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10" r="2" />
      <path d="m3 18 5-5 3 3 3-3 7 7" />
    </>
  ),
  // a gear
  // a photo with a spark: a real-photo render made by AI
  aiRender: (
    <>
      <path d="M13 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="m3 17 5-5 3 3 2-2 4 4" />
      <path d="M18 2c.3 1.9 1.1 2.7 3 3-1.9.3-2.7 1.1-3 3-.3-1.9-1.1-2.7-3-3 1.9-.3 2.7-1.1 3-3z" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </>
  ),
};

export function ToolbarIcon({ name }: { name: ToolbarIconName }) {
  return (
    <svg className="tb-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
