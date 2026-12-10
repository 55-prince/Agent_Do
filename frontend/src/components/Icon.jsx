const paths = {
  chat: <><path d="M4 5h16v12H8l-4 3V5Z" /><path d="M8 9h8M8 13h5" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  agents: <><circle cx="12" cy="8" r="3" /><path d="M5 20a7 7 0 0 1 14 0M4 7l1-2M19 5l1 2" /></>,
  documents: <><path d="M6 3h9l4 4v14H6V3Z" /><path d="M15 3v5h4M9 12h7M9 16h7" /></>,
  gmail: <><path d="M3 6v12h18V6l-9 7L3 6Z" /><path d="M3 6l9 7 9-7" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4M17 3v4M3 10h18M8 14h3M8 17h3" /></>,
  workflow: <><rect x="2" y="3" width="7" height="6" rx="1" /><rect x="15" y="15" width="7" height="6" rx="1" /><path d="M9 6h5a4 4 0 0 1 4 4v5M15 12l3 3 3-3" /></>,
  arrow: <><path d="M5 12h14M13 6l6 6-6 6" /></>,
  send: <><path d="m3 11 17-8-6 18-3-8-8-2Z" /><path d="m11 13 9-10" /></>,
  stop: <rect x="5" y="5" width="14" height="14" rx="2" />,
  account: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="M5 5l14 14M19 5 5 19" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  upload: <><path d="M12 16V3m-4 4 4-4 4 4" /><path d="M4 16v4h16v-4" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></>,
  edit: <><path d="m4 16 12-12 4 4-12 12-5 1 1-5Z" /><path d="m14 6 4 4" /></>,
  trash: <><path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6" /></>,
  external: <><path d="M12 4h8v8M20 4l-9 9" /><path d="M19 14v6H4V5h6" /></>,
  check: <path d="m4 12 5 5L20 6" />,
  more: <><circle cx="12" cy="5" r="1.6" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /><circle cx="12" cy="19" r="1.6" fill="currentColor" stroke="none" /></>,
  refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5 9a8 8 0 0 1 14-2l1 5M4 12l1 5a8 8 0 0 0 14-2" /></>,
};

// Draw a consistent outline icon without loading an icon library.
export default function Icon({ name, size = 20, className = '' }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"
    strokeLinejoin="round" className={className}>{paths[name] ?? paths.chat}</svg>;
}
