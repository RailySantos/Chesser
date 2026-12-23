// Unified 24x24 outlined pixel-art UI icons and 92x92 Play Chesser mode-card illustrations.
// All icons use explicit dark espresso outlines (#24160E) so they never blend into wood or ivory.

export type PixelIconName =
  | 'swords'
  | 'profile'
  | 'trophy'
  | 'friends'
  | 'scroll'
  | 'gear'
  | 'book'
  | 'board'
  | 'eye'
  | 'sound'
  | 'leaf'
  | 'crown'
  | 'history';

export const PIXEL_ICONS: Record<PixelIconName, string> = {
  swords: `<svg class="px-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h4v2h2v2h2v2h-2v2H8v-2H6V8H4V4zm16 0h-4v2h-2v2h-2v2h2v2h2v-2h2V8h2V4z" fill="#FAF7F1" stroke="#24160E" stroke-width="1.5"/><rect x="5" y="14" width="5" height="3" fill="#B88B4A" stroke="#24160E" stroke-width="1.2"/><rect x="14" y="14" width="5" height="3" fill="#B88B4A" stroke="#24160E" stroke-width="1.2"/><rect x="4" y="17" width="3" height="3" fill="#583A24" stroke="#24160E" stroke-width="1.2"/><rect x="17" y="17" width="3" height="3" fill="#583A24" stroke="#24160E" stroke-width="1.2"/></svg>`,
  profile: `<svg class="px-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="3" width="10" height="9" fill="#FAF7F1" stroke="#24160E" stroke-width="1.6"/><rect x="9" y="6" width="2" height="2" fill="#24160E"/><rect x="13" y="6" width="2" height="2" fill="#24160E"/><rect x="4" y="13" width="16" height="8" fill="#4E734B" stroke="#24160E" stroke-width="1.6"/></svg>`,
  trophy: `<svg class="px-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="3" width="12" height="9" fill="#B88B4A" stroke="#24160E" stroke-width="1.6"/><rect x="3" y="5" width="3" height="5" fill="#E3C790" stroke="#24160E" stroke-width="1.4"/><rect x="18" y="5" width="3" height="5" fill="#E3C790" stroke="#24160E" stroke-width="1.4"/><rect x="10" y="12" width="4" height="5" fill="#8A5D3B" stroke="#24160E" stroke-width="1.4"/><rect x="6" y="17" width="12" height="4" fill="#583A24" stroke="#24160E" stroke-width="1.6"/></svg>`,
  friends: `<svg class="px-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="7" height="7" fill="#FAF7F1" stroke="#24160E" stroke-width="1.5"/><rect x="2" y="12" width="9" height="8" fill="#4E734B" stroke="#24160E" stroke-width="1.5"/><rect x="14" y="4" width="7" height="7" fill="#F2ECE1" stroke="#24160E" stroke-width="1.5"/><rect x="13" y="12" width="9" height="8" fill="#B85242" stroke="#24160E" stroke-width="1.5"/></svg>`,
  scroll: `<svg class="px-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="14" height="16" fill="#FAF7F1" stroke="#24160E" stroke-width="1.6"/><rect x="3" y="3" width="18" height="3" fill="#CBB08E" stroke="#24160E" stroke-width="1.4"/><rect x="3" y="18" width="18" height="3" fill="#CBB08E" stroke="#24160E" stroke-width="1.4"/><rect x="8" y="9" width="8" height="2" fill="#583A24"/><rect x="8" y="13" width="6" height="2" fill="#4E734B"/></svg>`,
  gear: `<svg class="px-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2" width="6" height="20" fill="#CBB08E" stroke="#24160E" stroke-width="1.5"/><rect x="2" y="9" width="20" height="6" fill="#CBB08E" stroke="#24160E" stroke-width="1.5"/><rect x="5" y="5" width="14" height="14" fill="#8A5D3B" stroke="#24160E" stroke-width="1.6"/><rect x="9" y="9" width="6" height="6" fill="#FAF7F1" stroke="#24160E" stroke-width="1.5"/></svg>`,
  book: `<svg class="px-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" fill="#4E734B" stroke="#24160E" stroke-width="1.6"/><rect x="5" y="6" width="14" height="12" fill="#FAF7F1" stroke="#24160E" stroke-width="1.3"/><rect x="11" y="6" width="2" height="12" fill="#583A24"/></svg>`,
  board: `<svg class="px-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" fill="#8A5D3B" stroke="#24160E" stroke-width="1.6"/><rect x="4" y="4" width="8" height="8" fill="#FAF7F1"/><rect x="12" y="12" width="8" height="8" fill="#FAF7F1"/></svg>`,
  eye: `<svg class="px-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="18" height="8" fill="#FAF7F1" stroke="#24160E" stroke-width="1.6"/><rect x="8" y="8" width="8" height="8" fill="#4E734B" stroke="#24160E" stroke-width="1.4"/><rect x="10" y="10" width="4" height="4" fill="#24160E"/></svg>`,
  sound: `<svg class="px-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="9" width="5" height="6" fill="#CBB08E" stroke="#24160E" stroke-width="1.5"/><rect x="8" y="6" width="5" height="12" fill="#8A5D3B" stroke="#24160E" stroke-width="1.5"/><rect x="15" y="8" width="2" height="8" fill="#4E734B"/><rect x="19" y="5" width="2" height="14" fill="#4E734B"/></svg>`,
  leaf: `<svg class="px-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="4" width="10" height="10" fill="#6E9669" stroke="#24160E" stroke-width="1.5"/><rect x="5" y="9" width="10" height="9" fill="#4E734B" stroke="#24160E" stroke-width="1.5"/><rect x="4" y="17" width="4" height="4" fill="#583A24" stroke="#24160E" stroke-width="1.3"/></svg>`,
  crown: `<svg class="px-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17V7l5 4 4-6 4 6 5-4v10H3z" fill="#B88B4A" stroke="#24160E" stroke-width="1.6"/><rect x="3" y="17" width="18" height="4" fill="#8A5D3B" stroke="#24160E" stroke-width="1.5"/></svg>`,
  history: `<svg class="px-svg" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" fill="#FAF7F1" stroke="#24160E" stroke-width="1.6"/><rect x="11" y="7" width="2" height="6" fill="#24160E"/><rect x="11" y="11" width="5" height="2" fill="#4E734B"/><rect x="3" y="3" width="18" height="2" fill="#8A5D3B"/></svg>`,
};

