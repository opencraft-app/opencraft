import { darkColors, lightColors, setValdiThemeColors, type ColorTokens } from "./tokens";

export type NativeThemeId =
  | "porcelain"
  | "see"
  | "longing"
  | "frost"
  | "lavender"
  | "neutral"
  | "mist"
  | "canvas"
  | "graphite";

export interface NativeThemePreviewSwatch {
  readonly sidebarBg: string;
  readonly sidebarGradient?: string;
  readonly headerBg: string;
  readonly canvasBg: string;
  readonly canvasGradient?: string;
  readonly pillBg: string;
  readonly previewBorder: string;
}

export interface NativeShellMaterial {
  readonly windowGradient: string;
  readonly ambientGlow?: string;
  readonly sidebarTint: string;
  readonly translucentSidebar: boolean;
  readonly stageGradient: string;
  readonly stageCornerRadius: number;
  readonly stageShadow: string;
  readonly stageBorderColor: string;
}

export interface NativeThemeSpec {
  readonly id: NativeThemeId;
  readonly light: ColorTokens;
  readonly dark: ColorTokens;
  readonly sidebarLight: string;
  readonly sidebarDark: string;
  readonly shellLight: NativeShellMaterial;
  readonly shellDark: NativeShellMaterial;
  readonly previewLight: NativeThemePreviewSwatch;
  readonly previewDark: NativeThemePreviewSwatch;
}

