import { Component } from "valdi_core/src/Component";

export type IconName =
  | "home"
  | "inbox"
  | "gear"
  | "link"
  | "arrowLeft"
  | "chevronLeft"
  | "chevronRight"
  | "chevronUp"
  | "check"
  | "info"
  | "warning"
  | "close"
  | "sparkle"
  | "plus"
  | "minus"
  | "external"
  | "sunDim"
  | "sunMax"
  | "toggle"
  | "slider"
  | "segmented"
  | "textfield"
  | "tabbar"
  | "pagecontrol"
  | "list"
  | "sheet"
  | "sidebarLeft"
  | "sidebarLeftOpen"
  | "panelRight"
  | "panelRightOpen"
  | "server"
  | "laptop"
  | "terminal"
  | "copy"
  | "grid"
  | "search"
  | "bot"
  | "gauge"
  | "chevronDown"
  | "refresh"
  | "user"
  | "chat"
  | "bell"
  | "puzzle"
  | "key"
  | "lock"
  | "compose"
  | "folder"
  | "pin"
  | "clock"
  | "target"
  | "more"
  | "filter"
  | "edit"
  | "patch"
  | "diffFile"
  | "fork"
  | "archive"
  | "trash"
  | "layers"
  | "login"
  | "logout"
  | "spinner"
  | "keyboard"
  | "mic"
  | "shield"
  | "arrowUp"
  | "arrowDown"
  | "reply"
  | "forward"
  | "download"
  | "share"
  | "users"
  | "hook"
  | "stop"
  | "attachment"
  | "image"
  | "file"
  | "at"
  | "lightning"
  | "lightningOutline"
  | "model"
  | "reset"
  | "cloud"
  | "brandCodex"
  | "brandClaude"
  | "brandCursor"
  | "brandCodebuddy"
  | "brandGemini"
  | "brandPi"
  | "brandOpenCraft"
  | "qrCode";

type Props = {
  name: IconName;
  size?: number;
  color: string;
};

// Shared OpenCraft sidebar/panel toggle contours (20x20 viewBox, matching @opencraft/design-system/sidebar-toggle-glyphs)
const SIDEBAR_TOGGLE_HIDDEN_PATH =
  "M16.835 8.66301C16.835 7.71885 16.8347 7.05065 16.792 6.52824C16.7605 6.14232 16.7073 5.86904 16.6299 5.65227L16.5439 5.45207C16.32 5.01264 15.9796 4.64498 15.5615 4.3886L15.3779 4.28606C15.1308 4.16013 14.8165 4.08006 14.3018 4.03801C13.7794 3.99533 13.1112 3.99504 12.167 3.99504H7.83301C6.88885 3.99504 6.22065 3.99533 5.69824 4.03801C5.31232 4.06954 5.03904 4.12266 4.82227 4.20012L4.62207 4.28606C4.18264 4.50996 3.81498 4.85035 3.55859 5.26848L3.45605 5.45207C3.33013 5.69922 3.25006 6.01354 3.20801 6.52824C3.16533 7.05065 3.16504 7.71885 3.16504 8.66301V11.3271C3.16504 12.2712 3.16533 12.9394 3.20801 13.4618C3.25006 13.9766 3.33013 14.2909 3.45605 14.538L3.55859 14.7216C3.81498 15.1397 4.18266 15.4801 4.62207 15.704L4.82227 15.79C5.03904 15.8674 5.31234 15.9205 5.69824 15.9521C6.22065 15.9947 6.88885 15.995 7.83301 15.995H12.167C13.1112 15.995 13.7794 15.9947 14.3018 15.9521C14.8164 15.91 15.1308 15.8299 15.3779 15.704L15.5615 15.6015C15.9797 15.3451 16.32 14.9774 16.5439 14.538L16.6299 14.3378C16.7074 14.121 16.7605 13.8478 16.792 13.4618C16.8347 12.9394 16.835 12.2712 16.835 11.3271V8.66301ZM5.00195 13.3329V6.66692C5.00195 6.29965 5.29972 6.00188 5.66699 6.00188C6.03412 6.00204 6.33203 6.29975 6.33203 6.66692V13.3329C6.33203 13.7001 6.03412 13.9978 5.66699 13.998C5.29972 13.998 5.00195 13.7002 5.00195 13.3329ZM18.165 11.3271C18.165 12.2493 18.1653 12.9811 18.1172 13.5702C18.0745 14.0924 17.9916 14.5472 17.8125 14.9648L17.7295 15.1415C17.394 15.8 16.8834 16.3511 16.2568 16.7353L15.9814 16.8896C15.5157 17.1268 15.0069 17.2285 14.4102 17.2773C13.821 17.3254 13.0893 17.3251 12.167 17.3251H7.83301C6.91071 17.3251 6.17898 17.3254 5.58984 17.2773C5.06757 17.2346 4.61294 17.1508 4.19531 16.9716L4.01855 16.8896C3.36014 16.5541 2.80898 16.0434 2.4248 15.4169L2.27051 15.1415C2.03328 14.6758 1.93158 14.167 1.88281 13.5702C1.83468 12.9811 1.83496 12.2493 1.83496 11.3271V8.66301C1.83496 7.74072 1.83468 7.00898 1.88281 6.41985C1.93157 5.82309 2.03329 5.31432 2.27051 4.84856L2.4248 4.57317C2.80898 3.94666 3.36012 3.436 4.01855 3.10051L4.19531 3.0175C4.61285 2.83843 5.06771 2.75548 5.58984 2.71281C6.17898 2.66468 6.91071 2.66496 7.83301 2.66496H12.167C13.0893 2.66496 13.821 2.66468 14.4102 2.71281C15.0069 2.76157 15.5157 2.86329 15.9814 3.10051L16.2568 3.25481C16.8833 3.63898 17.394 4.19012 17.7295 4.84856L17.8125 5.02531C17.9916 5.44285 18.0745 5.89771 18.1172 6.41985C18.1653 7.00898 18.165 7.74072 18.165 8.66301V11.3271Z";