export function pxIcon(name: PixelIconName): string {
  return PIXEL_ICONS[name];
}

export type ModeCardId = 'online' | 'supreme' | 'ai' | 'local';

export const MODE_CARD_ART: Record<ModeCardId, string> = {
  online: `<svg class="px-svg" width="88" height="88" viewBox="0 0 32 32" aria-hidden="true">
    <rect x="2" y="23" width="28" height="6" fill="#4E734B" stroke="#24160E" stroke-width="1.4"/>
    <rect x="6" y="21" width="20" height="3" fill="#739B6D"/>
    <path d="M5 24h9v-3h-2v-4l3-2-1-4-3-2-1-3-2 2-3 4v4h3v5H5z" fill="#FAF7F1" stroke="#24160E" stroke-width="1.5"/>
    <rect x="9" y="11" width="2" height="2" fill="#24160E"/>
    <path d="M27 24h-9v-3h2v-4l-3-2 1-4 3-2 1-3 2 2 3 4v4h-3v5h3z" fill="#3E4352" stroke="#24160E" stroke-width="1.5"/>
    <rect x="21" y="11" width="2" height="2" fill="#FAF7F1"/>
    <rect x="15" y="11" width="2" height="4" fill="#B88B4A"/>
  </svg>`,
  supreme: `<svg class="px-svg" width="88" height="88" viewBox="0 0 32 32" aria-hidden="true">
    <path d="M4 5h24v10l-12 4-12-4z" fill="#B85242" stroke="#24160E" stroke-width="1.4"/>
    <rect x="15" y="4" width="2" height="5" fill="#B88B4A" stroke="#24160E" stroke-width="1"/>
    <rect x="13" y="6" width="6" height="2" fill="#B88B4A"/>
    <rect x="10" y="10" width="12" height="5" fill="#FAF7F1" stroke="#24160E" stroke-width="1.4"/>
    <path d="M10 15h12l2 10H8z" fill="#FAF7F1" stroke="#24160E" stroke-width="1.4"/>
    <rect x="7" y="24" width="18" height="4" fill="#CBB08E" stroke="#24160E" stroke-width="1.4"/>
    <rect x="4" y="18" width="3" height="3" fill="#568FC4" stroke="#24160E" stroke-width="1"/>
    <rect x="25" y="17" width="3" height="3" fill="#568FC4" stroke="#24160E" stroke-width="1"/>
    <rect x="24" y="9" width="2" height="2" fill="#A6D4FA"/>
  </svg>`,
  ai: `<svg class="px-svg" width="88" height="88" viewBox="0 0 32 32" aria-hidden="true">
    <rect x="4" y="8" width="9" height="4" fill="#FAF7F1" stroke="#24160E" stroke-width="1.4"/>
    <rect x="5" y="12" width="7" height="12" fill="#FAF7F1" stroke="#24160E" stroke-width="1.4"/>
    <rect x="3" y="24" width="11" height="4" fill="#CBB08E" stroke="#24160E" stroke-width="1.4"/>
    <rect x="16" y="10" width="12" height="14" fill="#8A5D3B" stroke="#24160E" stroke-width="1.5"/>
    <rect x="17" y="7" width="3" height="3" fill="#583A24" stroke="#24160E" stroke-width="1.2"/>
    <rect x="24" y="7" width="3" height="3" fill="#583A24" stroke="#24160E" stroke-width="1.2"/>
    <rect x="18" y="13" width="3" height="3" fill="#FAF7F1" stroke="#24160E" stroke-width="1"/>
    <rect x="23" y="13" width="3" height="3" fill="#FAF7F1" stroke="#24160E" stroke-width="1"/>
    <rect x="19" y="14" width="1" height="1" fill="#4E734B"/>
    <rect x="24" y="14" width="1" height="1" fill="#4E734B"/>
    <rect x="21" y="17" width="2" height="2" fill="#B88B4A"/>
    <rect x="16" y="24" width="12" height="4" fill="#583A24" stroke="#24160E" stroke-width="1.4"/>
  </svg>`,
  local: `<svg class="px-svg" width="88" height="88" viewBox="0 0 32 32" aria-hidden="true">
    <rect x="2" y="22" width="7" height="6" fill="#F3ECE0" stroke="#24160E" stroke-width="1.2"/>
    <rect x="9" y="22" width="7" height="6" fill="#8A5D3B" stroke="#24160E" stroke-width="1.2"/>
    <rect x="16" y="22" width="7" height="6" fill="#F3ECE0" stroke="#24160E" stroke-width="1.2"/>
    <rect x="23" y="22" width="7" height="6" fill="#8A5D3B" stroke="#24160E" stroke-width="1.2"/>
    <rect x="8" y="5" width="2" height="4" fill="#B88B4A"/>
    <rect x="7" y="6" width="4" height="2" fill="#B88B4A"/>
    <rect x="5" y="10" width="8" height="13" fill="#FAF7F1" stroke="#24160E" stroke-width="1.4"/>
    <rect x="22" y="5" width="2" height="4" fill="#8E96AD"/>
    <rect x="21" y="6" width="4" height="2" fill="#8E96AD"/>
    <rect x="19" y="10" width="8" height="13" fill="#3E4352" stroke="#24160E" stroke-width="1.4"/>
  </svg>`,
};