export const NATIVE_THEME_SPECS: readonly NativeThemeSpec[] = [
  {
    id: "porcelain",
    light: { ...lightColors },
    dark: { ...darkColors },
    sidebarLight: "#f4f4f5",
    sidebarDark: "#19191b",
    shellLight: {
      windowGradient: "linear-gradient(315deg, #fbfbfc 0%, #f3f4f6 52%, #ebedf1 100%)",
      ambientGlow: "radial-gradient(rgba(255, 255, 255, 0.88) 0%, rgba(255, 255, 255, 0) 100%)",
      sidebarTint: "rgba(244, 245, 247, 0.76)",
      translucentSidebar: true,
      stageGradient: "linear-gradient(#ffffff 0%, #fcfcfd 65%, #f9fafb 100%)",
      stageCornerRadius: 16,
      stageShadow: "-5 0 22 rgba(15, 23, 42, 0.09)",
      stageBorderColor: "rgba(15, 23, 42, 0.075)",
    },
    shellDark: {
      windowGradient: "linear-gradient(315deg, #212226 0%, #171719 54%, #121214 100%)",
      ambientGlow: "radial-gradient(rgba(255, 255, 255, 0.065) 0%, rgba(255, 255, 255, 0) 100%)",
      sidebarTint: "rgba(24, 24, 26, 0.76)",
      translucentSidebar: true,
      stageGradient: "linear-gradient(#222225 0%, #1d1d20 68%, #19191c 100%)",
      stageCornerRadius: 16,
      stageShadow: "-8 0 28 rgba(0, 0, 0, 0.50)",
      stageBorderColor: "rgba(255, 255, 255, 0.095)",
    },
    previewLight: {
      sidebarBg: "#f2f3f5",
      sidebarGradient: "linear-gradient(#f8f8fa 0%, #eceef2 100%)",
      headerBg: "#ffffff",
      canvasBg: "#ffffff",
      canvasGradient: "linear-gradient(#ffffff 0%, #f9fafb 100%)",
      pillBg: "#006acb",
      previewBorder: "rgba(48, 48, 48, 0.10)",
    },
    previewDark: {
      sidebarBg: "#18181a",
      sidebarGradient: "linear-gradient(#222327 0%, #151518 100%)",
      headerBg: "#242427",
      canvasBg: "#1e1e21",
      canvasGradient: "linear-gradient(#232326 0%, #1a1a1d 100%)",
      pillBg: "#70b2f2",
      previewBorder: "rgba(237, 237, 237, 0.12)",
    },
  },
  {
    id: "see",
    light: {
      ...lightColors,
      canvas: "#dce5ed",
      surface: "rgba(250, 251, 252, 0.94)",
      recessed: "#eef1f4",
      ink: "#263640",
      muted: "rgba(38, 54, 64, 0.68)",
      border: "rgba(38, 54, 64, 0.09)",
      accent: "#3d6a87",
      accentSoft: "#deebf4",
      toggleOn: "#3d6a87",
      glassTint: "rgba(246, 249, 252, 0.78)",
    },
    dark: {
      ...darkColors,
      canvas: "#182330",
      surface: "rgba(36, 46, 58, 0.92)",
      recessed: "#2c3644",
      ink: "#edf1f3",
      muted: "rgba(237, 241, 243, 0.70)",
      border: "rgba(237, 241, 243, 0.10)",
      accent: "#9fc6de",
      accentSoft: "#263a4c",
      toggleOn: "#8fbcd8",
      glassTint: "rgba(32, 42, 54, 0.76)",
    },
    sidebarLight: "#d8e5ef",
    sidebarDark: "#1b2836",
    shellLight: {
      windowGradient: "linear-gradient(#adcee9 0%, #d3e1ee 48%, #e8e8ee 74%, #f8dfc2 100%)",
      ambientGlow: "radial-gradient(rgba(255, 255, 255, 0.55) 0%, rgba(255, 255, 255, 0) 100%)",
      sidebarTint: "rgba(241, 247, 251, 0.34)",
      translucentSidebar: true,
      stageGradient: "linear-gradient(rgba(252, 253, 254, 0.95) 0%, rgba(247, 249, 251, 0.93) 65%, rgba(251, 246, 239, 0.92) 100%)",
      stageCornerRadius: 16,
      stageShadow: "-6 0 24 rgba(24, 48, 72, 0.12)",
      stageBorderColor: "rgba(28, 52, 74, 0.085)",
    },
    shellDark: {
      windowGradient: "linear-gradient(#18334b 0%, #232f43 48%, #34313e 74%, #49382f 100%)",
      ambientGlow: "radial-gradient(rgba(163, 201, 223, 0.14) 0%, rgba(163, 201, 223, 0) 100%)",
      sidebarTint: "rgba(26, 36, 48, 0.38)",
      translucentSidebar: true,
      stageGradient: "linear-gradient(rgba(34, 44, 56, 0.94) 0%, rgba(36, 43, 54, 0.93) 68%, rgba(44, 40, 44, 0.93) 100%)",
      stageCornerRadius: 16,
      stageShadow: "-8 0 28 rgba(0, 0, 0, 0.52)",
      stageBorderColor: "rgba(255, 255, 255, 0.11)",
    },
    previewLight: {
      sidebarBg: "#c4dbed",
      sidebarGradient: "linear-gradient(#b3d2eb 0%, #d8e3ee 55%, #f5dfc5 100%)",
      headerBg: "#f6f8fa",
      canvasBg: "#f8f9fa",
      canvasGradient: "linear-gradient(#f9fbfd 0%, #faf6f0 100%)",
      pillBg: "#3d6a87",
      previewBorder: "rgba(38, 54, 64, 0.12)",
    },
    previewDark: {
      sidebarBg: "#1d3146",
      sidebarGradient: "linear-gradient(#18334b 0%, #2b3041 55%, #49382f 100%)",
      headerBg: "#25303d",
      canvasBg: "#222a34",
      canvasGradient: "linear-gradient(#24303e 0%, #2c282c 100%)",
      pillBg: "#9fc6de",
      previewBorder: "rgba(237, 241, 243, 0.14)",
    },
  },
  {
    id: "longing",
    light: {
      ...lightColors,
      canvas: "#e5f0ff",
      surface: "#f9fbff",
      recessed: "#ecf4ff",
      ink: "#182c43",
      muted: "rgba(24, 44, 67, 0.68)",
      border: "rgba(24, 44, 67, 0.085)",
      accent: "#2279d5",
      accentSoft: "#dcecff",
      toggleOn: "#2279d5",
      glassTint: "rgba(244, 249, 255, 0.80)",
    },
    dark: {
      ...darkColors,
      canvas: "#0c192c",
      surface: "#14243b",
      recessed: "#1c304b",
      ink: "#edf5ff",
      muted: "rgba(237, 245, 255, 0.70)",
      border: "rgba(237, 245, 255, 0.095)",
      accent: "#77b9ff",
      accentSoft: "#1a3556",
      toggleOn: "#77b9ff",
      glassTint: "rgba(19, 34, 56, 0.78)",
    },
    sidebarLight: "#dcebff",
    sidebarDark: "#0e1d32",
    shellLight: {
      windowGradient: "linear-gradient(315deg, #f3f8ff 0%, #dfeeff 50%, #cde3ff 100%)",
      ambientGlow: "radial-gradient(rgba(255, 255, 255, 0.75) 0%, rgba(255, 255, 255, 0) 100%)",
      sidebarTint: "rgba(218, 235, 255, 0.46)",
      translucentSidebar: true,
      stageGradient: "linear-gradient(#fbfdff 0%, #f5f9ff 65%, #eff6ff 100%)",
      stageCornerRadius: 16,
      stageShadow: "-6 0 24 rgba(20, 56, 104, 0.11)",
      stageBorderColor: "rgba(24, 44, 67, 0.085)",
    },
    shellDark: {
      windowGradient: "linear-gradient(315deg, #162e4d 0%, #0c192c 54%, #08111e 100%)",
      ambientGlow: "radial-gradient(rgba(93, 164, 255, 0.16) 0%, rgba(93, 164, 255, 0) 100%)",
      sidebarTint: "rgba(20, 42, 70, 0.46)",
      translucentSidebar: true,
      stageGradient: "linear-gradient(#162842 0%, #122136 68%, #0f1c2e 100%)",
      stageCornerRadius: 16,
      stageShadow: "-8 0 28 rgba(0, 0, 0, 0.52)",
      stageBorderColor: "rgba(148, 197, 255, 0.12)",
    },
    previewLight: {
      sidebarBg: "#d8e9ff",
      sidebarGradient: "linear-gradient(#eef6ff 0%, #cfe4ff 100%)",
      headerBg: "#f7faff",
      canvasBg: "#f9fcff",
      canvasGradient: "linear-gradient(#ffffff 0%, #f2f8ff 100%)",
      pillBg: "#2279d5",
      previewBorder: "rgba(24, 44, 67, 0.11)",
    },
    previewDark: {
      sidebarBg: "#0e1d31",
      sidebarGradient: "linear-gradient(#183152 0%, #0b1728 100%)",
      headerBg: "#15263e",
      canvasBg: "#122136",
      canvasGradient: "linear-gradient(#172943 0%, #0f1c2e 100%)",
      pillBg: "#77b9ff",
      previewBorder: "rgba(237, 245, 255, 0.13)",
    },
  },
  {
    id: "frost",
    light: {
      ...lightColors,
      canvas: "#edf5f9",
      surface: "#ffffff",
      recessed: "#e8f2f7",
      ink: "#182126",
      muted: "rgba(24, 33, 38, 0.68)",
      border: "rgba(24, 33, 38, 0.085)",
      accent: "#287ee8",
      accentSoft: "#e1effc",
      toggleOn: "#287ee8",
      glassTint: "rgba(242, 249, 252, 0.80)",
    },
    dark: {
      ...darkColors,
      canvas: "#10191e",
      surface: "#16232c",
      recessed: "#1e2e39",
      ink: "#eef8fb",
      muted: "rgba(238, 248, 251, 0.70)",
      border: "rgba(238, 248, 251, 0.09)",
      accent: "#66a9ff",
      accentSoft: "#193049",
      toggleOn: "#66a9ff",
      glassTint: "rgba(21, 33, 41, 0.78)",
    },
    sidebarLight: "#e5f2f8",
    sidebarDark: "#111c23",
    shellLight: {
      windowGradient: "linear-gradient(315deg, #f6fbfd 0%, #e5f3f9 52%, #d7ebf4 100%)",
      ambientGlow: "radial-gradient(rgba(255, 255, 255, 0.78) 0%, rgba(255, 255, 255, 0) 100%)",
      sidebarTint: "rgba(226, 244, 250, 0.45)",
      translucentSidebar: true,
      stageGradient: "linear-gradient(#ffffff 0%, #f9fcfd 68%, #f3f9fc 100%)",
      stageCornerRadius: 16,
      stageShadow: "-5 0 22 rgba(18, 46, 62, 0.095)",
      stageBorderColor: "rgba(24, 33, 38, 0.08)",
    },
    shellDark: {
      windowGradient: "linear-gradient(315deg, #172a34 0%, #10191e 55%, #0b1216 100%)",
      ambientGlow: "radial-gradient(rgba(102, 169, 255, 0.12) 0%, rgba(102, 169, 255, 0) 100%)",
      sidebarTint: "rgba(20, 37, 46, 0.45)",
      translucentSidebar: true,
      stageGradient: "linear-gradient(#17252e 0%, #142028 68%, #111b22 100%)",
      stageCornerRadius: 16,
      stageShadow: "-8 0 28 rgba(0, 0, 0, 0.50)",
      stageBorderColor: "rgba(200, 235, 250, 0.10)",
    },
    previewLight: {
      sidebarBg: "#e3f2f8",
      sidebarGradient: "linear-gradient(#f2fafd 0%, #d5eaf4 100%)",
      headerBg: "#f9fcfd",
      canvasBg: "#ffffff",
      canvasGradient: "linear-gradient(#ffffff 0%, #f4fafd 100%)",
      pillBg: "#287ee8",
      previewBorder: "rgba(24, 33, 38, 0.10)",
    },
    previewDark: {
      sidebarBg: "#111c22",
      sidebarGradient: "linear-gradient(#182b35 0%, #0d151a 100%)",
      headerBg: "#16232c",
      canvasBg: "#142028",
      canvasGradient: "linear-gradient(#182630 0%, #111b22 100%)",
      pillBg: "#66a9ff",
      previewBorder: "rgba(238, 248, 251, 0.12)",
    },
  },
  {
    id: "lavender",
    light: {
      ...lightColors,
      canvas: "#f5f1ff",
      surface: "#ffffff",
      recessed: "#f1ecff",
      ink: "#211d2b",
      muted: "rgba(33, 29, 43, 0.68)",
      border: "rgba(33, 29, 43, 0.085)",
      accent: "#6d5ce7",
      accentSoft: "#ebe7ff",
      toggleOn: "#6d5ce7",
      glassTint: "rgba(248, 245, 255, 0.82)",
    },
    dark: {
      ...darkColors,
      canvas: "#17141f",
      surface: "#221d2e",
      recessed: "#2b243a",
      ink: "#f1edf8",
      muted: "rgba(241, 237, 248, 0.70)",
      border: "rgba(241, 237, 248, 0.09)",
      accent: "#b09afc",
      accentSoft: "#2d2544",
      toggleOn: "#b09afc",
      glassTint: "rgba(34, 29, 46, 0.80)",
    },
    sidebarLight: "#efe9ff",
    sidebarDark: "#1b1626",
    shellLight: {
      windowGradient: "linear-gradient(315deg, #fbf9ff 0%, #efe9ff 52%, #e4dcff 100%)",
      ambientGlow: "radial-gradient(rgba(255, 255, 255, 0.76) 0%, rgba(255, 255, 255, 0) 100%)",
      sidebarTint: "rgba(241, 235, 255, 0.58)",
      translucentSidebar: true,
      stageGradient: "linear-gradient(#ffffff 0%, #fcfaff 68%, #f7f4ff 100%)",
      stageCornerRadius: 16,
      stageShadow: "-5 0 22 rgba(45, 30, 90, 0.095)",
      stageBorderColor: "rgba(33, 29, 43, 0.08)",
    },
    shellDark: {
      windowGradient: "linear-gradient(315deg, #261e38 0%, #17141f 55%, #110e18 100%)",
      ambientGlow: "radial-gradient(rgba(176, 154, 252, 0.14) 0%, rgba(176, 154, 252, 0) 100%)",
      sidebarTint: "rgba(29, 24, 40, 0.62)",
      translucentSidebar: true,
      stageGradient: "linear-gradient(#221d2f 0%, #1c1827 68%, #181421 100%)",
      stageCornerRadius: 16,
      stageShadow: "-8 0 28 rgba(0, 0, 0, 0.52)",
      stageBorderColor: "rgba(196, 178, 255, 0.11)",
    },
    previewLight: {
      sidebarBg: "#eee8ff",
      sidebarGradient: "linear-gradient(#f8f5ff 0%, #e5dcff 100%)",
      headerBg: "#faf8ff",
      canvasBg: "#ffffff",
      canvasGradient: "linear-gradient(#ffffff 0%, #f7f4ff 100%)",
      pillBg: "#6d5ce7",
      previewBorder: "rgba(33, 29, 43, 0.10)",
    },
    previewDark: {
      sidebarBg: "#1c1726",
      sidebarGradient: "linear-gradient(#271f3a 0%, #14111c 100%)",
      headerBg: "#221d2e",
      canvasBg: "#191523",
      canvasGradient: "linear-gradient(#231d30 0%, #17141f 100%)",
      pillBg: "#b09afc",
      previewBorder: "rgba(241, 237, 248, 0.12)",
    },
  },
  {
    id: "neutral",
    light: {
      ...lightColors,
      canvas: "#f3f5f7",
      surface: "#ffffff",
      recessed: "#eef1f4",
      ink: "#1a1c1f",
      accent: "#339cff",
      accentSoft: "#e3f1ff",
      toggleOn: "#339cff",
    },
    dark: {
      ...darkColors,
      canvas: "#161618",
      surface: "#1f1f22",
      recessed: "#28282c",
      ink: "#ffffff",
      accent: "#339cff",
      accentSoft: "#172d44",
      toggleOn: "#339cff",
    },
    sidebarLight: "#f0f2f5",
    sidebarDark: "#171719",
    shellLight: {
      windowGradient: "linear-gradient(315deg, #f9fafb 0%, #f0f2f5 55%, #e8ebf0 100%)",
      ambientGlow: "radial-gradient(rgba(255, 255, 255, 0.80) 0%, rgba(255, 255, 255, 0) 100%)",
      sidebarTint: "rgba(241, 243, 246, 0.72)",
      translucentSidebar: true,
      stageGradient: "linear-gradient(#ffffff 0%, #fbfcfd 70%, #f7f9fb 100%)",
      stageCornerRadius: 12,
      stageShadow: "-5 0 20 rgba(15, 23, 42, 0.08)",
      stageBorderColor: "rgba(26, 28, 31, 0.075)",
    },
    shellDark: {
      windowGradient: "linear-gradient(315deg, #202124 0%, #161618 58%, #121214 100%)",
      ambientGlow: "radial-gradient(rgba(255, 255, 255, 0.05) 0%, rgba(255, 255, 255, 0) 100%)",
      sidebarTint: "rgba(23, 23, 25, 0.78)",
      translucentSidebar: true,
      stageGradient: "linear-gradient(#1f1f22 0%, #1b1b1e 70%, #18181a 100%)",
      stageCornerRadius: 12,
      stageShadow: "-8 0 26 rgba(0, 0, 0, 0.48)",
      stageBorderColor: "rgba(255, 255, 255, 0.085)",
    },
    previewLight: {
      sidebarBg: "#f0f2f5",
      sidebarGradient: "linear-gradient(#f7f8fa 0%, #eaedf2 100%)",
      headerBg: "#ffffff",
      canvasBg: "#ffffff",
      pillBg: "#339cff",
      previewBorder: "rgba(26, 28, 31, 0.10)",
    },
    previewDark: {
      sidebarBg: "#161618",
      sidebarGradient: "linear-gradient(#202124 0%, #141416 100%)",
      headerBg: "#1f1f22",
      canvasBg: "#18181a",
      pillBg: "#339cff",
      previewBorder: "rgba(255, 255, 255, 0.12)",
    },
  },
  {
    id: "mist",
    light: {
      ...lightColors,
      canvas: "#f6f7f9",
      surface: "#fbfcfd",
      recessed: "#eff1f5",
      ink: "#25272d",
      muted: "rgba(37, 39, 45, 0.66)",
      border: "rgba(37, 39, 45, 0.075)",
      accent: "#7062cc",
      accentSoft: "#ece9fb",
      toggleOn: "#7062cc",
    },
    dark: {
      ...darkColors,
      canvas: "#191b20",
      surface: "#21242b",
      recessed: "#282b33",
      ink: "#eceef2",
      muted: "rgba(236, 238, 242, 0.68)",
      border: "rgba(236, 238, 242, 0.085)",
      accent: "#afa1f1",
      accentSoft: "#2c2842",
      toggleOn: "#afa1f1",
    },
    sidebarLight: "#f4f5f8",
    sidebarDark: "#181a1f",
    shellLight: {
      windowGradient: "linear-gradient(#f8f9fb 0%, #f3f5f8 100%)",
      sidebarTint: "#f4f5f8",
      translucentSidebar: false,
      stageGradient: "linear-gradient(#fcfdfe 0%, #f9fafc 100%)",
      stageCornerRadius: 0,
      stageShadow: "-4 0 16 rgba(20, 24, 36, 0.055)",
      stageBorderColor: "rgba(37, 39, 45, 0.07)",
    },
    shellDark: {
      windowGradient: "linear-gradient(#1b1d23 0%, #17191e 100%)",
      sidebarTint: "#181a1f",
      translucentSidebar: false,
      stageGradient: "linear-gradient(#1f2127 0%, #1c1e24 100%)",
      stageCornerRadius: 0,
      stageShadow: "-6 0 22 rgba(0, 0, 0, 0.38)",
      stageBorderColor: "rgba(236, 238, 242, 0.08)",
    },
    previewLight: {
      sidebarBg: "#f4f5f8",
      headerBg: "#fbfcfd",
      canvasBg: "#fbfcfd",
      pillBg: "#7062cc",
      previewBorder: "rgba(37, 39, 45, 0.09)",
    },
    previewDark: {
      sidebarBg: "#181a1f",
      headerBg: "#1f2127",
      canvasBg: "#1d1f24",
      pillBg: "#afa1f1",
      previewBorder: "rgba(236, 238, 242, 0.11)",
    },
  },
  {
    id: "canvas",
    light: {
      ...lightColors,
      canvas: "#ffffff",
      surface: "#ffffff",
      recessed: "#f5f5f5",
      ink: "#171717",
      accent: "#285dff",
      accentSoft: "#e6ecff",
      toggleOn: "#285dff",
    },
    dark: {
      ...darkColors,
      canvas: "#171717",
      surface: "#1e1e1e",
      recessed: "#262626",
      ink: "#f2f2f2",
      accent: "#7698ff",
      accentSoft: "#1d2746",
      toggleOn: "#7698ff",
    },
    sidebarLight: "#fafafa",
    sidebarDark: "#151515",
    shellLight: {
      windowGradient: "linear-gradient(#ffffff 0%, #fafafa 100%)",
      sidebarTint: "#fafafa",
      translucentSidebar: false,
      stageGradient: "linear-gradient(#ffffff 0%, #ffffff 100%)",
      stageCornerRadius: 0,
      stageShadow: "-3 0 14 rgba(0, 0, 0, 0.05)",
      stageBorderColor: "rgba(23, 23, 23, 0.07)",
    },
    shellDark: {
      windowGradient: "linear-gradient(#171717 0%, #151515 100%)",
      sidebarTint: "#151515",
      translucentSidebar: false,
      stageGradient: "linear-gradient(#181818 0%, #171717 100%)",
      stageCornerRadius: 0,
      stageShadow: "-5 0 18 rgba(0, 0, 0, 0.36)",
      stageBorderColor: "rgba(255, 255, 255, 0.08)",
    },
    previewLight: {
      sidebarBg: "#fafafa",
      headerBg: "#ffffff",
      canvasBg: "#ffffff",
      pillBg: "#285dff",
      previewBorder: "rgba(23, 23, 23, 0.08)",
    },
    previewDark: {
      sidebarBg: "#151515",
      headerBg: "#171717",
      canvasBg: "#171717",
      pillBg: "#7698ff",
      previewBorder: "rgba(242, 242, 242, 0.10)",
    },
  },
  {
    id: "graphite",
    light: {
      ...lightColors,
      canvas: "#f0f0f1",
      surface: "#fafafa",
      recessed: "#e8e8ea",
      ink: "#262626",
      accent: "#0b7fff",
      accentSoft: "#dfeeff",
      toggleOn: "#0b7fff",
    },
    dark: {
      ...darkColors,
      canvas: "#141415",
      surface: "#1d1d1f",
      recessed: "#27272a",
      ink: "#f0f0f2",
      accent: "#5aa9ff",
      accentSoft: "#1b2d42",
      toggleOn: "#5aa9ff",
    },
    sidebarLight: "#ececee",
    sidebarDark: "#151517",
    shellLight: {
      windowGradient: "linear-gradient(#f2f2f4 0%, #eaeaed 100%)",
      sidebarTint: "#ececee",
      translucentSidebar: false,
      stageGradient: "linear-gradient(#fbfbfc 0%, #f7f7f8 100%)",
      stageCornerRadius: 8,
      stageShadow: "-5 0 18 rgba(0, 0, 0, 0.075)",
      stageBorderColor: "rgba(38, 38, 38, 0.085)",
    },
    shellDark: {
      windowGradient: "linear-gradient(#161618 0%, #121214 100%)",
      sidebarTint: "#151517",
      translucentSidebar: false,
      stageGradient: "linear-gradient(#1d1d1f 0%, #19191b 100%)",
      stageCornerRadius: 8,
      stageShadow: "-8 0 24 rgba(0, 0, 0, 0.48)",
      stageBorderColor: "rgba(240, 240, 242, 0.09)",
    },
    previewLight: {
      sidebarBg: "#ececed",
      headerBg: "#f6f6f7",
      canvasBg: "#fafafa",
      pillBg: "#0b7fff",
      previewBorder: "rgba(38, 38, 38, 0.10)",
    },
    previewDark: {
      sidebarBg: "#161618",
      headerBg: "#1d1d1f",
      canvasBg: "#141415",
      pillBg: "#5aa9ff",
      previewBorder: "rgba(240, 240, 242, 0.12)",
    },
  },
];