const SIDEBAR_TOGGLE_VISIBLE_PATH =
  "M6.83496 3.99992C6.38353 4.00411 6.01421 4.0122 5.69824 4.03801C5.31232 4.06954 5.03904 4.12266 4.82227 4.20012L4.62207 4.28606C4.18264 4.50996 3.81498 4.85035 3.55859 5.26848L3.45605 5.45207C3.33013 5.69922 3.25006 6.01354 3.20801 6.52824C3.16533 7.05065 3.16504 7.71885 3.16504 8.66301V11.3271C3.16504 12.2712 3.16533 12.9394 3.20801 13.4618C3.25006 13.9766 3.33013 14.2909 3.45605 14.538L3.55859 14.7216C3.81498 15.1397 4.18266 15.4801 4.62207 15.704L4.82227 15.79C5.03904 15.8674 5.31234 15.9205 5.69824 15.9521C6.01398 15.9779 6.383 15.986 6.83398 15.9902L6.83496 3.99992ZM18.165 11.3271C18.165 12.2493 18.1653 12.9811 18.1172 13.5702C18.0745 14.0924 17.9916 14.5472 17.8125 14.9648L17.7295 15.1415C17.394 15.8 16.8834 16.3511 16.2568 16.7353L15.9814 16.8896C15.5157 17.1268 15.0069 17.2285 14.4102 17.2773C13.821 17.3254 13.0893 17.3251 12.167 17.3251H7.83301C6.91071 17.3251 6.17898 17.3254 5.58984 17.2773C5.06757 17.2346 4.61294 17.1508 4.19531 16.9716L4.01855 16.8896C3.36014 16.5541 2.80898 16.0434 2.4248 15.4169L2.27051 15.1415C2.03328 14.6758 1.93158 14.167 1.88281 13.5702C1.83468 12.9811 1.83496 12.2493 1.83496 11.3271V8.66301C1.83496 7.74072 1.83468 7.00898 1.88281 6.41985C1.93157 5.82309 2.03329 5.31432 2.27051 4.84856L2.4248 4.57317C2.80898 3.94666 3.36012 3.436 4.01855 3.10051L4.19531 3.0175C4.61285 2.83843 5.06771 2.75548 5.58984 2.71281C6.17898 2.66468 6.91071 2.66496 7.83301 2.66496H12.167C13.0893 2.66496 13.821 2.66468 14.4102 2.71281C15.0069 2.76157 15.5157 2.86329 15.9814 3.10051L16.2568 3.25481C16.8833 3.63898 17.394 4.19012 17.7295 4.84856L17.8125 5.02531C17.9916 5.44285 18.0745 5.89771 18.1172 6.41985C18.1653 7.00898 18.165 7.74072 18.165 8.66301V11.3271ZM8.16406 15.995H12.167C13.1112 15.995 13.7794 15.9947 14.3018 15.9521C14.8164 15.91 15.1308 15.8299 15.3779 15.704L15.5615 15.6015C15.9797 15.3451 16.32 14.9774 16.5439 14.538L16.6299 14.3378C16.7074 14.121 16.7605 13.8478 16.792 13.4618C16.8347 12.9394 16.835 12.2712 16.835 11.3271V8.66301C16.835 7.71885 16.8347 7.05065 16.792 6.52824C16.7605 6.14232 16.7073 5.86904 16.6299 5.65227L16.5439 5.45207C16.32 5.01264 15.9796 4.64498 15.5615 4.3886L15.3779 4.28606C15.1308 4.16013 14.8165 4.08006 14.3018 4.03801C13.7794 3.99533 13.1112 3.99504 12.167 3.99504H8.16406C8.16407 3.99667 8.16504 3.99829 8.16504 3.99992L8.16406 15.995Z";

const customViewBox: Partial<Record<IconName, string>> = {
  sidebarLeft: "0 0 20 20",
  sidebarLeftOpen: "0 0 20 20",
  panelRight: "0 0 20 20",
  panelRightOpen: "0 0 20 20",
  brandOpenCraft: "0 0 64 64",
};