export function normalizeNativeThemeId(raw: string | undefined | null): NativeThemeId {
  const cleaned = (raw ?? "").trim().toLowerCase();
  const found = NATIVE_THEME_SPECS.find((item) => item.id === cleaned);
  return found ? found.id : "porcelain";
}

export function resolveNativeThemeSpec(themeId: string | undefined | null): NativeThemeSpec {
  const normalized = normalizeNativeThemeId(themeId);
  return NATIVE_THEME_SPECS.find((item) => item.id === normalized) ?? NATIVE_THEME_SPECS[0]!;
}

export function applyNativeWorkbenchTheme(
  themeId: string | undefined | null,
  resolvedDark: boolean,
): {
  readonly spec: NativeThemeSpec;
  readonly colors: ColorTokens;
  readonly shell: NativeShellMaterial;
  readonly sidebarBg: string;
  readonly edgeBackgroundHex: string;
} {
  const spec = resolveNativeThemeSpec(themeId);
  setValdiThemeColors("light", spec.light);
  setValdiThemeColors("dark", spec.dark);
  const colors = resolvedDark ? spec.dark : spec.light;
  const shell = resolvedDark ? spec.shellDark : spec.shellLight;
  const sidebarBg = resolvedDark ? spec.sidebarDark : spec.sidebarLight;
  const edgeBackgroundHex = colors.canvas.startsWith("#") ? colors.canvas : resolvedDark ? "#181818" : "#f7f7f7";
  return { spec, colors, shell, sidebarBg, edgeBackgroundHex };
}