const paths: Record<IconName, string> = {
  home: '<path d="M4.5 10.5 10.3 5.3a2.6 2.6 0 0 1 3.4 0l5.8 5.2v7a2.5 2.5 0 0 1-2.5 2.5h-3v-6h-4v6H7a2.5 2.5 0 0 1-2.5-2.5v-7Z" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  inbox:
    '<rect x="4" y="5" width="16" height="14" rx="2.75" stroke="black" stroke-width="1.75"/><path d="M4.5 7.5 12 13l7.5-5.5" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  gear: '<path d="M8.93 5.58 Q9.21 5.42 9.34 5.01 L9.82 3.54 Q9.95 3.13 10.69 3.13 L13.31 3.13 Q14.05 3.13 14.18 3.54 L14.66 5.01 Q14.79 5.42 15.07 5.58 L16.03 6.13 Q16.30 6.29 16.73 6.20 L18.23 5.88 Q18.66 5.79 19.02 6.43 L20.33 8.70 Q20.70 9.34 20.41 9.66 L19.39 10.81 Q19.10 11.13 19.10 11.44 L19.10 12.56 Q19.10 12.87 19.39 13.19 L20.41 14.34 Q20.70 14.66 20.33 15.30 L19.02 17.57 Q18.66 18.21 18.23 18.12 L16.73 17.80 Q16.30 17.71 16.03 17.87 L15.07 18.42 Q14.79 18.58 14.66 18.99 L14.18 20.46 Q14.05 20.87 13.31 20.87 L10.69 20.87 Q9.95 20.87 9.82 20.46 L9.34 18.99 Q9.21 18.58 8.93 18.42 L7.97 17.87 Q7.70 17.71 7.27 17.80 L5.77 18.12 Q5.34 18.21 4.98 17.57 L3.67 15.30 Q3.30 14.66 3.59 14.34 L4.61 13.19 Q4.90 12.87 4.90 12.56 L4.90 11.44 Q4.90 11.13 4.61 10.81 L3.59 9.66 Q3.30 9.34 3.67 8.70 L4.98 6.43 Q5.34 5.79 5.77 5.88 L7.27 6.20 Q7.70 6.29 7.97 6.13Z" stroke="black" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="3.1" stroke="black" stroke-width="1.5"/>',
  link: '<path d="m9.5 8 2.5-2.5a4.25 4.25 0 0 1 6 6L15.5 14M8.5 10 6 12.5a4.25 4.25 0 0 0 6 6l2.5-2.5M9 15l6-6" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  arrowLeft:
    '<path d="M19.5 12h-15m5-5-5 5 5 5" stroke="black" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  chevronLeft:
    '<path d="m15 6-6 6 6 6" stroke="black" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>',
  chevronRight:
    '<path d="m9 6 6 6-6 6" stroke="black" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>',
  chevronUp:
    '<path d="m6 15 6-6 6 6" stroke="black" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>',
  check:
    '<path d="m5 12 4.5 4.5L19 7" stroke="black" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
  info: '<circle cx="12" cy="12" r="8" stroke="black" stroke-width="1.75"/><path d="M10.5 11H12v5.5m-1.5 0h3" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="7.5" r="0.85" fill="black"/>',
  warning:
    '<path d="m10.2 5-7 12a2.1 2.1 0 0 0 1.8 3h14a2.1 2.1 0 0 0 1.8-3l-7-12a2.1 2.1 0 0 0-3.6 0Z" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 9v4.5" stroke="black" stroke-width="1.75" stroke-linecap="round"/><circle cx="12" cy="17" r="0.85" fill="black"/>',
  close:
    '<path d="m6 6 12 12M6 18 18 6" stroke="black" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>',
  sparkle:
    '<path d="m11 4 2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6ZM19 3.5v4m-2-2h4" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  plus: '<path d="M12 5v14M5 12h14" stroke="black" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
  minus: '<path d="M5 12h14" stroke="black" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
  external:
    '<path d="M10.5 4.5h-3a3 3 0 0 0-3 3v9a3 3 0 0 0 3 3h9a3 3 0 0 0 3-3v-3M13.5 4.5h6v6m0-6L10 14" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  sunDim:
    '<circle cx="12" cy="12" r="3.5" stroke="black" stroke-width="1.7"/><path d="M12 4.5v1.2m0 12.6v1.2M4.5 12h1.2m12.6 0h1.2M6.7 6.7l.8.8m9 9 .8.8m-10.6 0 .8-.8m9-9 .8-.8" stroke="black" stroke-width="1.7" stroke-linecap="round"/>',
  sunMax:
    '<circle cx="12" cy="12" r="4" stroke="black" stroke-width="1.7"/><path d="M12 2.75v2.25m0 14v2.25M2.75 12H5m14 0h2.25M5.45 5.45l1.6 1.6m9.9 9.9 1.6 1.6m-13.1 0 1.6-1.6m9.9-9.9 1.6-1.6" stroke="black" stroke-width="1.7" stroke-linecap="round"/>',
  toggle:
    '<rect x="3.5" y="7" width="17" height="10" rx="5" stroke="black" stroke-width="1.7"/><circle cx="15.5" cy="12" r="2.8" fill="black"/>',
  slider:
    '<path d="M4.5 7.5h3m4 0h8M4.5 16.5h8m4 0h3" stroke="black" stroke-width="1.75" stroke-linecap="round"/><circle cx="9.5" cy="7.5" r="2" stroke="black" stroke-width="1.75"/><circle cx="14.5" cy="16.5" r="2" stroke="black" stroke-width="1.75"/>',
  segmented:
    '<rect x="3.5" y="7" width="17" height="10" rx="4" stroke="black" stroke-width="1.7"/><rect x="5.2" y="8.7" width="7.6" height="6.6" rx="2.5" fill="black"/>',
  textfield:
    '<rect x="3.5" y="6" width="17" height="12" rx="3" stroke="black" stroke-width="1.7"/><path d="M7.5 9.5v5" stroke="black" stroke-width="1.7" stroke-linecap="round"/>',
  tabbar:
    '<rect x="3.5" y="12.5" width="17" height="6.5" rx="3" stroke="black" stroke-width="1.7"/><circle cx="8" cy="15.75" r="1.1" fill="black"/><circle cx="12" cy="15.75" r="1.1" fill="black"/><circle cx="16" cy="15.75" r="1.1" fill="black"/>',
  pagecontrol:
    '<circle cx="6.5" cy="12" r="1.7" fill="black"/><circle cx="12" cy="12" r="1.7" fill="black" opacity="0.4"/><circle cx="17.5" cy="12" r="1.7" fill="black" opacity="0.4"/>',
  list: '<path d="M8.5 6h11M8.5 12h11M8.5 18h11M4.5 6h.1M4.5 12h.1M4.5 18h.1" stroke="black" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  sheet:
    '<rect x="4" y="4.5" width="16" height="15" rx="3" stroke="black" stroke-width="1.75"/><path d="M4 13.5h16" stroke="black" stroke-width="1.75"/>',
  sidebarLeft: `<path d="${SIDEBAR_TOGGLE_HIDDEN_PATH}" fill="black"/>`,
  sidebarLeftOpen: `<path d="${SIDEBAR_TOGGLE_VISIBLE_PATH}" fill="black"/>`,
  panelRight: `<path transform="translate(20 0) scale(-1 1)" d="${SIDEBAR_TOGGLE_HIDDEN_PATH}" fill="black"/>`,
  panelRightOpen: `<path transform="translate(20 0) scale(-1 1)" d="${SIDEBAR_TOGGLE_VISIBLE_PATH}" fill="black"/>`,
  server:
    '<rect x="4.5" y="4.5" width="15" height="6" rx="2" stroke="black" stroke-width="1.75"/><rect x="4.5" y="13.5" width="15" height="6" rx="2" stroke="black" stroke-width="1.75"/><path d="M12 7.5h4m-4 9h4" stroke="black" stroke-width="1.75" stroke-linecap="round"/><circle cx="8" cy="7.5" r="0.8" fill="black"/><circle cx="8" cy="16.5" r="0.8" fill="black"/>',
  laptop:
    '<path d="M5.5 15V6.5A2.5 2.5 0 0 1 8 4h8a2.5 2.5 0 0 1 2.5 2.5V15M4.5 15h15l1 2.5a1.8 1.8 0 0 1-1.7 2.5H5.2a1.8 1.8 0 0 1-1.7-2.5l1-2.5ZM10 17.5h4" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  terminal:
    '<path d="M7.75 4.75h8.5A4.25 4.25 0 0 1 20.5 9v6a4.25 4.25 0 0 1-4.25 4.25h-8.5A4.25 4.25 0 0 1 3.5 15V9a4.25 4.25 0 0 1 4.25-4.25Z" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><path d="m7.8 9.1 3 2.9-3 2.9M13.6 14.9h2.9" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2.75" stroke="black" stroke-width="1.75"/><path d="M15 4H7a3 3 0 0 0-3 3v8" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  grid: '<rect x="4.5" y="4.5" width="6" height="6" rx="1.75" stroke="black" stroke-width="1.75"/><rect x="13.5" y="4.5" width="6" height="6" rx="1.75" stroke="black" stroke-width="1.75"/><rect x="4.5" y="13.5" width="6" height="6" rx="1.75" stroke="black" stroke-width="1.75"/><rect x="13.5" y="13.5" width="6" height="6" rx="1.75" stroke="black" stroke-width="1.75"/>',
  search:
    '<path d="M17.5 10.75a6.75 6.75 0 1 1-13.5 0 6.75 6.75 0 0 1 13.5 0ZM15.5 15.5l5 5" stroke="black" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  bot: '<rect x="4" y="6.5" width="16" height="13" rx="3" stroke="black" stroke-width="1.75"/><path d="M12 3.5v3M9.5 15.5h5" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><circle cx="8.5" cy="11.5" r="0.95" fill="black"/><circle cx="15.5" cy="11.5" r="0.95" fill="black"/>',
  gauge:
    '<path d="M6.2 17.6a7.75 7.75 0 1 1 11.6 0M12 12.75l3.6-3.6" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12.75" r="1.4" fill="black"/>',
  chevronDown:
    '<path d="m6 9 6 6 6-6" stroke="black" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>',
  refresh:
    '<path d="M19 8a8 8 0 0 0-13-2M5 4.5V9h4.5M5 16a8 8 0 0 0 13 2M19 19.5V15h-4.5" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  user: '<circle cx="12" cy="7.5" r="3" stroke="black" stroke-width="1.75"/><path d="M5.5 20v-1a6.5 6.5 0 0 1 13 0v1" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  chat: '<path d="M7.5 18.6 4 20l1.2-4a8 8 0 1 1 2.3 2.6Z" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  bell: '<path d="M7 10a5 5 0 0 1 10 0c0 5 2 5.5 2 7H5c0-1.5 2-2 2-7Zm3 10h4M12 3.5V5" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  puzzle:
    '<rect x="4.5" y="10.5" width="6" height="9" rx="1.75" stroke="black" stroke-width="1.75"/><rect x="4.5" y="4.5" width="6" height="3" rx="1.25" stroke="black" stroke-width="1.75"/><rect x="13.5" y="4.5" width="6" height="9" rx="1.75" stroke="black" stroke-width="1.75"/><rect x="13.5" y="16.5" width="6" height="3" rx="1.25" stroke="black" stroke-width="1.75"/>',
  key: '<circle cx="8" cy="15" r="4.25" stroke="black" stroke-width="1.75"/><path d="M11.1 11.9 19.5 3.5m-2.5 2.5 2.5 2.5M14.5 8.5l2 2" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  lock: '<rect x="5.25" y="10.5" width="13.5" height="9.25" rx="2.75" stroke="black" stroke-width="1.75"/><path d="M8.25 10.5V7.75a3.75 3.75 0 0 1 7.5 0v2.75" stroke="black" stroke-width="1.75" stroke-linecap="round"/>',
  compose:
    '<path d="M11 4H7a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-4M10 11l7-7a2.1 2.1 0 0 1 3 3l-7 7-4 1 1-4Zm5.5-5.5 3 3" stroke="black" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  folder:
    '<path d="M4 7a3 3 0 0 1 3-3h3l2 2.5h5a3 3 0 0 1 3 3V17a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7Z" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  pin: '<path d="M9 4.5h9m-7 0v5l-5 4.5h8.5l.5-4.5 3-5M10 14l-5 6" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  clock:
    '<circle cx="12" cy="12" r="8" stroke="black" stroke-width="1.75"/><path d="M12 7.5V12l3.5 2" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  target:
    '<circle cx="12" cy="12" r="8" stroke="black" stroke-width="1.75"/><circle cx="12" cy="12" r="4" stroke="black" stroke-width="1.65"/><circle cx="12" cy="12" r="1.2" fill="black"/>',
  more: '<circle cx="5.5" cy="12" r="1.5" fill="black"/><circle cx="12" cy="12" r="1.5" fill="black"/><circle cx="18.5" cy="12" r="1.5" fill="black"/>',
  filter: '<path d="M4.5 6.5h15M8 12h8m-5.5 5.5h3" stroke="black" stroke-width="1.8" stroke-linecap="round"/>',
  edit: '<path d="m5.1 18.9 2.15-8.5L14.7 4.6a2.2 2.2 0 0 1 2.85.18l1.67 1.67a2.2 2.2 0 0 1 .18 2.85l-5.8 7.45-8.5 2.15Z" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><path d="m12.55 6.3 5.15 5.15M10.5 13.5l-5.4 5.4" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><circle cx="11.25" cy="12.75" r="1.05" fill="black"/>',
  patch:
    '<path d="m5.1 18.9 2.15-8.5L14.7 4.6a2.2 2.2 0 0 1 2.85.18l1.67 1.67a2.2 2.2 0 0 1 .18 2.85l-5.8 7.45-8.5 2.15Z" stroke="black" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="m12.55 6.3 5.15 5.15M10.5 13.5l-5.4 5.4" stroke="black" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="11.25" cy="12.75" r="1.05" fill="black"/>',
  diffFile:
    '<path d="M13.5 3.5h-6A2.5 2.5 0 0 0 5 6v12a2.5 2.5 0 0 0 2.5 2.5h9A2.5 2.5 0 0 0 19 18V9l-5.5-5.5Z" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><path d="M13.5 3.5v4A1.5 1.5 0 0 0 15 9h4" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><path d="M9.5 12.5h5m-2.5-2.5v5m-2.5 2.5h5" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  fork: '<circle cx="6" cy="5.5" r="2" stroke="black" stroke-width="1.75"/><circle cx="18" cy="5.5" r="2" stroke="black" stroke-width="1.75"/><circle cx="12" cy="18.5" r="2" stroke="black" stroke-width="1.75"/><path d="M6 7.5V9a3 3 0 0 0 3 3h6a3 3 0 0 0 3-3V7.5M12 12v4.5" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  archive:
    '<rect x="4" y="4.5" width="16" height="5" rx="1.5" stroke="black" stroke-width="1.75"/><path d="M5.5 9.5v8a2.5 2.5 0 0 0 2.5 2.5h8a2.5 2.5 0 0 0 2.5-2.5v-8M10 13h4" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  trash:
    '<path d="M4.5 6.5h15M9 6.5V4h6v2.5m-9 0 1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M10 10v6.5M14 10v6.5" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  layers:
    '<path d="m12 4 8.5 4.5L12 13 3.5 8.5 12 4ZM4 13l8 4 8-4M4 17l8 4 8-4" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  login:
    '<path d="M14 4.5h3a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1-2.5 2.5h-3M4.5 12h10M10 7.5l4.5 4.5-4.5 4.5" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  logout:
    '<path d="M10 4.5H7A2.5 2.5 0 0 0 4.5 7v10A2.5 2.5 0 0 0 7 19.5h3M10 12h10m-4.5-4.5L20 12l-4.5 4.5" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  spinner:
    '<circle cx="12" cy="12" r="8" stroke="black" stroke-width="2.1" opacity="0.22"/><path d="M12 4a8 8 0 0 1 8 8" stroke="black" stroke-width="2.1" stroke-linecap="round"/>',
  keyboard:
    '<rect x="3.5" y="5.5" width="17" height="13" rx="2.75" stroke="black" stroke-width="1.75"/><path d="M7 9.5h.1m3.2 0h.1m3.2 0h.1m3.2 0h.1M7 12.5h.1m3.2 0h.1m3.2 0h.1m3.2 0h.1M8 15.5h8" stroke="black" stroke-width="1.85" stroke-linecap="round"/>',
  mic: '<path d="M9 6a3 3 0 0 1 6 0v4.5a3 3 0 0 1-6 0Z" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.5 10.5v.5a5.5 5.5 0 0 0 11 0v-.5M12 16.5V21m-3 0h6" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  shield:
    '<path d="M12 3.5c2 1.4 4.3 2.4 7 3v5c0 4.1-2.5 7.2-7 9.5-4.5-2.3-7-5.4-7-9.5v-5c2.7-.6 5-1.6 7-3Z" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  arrowUp:
    '<path d="M12 19.5v-15m-5 5 5-5 5 5" stroke="black" stroke-width="2.0" stroke-linecap="round" stroke-linejoin="round"/>',
  arrowDown:
    '<path d="M12 4.5v15m-5-5 5 5 5-5" stroke="black" stroke-width="2.0" stroke-linecap="round" stroke-linejoin="round"/>',
  reply:
    '<path d="M8.5 5.5 4.5 9.5l4 4M4.5 9.5H15a5 5 0 0 1 0 10h-3" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  forward:
    '<path d="m15.5 5.5 4 4-4 4M19.5 9.5H9a5 5 0 0 0 0 10h3" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  download:
    '<path d="M12 4v11.5M8 11.5l4 4 4-4M4.5 15v2A2.5 2.5 0 0 0 7 19.5h10a2.5 2.5 0 0 0 2.5-2.5v-2" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  share:
    '<path d="M7 9H5.5v11h13V9H17M12 14V3.5m-3.5 4L12 3.5l3.5 4" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  users:
    '<circle cx="9" cy="7.5" r="2.75" stroke="black" stroke-width="1.75"/><path d="M3.5 20v-1.5a5.5 5.5 0 0 1 11 0V20M16 5a2.8 2.8 0 0 1 0 5.5m2 3.5a5 5 0 0 1 2.5 4.3V20" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  hook:
    '<circle cx="12" cy="5" r="2.5" stroke="black" stroke-width="1.75"/><path d="M12 7.5V16a4.5 4.5 0 0 0 9 0v-2.5l-2 2M12 16a4.5 4.5 0 0 1-9 0v-2.5l2 2" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2.4" fill="black"/>',
  attachment:
    '<path d="m9 13 6.5-6.5a2.5 2.5 0 0 1 3.5 3.5L10.5 18.5a4.5 4.5 0 0 1-6.4-6.4L13 3.2" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  image:
    '<rect x="4" y="4" width="16" height="16" rx="3" stroke="black" stroke-width="1.75"/><path d="M4.5 16.5 9 12l4 4 2.5-2.5 4 4" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><circle cx="15.5" cy="8.5" r="1.25" fill="black"/>',
  file: '<path d="M13.5 3.5h-6A2.5 2.5 0 0 0 5 6v12a2.5 2.5 0 0 0 2.5 2.5h9A2.5 2.5 0 0 0 19 18V9l-5.5-5.5Z" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><path d="M13.5 3.5v4A1.5 1.5 0 0 0 15 9h4" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  at: '<circle cx="11.5" cy="12" r="3.25" stroke="black" stroke-width="1.75"/><path d="M14.75 8.75v5.75a2 2 0 0 0 4 0V12a7.25 7.25 0 1 0-5 6.9" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  lightning:
    '<path d="m13.25 3.5-7.75 9.5h6l-.75 7.5L18.5 11h-6l.75-7.5Z" fill="black" stroke="black" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/>',
  lightningOutline:
    '<path d="m13.25 3.5-7.75 9.5h6l-.75 7.5L18.5 11h-6l.75-7.5Z" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  model:
    '<path d="M10.589 19.944C10.28 20.059 9.954 20.15 9.618 20.21C9.282 20.271 8.935 20.301 8.585 20.298C8.235 20.295 7.881 20.258 7.532 20.186C7.183 20.115 6.838 20.008 6.505 19.868C6.173 19.727 5.853 19.552 5.553 19.345C5.253 19.139 4.974 18.901 4.721 18.637C4.469 18.373 4.243 18.082 4.05 17.77C3.857 17.459 3.696 17.128 3.571 16.784C3.446 16.44 3.356 16.084 3.304 15.723C3.253 15.362 3.238 14.997 3.26 14.635C3.282 14.274 3.34 13.916 3.432 13.57C3.524 13.224 3.65 12.89 3.805 12.573C3.96 12.257 4.144 11.958 4.351 11.683C4.558 11.407 4.787 11.155 5.033 10.928C5.279 10.702 5.541 10.502 5.811 10.329C6.082 10.155 6.361 10.009 6.641 9.889C6.922 9.77 7.204 9.676 7.482 9.605C7.76 9.535 8.033 9.488 8.296 9.46C8.56 9.432 8.814 9.424 9.055 9.429C9.295 9.434 9.524 9.453 9.737 9.481C9.951 9.508 10.15 9.543 10.335 9.581C10.52 9.62 10.691 9.66 10.85 9.698C11.009 9.737 11.156 9.773 11.294 9.802C11.432 9.832 11.562 9.855 11.688 9.87C11.813 9.885 11.935 9.892 12.057 9.889C12.179 9.886 12.302 9.874 12.431 9.854C12.559 9.834 12.694 9.806 12.838 9.773C12.981 9.74 13.135 9.702 13.302 9.662C13.468 9.623 13.648 9.583 13.842 9.547C14.036 9.511 14.244 9.479 14.466 9.458C14.689 9.436 14.925 9.424 15.174 9.428C15.422 9.432 15.683 9.452 15.952 9.492" stroke="black" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M18.733 10.725C18.988 10.935 19.23 11.172 19.45 11.433C19.67 11.694 19.87 11.979 20.042 12.283C20.215 12.588 20.36 12.913 20.472 13.251C20.585 13.589 20.665 13.941 20.709 14.3C20.754 14.658 20.762 15.022 20.733 15.385C20.704 15.748 20.638 16.109 20.536 16.46C20.433 16.811 20.294 17.152 20.121 17.475C19.948 17.798 19.742 18.103 19.506 18.383C19.271 18.663 19.007 18.919 18.72 19.144C18.434 19.369 18.125 19.565 17.801 19.726C17.477 19.888 17.138 20.016 16.792 20.11C16.446 20.203 16.094 20.261 15.742 20.285C15.391 20.309 15.04 20.299 14.698 20.258C14.356 20.217 14.023 20.144 13.704 20.044C13.385 19.944 13.081 19.818 12.795 19.67C12.51 19.523 12.244 19.354 12 19.171C11.756 18.988 11.533 18.79 11.334 18.585C11.134 18.379 10.957 18.166 10.801 17.952C10.645 17.738 10.511 17.522 10.395 17.311C10.279 17.1 10.181 16.893 10.098 16.694C10.015 16.496 9.946 16.305 9.887 16.126C9.827 15.947 9.777 15.778 9.73 15.622C9.684 15.465 9.642 15.32 9.598 15.185C9.555 15.05 9.51 14.926 9.46 14.81C9.41 14.694 9.355 14.586 9.292 14.481C9.228 14.377 9.156 14.276 9.075 14.175C8.993 14.073 8.902 13.971 8.801 13.863C8.7 13.755 8.59 13.641 8.473 13.516C8.356 13.392 8.231 13.256 8.103 13.106C7.975 12.957 7.844 12.792 7.714 12.61C7.584 12.428 7.455 12.229 7.334 12.012C7.214 11.795 7.1 11.559 7 11.306" stroke="black" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.678 8.281C6.732 7.955 6.816 7.628 6.932 7.307C7.048 6.985 7.195 6.67 7.373 6.368C7.551 6.067 7.759 5.779 7.996 5.512C8.232 5.246 8.497 5 8.785 4.783C9.073 4.565 9.385 4.376 9.714 4.219C10.042 4.063 10.388 3.939 10.743 3.853C11.098 3.766 11.463 3.716 11.829 3.705C12.195 3.693 12.563 3.719 12.923 3.783C13.284 3.846 13.637 3.947 13.975 4.083C14.314 4.218 14.637 4.388 14.939 4.588C15.242 4.788 15.522 5.017 15.776 5.27C16.029 5.523 16.256 5.799 16.453 6.091C16.649 6.384 16.816 6.692 16.951 7.009C17.086 7.326 17.19 7.651 17.263 7.977C17.336 8.303 17.379 8.63 17.393 8.951C17.408 9.272 17.395 9.586 17.359 9.889C17.322 10.192 17.262 10.484 17.184 10.76C17.106 11.035 17.011 11.295 16.903 11.537C16.795 11.779 16.676 12.003 16.551 12.21C16.426 12.416 16.295 12.604 16.165 12.775C16.034 12.946 15.904 13.101 15.779 13.242C15.653 13.383 15.532 13.511 15.42 13.63C15.307 13.748 15.203 13.857 15.108 13.962C15.013 14.067 14.928 14.168 14.852 14.269C14.776 14.371 14.71 14.473 14.651 14.58C14.593 14.687 14.542 14.8 14.495 14.921C14.448 15.042 14.405 15.172 14.361 15.314C14.318 15.455 14.274 15.607 14.225 15.771C14.176 15.935 14.121 16.111 14.055 16.296C13.989 16.482 13.913 16.678 13.82 16.882C13.728 17.085 13.62 17.296 13.492 17.509C13.364 17.723 13.217 17.939 13.048 18.151" stroke="black" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>',
  reset:
    '<path d="M5 9a8 8 0 1 1-1 5M5 4.5V9h4.5" stroke="black" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  cloud:
    '<path d="M7 18.5a4.5 4.5 0 0 1-1.2-8.8 6 6 0 0 1 11.6-1.4A5.2 5.2 0 0 1 17 18.5H7Z" stroke="black" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>',
  brandCodex:
    '<path fill="black" fill-rule="evenodd" d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"/>',
  brandClaude:
    '<path fill="black" fill-rule="evenodd" d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"/>',
  brandCursor:
    '<path fill="black" fill-rule="evenodd" d="M22.106 5.68L12.5.135a.998.998 0 00-.998 0L1.893 5.68a.84.84 0 00-.419.726v11.186c0 .3.16.577.42.727l9.607 5.547a.999.999 0 00.998 0l9.608-5.547a.84.84 0 00.42-.727V6.407a.84.84 0 00-.42-.726zm-.603 1.176L12.228 22.92c-.063.108-.228.064-.228-.061V12.34a.59.59 0 00-.295-.51l-9.11-5.26c-.107-.062-.063-.228.062-.228h18.55c.264 0 .428.286.296.514z"/>',
  brandCodebuddy:
    '<path fill="black" fill-rule="evenodd" d="M18.777 1.647c.28-.02.536.114.972.51 1.018.926 2.437 2.828 3.318 4.452l.34.631.482.24.11.06v3.638a5.206 5.206 0 00-5.32-1.23c-.491.166-1.021.471-2.08 1.082l-6.09 3.516c-1.057.61-1.586.916-1.975 1.259a5.208 5.208 0 00-1.493 5.572c.165.49.471 1.02 1.082 2.08l.315.543h-3.26c-.685 0-1.34-.135-1.939-.377-.169-.956-.009-1.789.469-2.335.158-.18.164-.189.13-.493a11.846 11.846 0 01-.057-1.711l.02-.444-.667-1.18C2.1 15.622 1.445 14.078 1.192 12.9c-.133-.647-.125-.934.04-1.146.1-.128.427-.261.822-.334.994-.175 3.162-.017 5.575.41l.25.043.551-.487c.915-.81 1.522-1.264 2.641-1.962 1.167-.73 2.484-1.331 3.967-1.807l.476-.152.261-.688c.937-2.471 1.896-4.293 2.58-4.9.235-.21.25-.22.422-.23z"/><path fill="black" d="M12.139 18.2a1.203 1.203 0 011.642.44l1.296 2.243a1.204 1.204 0 01-2.083 1.203l-1.296-2.243a1.203 1.203 0 01.44-1.644zM18.629 14.452a1.203 1.203 0 011.642.44l1.295 2.244a1.203 1.203 0 11-2.083 1.203l-1.295-2.243a1.203 1.203 0 01.44-1.644z"/>',
  brandGemini:
    '<path fill="black" fill-rule="evenodd" d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z"/>',
  brandPi:
    '<path fill="black" fill-rule="evenodd" d="M1 1h16.5v11H12v5.5H6.5V23H1V1zm5.5 5.5V12H12V6.5H6.5z"/><path fill="black" d="M17.5 12H23v11h-5.5V12z"/>',
  brandOpenCraft:
    '<path d="m23 20-12 12 12 12m18-24 12 12-12 12M36 17l-8 30" stroke="black" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>',
  qrCode:
    '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1.4" stroke="black" stroke-width="1.75"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1.4" stroke="black" stroke-width="1.75"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1.4" stroke="black" stroke-width="1.75"/><rect x="5.9" y="5.9" width="1.7" height="1.7" rx="0.4" fill="black"/><rect x="16.4" y="5.9" width="1.7" height="1.7" rx="0.4" fill="black"/><rect x="5.9" y="16.4" width="1.7" height="1.7" rx="0.4" fill="black"/><path d="M14 14h2.5v2.5H14V14Zm4 0h2.5v2.5H18V14Zm-2 4h4.5v2.5H16V18Zm-2 1.25v1.25" stroke="black" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
};

function buildSvgMarkup(name: IconName): string {
  const vb = customViewBox[name] ?? "0 0 24 24";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" fill="none">${paths[name]}</svg>`;
}

function webSvgUri(name: IconName): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(buildSvgMarkup(name))}`;
}

function nativeSvgUri(name: IconName, size: number, color: string): string {
  const svg = buildSvgMarkup(name);
  return `ocsvg://v1/${name}?size=${size}&color=${encodeURIComponent(color)}&svg=${encodeURIComponent(svg)}`;
}

const isWeb = typeof (globalThis as { document?: unknown }).document !== "undefined";

/** Shared OpenCraft vector icon for Valdi surfaces (Web SVG + Native iOS CoreGraphics SVG). */
export class Icon extends Component<Props> {
  onRender(): void {
    const { name, size = 20, color } = this.viewModel;
    if (isWeb) {
      <image
        src={webSvgUri(name)}
        width={size}
        height={size}
        objectFit="contain"
        tint={color}
        accessibilityNavigation="ignored"
      />;
      return;
    }
    <image
      src={nativeSvgUri(name, size, color)}
      width={size}
      height={size}
      objectFit="contain"
      accessibilityNavigation="ignored"
    />;
  }
}
