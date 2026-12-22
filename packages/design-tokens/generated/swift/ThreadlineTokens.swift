// Generated from src/tokens.json (SHA-256: 01452dfe21799221c1233023ee223d5904d613e8c18d43f7ba2f3f8db05e6b0b). Do not edit.
public enum ThreadlineTokens {
  public struct TypographyToken: Sendable {
    public let webRem: Double
    public let lineHeight: Double
    public let weight: Int
    public let swiftTextStyle: String
    public let androidSp: Double
  }

  public struct ReducedMotionPolicy: Sendable {
    public let durationMultiplier: Double
    public let distanceMultiplier: Double
    public let allowOpacity: Bool
    public let essentialOnly: Bool
  }

  public struct ColorMode: Sendable {
    public let canvas: String
    public let surface: String
    public let surfaceElevated: String
    public let textPrimary: String
    public let textSecondary: String
    public let textMuted: String
    public let border: String
    public let borderStrong: String
    public let accent: String
    public let accentHover: String
    public let accentSubtle: String
    public let onAccent: String
    public let info: String
    public let infoSubtle: String
    public let warning: String
    public let warningSubtle: String
    public let danger: String
    public let dangerSubtle: String
    public let success: String
    public let successSubtle: String
    public let statusOnline: String
    public let rail: String
    public let onRail: String
    public let focusRing: String
    public let chrome: String
    public let surfaceHover: String
    public let selection: String
    public let unread: String
    public let unreadSurface: String
    public let segmentedTrack: String
    public let scopeSurface: String
    public let scopeBorder: String
    public let scopeText: String
    public let navigationSurface: String
    public let navigationAccent: String
    public let navigationControlSurface: String
    public let controlHoverSurface: String
    public let controlPressedSurface: String
    public let controlSelectedSurface: String
    public let controlSelectedHoverSurface: String
    public let controlSelectedPressedSurface: String
    public let controlSelectedText: String
    public let controlDisabledSurface: String
    public let actionPressed: String
    public let identitySlate: String
    public let identityPlum: String
    public let identityClay: String
    public let identityAmber: String
    public let onIdentity: String
  }

  public enum Color {
    public static let light = ColorMode(canvas: "#FCFCFD", surface: "#F5F6F8", surfaceElevated: "#FFFFFF", textPrimary: "#181B20", textSecondary: "#4B5563", textMuted: "#5E6673", border: "#E4E7EE", borderStrong: "#DFE3EA", accent: "#2563EB", accentHover: "#1D4ED8", accentSubtle: "#EEF3FF", onAccent: "#FFFFFF", info: "#2D5F8C", infoSubtle: "#E8F0F7", warning: "#744B0B", warningSubtle: "#F8EDD8", danger: "#8B352E", dangerSubtle: "#F8E9E7", success: "#047857", successSubtle: "#ECFDF5", statusOnline: "#22C55E", rail: "#173D35", onRail: "#FFFFFF", focusRing: "#1456F0", chrome: "#F5F6F8", surfaceHover: "#ECEFF4", selection: "#EEF3FF", unread: "#B82F38", unreadSurface: "#ECEEF3", segmentedTrack: "#EAECEF", scopeSurface: "#F0F5FF", scopeBorder: "#DCE7FF", scopeText: "#1E40AF", navigationSurface: "#F5F6F8", navigationAccent: "#1D4ED8", navigationControlSurface: "#EAECEF", controlHoverSurface: "#ECEFF4", controlPressedSurface: "#E2E6EE", controlSelectedSurface: "#FFFFFF", controlSelectedHoverSurface: "#F7F9FC", controlSelectedPressedSurface: "#EEF2F7", controlSelectedText: "#181B20", controlDisabledSurface: "#EBEEF3", actionPressed: "#1E40AF", identitySlate: "#315B76", identityPlum: "#7D5A8E", identityClay: "#99654A", identityAmber: "#9A6935", onIdentity: "#FFFFFF")
    public static let dark = ColorMode(canvas: "#16171A", surface: "#1B1D22", surfaceElevated: "#20232A", textPrimary: "#ECEEF2", textSecondary: "#B5BCC6", textMuted: "#9BA3AE", border: "#2C303B", borderStrong: "#323642", accent: "#7FA2EE", accentHover: "#9AB7F3", accentSubtle: "#1E3050", onAccent: "#0C1730", info: "#83B6E0", infoSubtle: "#203545", warning: "#E7B864", warningSubtle: "#3D301A", danger: "#F09A91", dangerSubtle: "#422522", success: "#34D399", successSubtle: "#122B24", statusOnline: "#22C55E", rail: "#111A2B", onRail: "#E9ECF0", focusRing: "#82B8FF", chrome: "#1B1D22", surfaceHover: "#262A34", selection: "#1E3050", unread: "#F09A91", unreadSurface: "#2C303A", segmentedTrack: "#14161A", scopeSurface: "#19233B", scopeBorder: "#2A3B63", scopeText: "#93B7FF", navigationSurface: "#1B1D22", navigationAccent: "#8FB1FF", navigationControlSurface: "#14161A", controlHoverSurface: "#262A34", controlPressedSurface: "#2E3340", controlSelectedSurface: "#282C36", controlSelectedHoverSurface: "#303542", controlSelectedPressedSurface: "#383E4D", controlSelectedText: "#ECEEF2", controlDisabledSurface: "#2C303A", actionPressed: "#B4C9F7", identitySlate: "#315B76", identityPlum: "#7D5A8E", identityClay: "#99654A", identityAmber: "#9A6935", onIdentity: "#FFFFFF")
    public static let highContrastLight = ColorMode(canvas: "#FFFFFF", surface: "#FFFFFF", surfaceElevated: "#FFFFFF", textPrimary: "#000000", textSecondary: "#1A1A1A", textMuted: "#333333", border: "#000000", borderStrong: "#000000", accent: "#0B3FA8", accentHover: "#082F80", accentSubtle: "#DCE7FF", onAccent: "#FFFFFF", info: "#004C9E", infoSubtle: "#DCEBFF", warning: "#5C3900", warningSubtle: "#FFF0C2", danger: "#7A1710", dangerSubtle: "#FFE3E0", success: "#005A3C", successSubtle: "#DDF7EC", statusOnline: "#007A3D", rail: "#000000", onRail: "#FFFFFF", focusRing: "#005FCC", chrome: "#FFFFFF", surfaceHover: "#FFFFFF", selection: "#DCE7FF", unread: "#7A1710", unreadSurface: "#E6E6E6", segmentedTrack: "#E6E6E6", scopeSurface: "#DCE7FF", scopeBorder: "#0B3FA8", scopeText: "#0B3FA8", navigationSurface: "#FFFFFF", navigationAccent: "#0B3FA8", navigationControlSurface: "#FFFFFF", controlHoverSurface: "#E6ECF7", controlPressedSurface: "#D0DCF0", controlSelectedSurface: "#DCE7FF", controlSelectedHoverSurface: "#C9D9FB", controlSelectedPressedSurface: "#B3C9F5", controlSelectedText: "#0B3FA8", controlDisabledSurface: "#FFFFFF", actionPressed: "#082F80", identitySlate: "#1F4560", identityPlum: "#5E3F6E", identityClay: "#6F4530", identityAmber: "#6E4A20", onIdentity: "#FFFFFF")
    public static let highContrastDark = ColorMode(canvas: "#000000", surface: "#000000", surfaceElevated: "#0D0D0D", textPrimary: "#FFFFFF", textSecondary: "#F2F2F2", textMuted: "#D9D9D9", border: "#FFFFFF", borderStrong: "#FFFFFF", accent: "#8CB4FF", accentHover: "#B3CDFF", accentSubtle: "#12213E", onAccent: "#000000", info: "#8FC7FF", infoSubtle: "#173A5E", warning: "#FFD166", warningSubtle: "#493700", danger: "#FF9E95", dangerSubtle: "#501A16", success: "#6EE7B7", successSubtle: "#0B3325", statusOnline: "#4ADE80", rail: "#000000", onRail: "#FFFFFF", focusRing: "#A8D1FF", chrome: "#000000", surfaceHover: "#0D0D0D", selection: "#12213E", unread: "#FF9E95", unreadSurface: "#1F1F1F", segmentedTrack: "#1A1A1A", scopeSurface: "#12213E", scopeBorder: "#8CB4FF", scopeText: "#B3CDFF", navigationSurface: "#000000", navigationAccent: "#8CB4FF", navigationControlSurface: "#0D0D0D", controlHoverSurface: "#19202C", controlPressedSurface: "#26324A", controlSelectedSurface: "#12213E", controlSelectedHoverSurface: "#1A2D52", controlSelectedPressedSurface: "#233B69", controlSelectedText: "#B3CDFF", controlDisabledSurface: "#0D0D0D", actionPressed: "#B3CDFF", identitySlate: "#1F4560", identityPlum: "#5E3F6E", identityClay: "#6F4530", identityAmber: "#6E4A20", onIdentity: "#FFFFFF")
  }

  public static let typography: [String: TypographyToken] = ["caption": TypographyToken(webRem: 0.75, lineHeight: 1.4, weight: 500, swiftTextStyle: "caption1", androidSp: 12), "label": TypographyToken(webRem: 0.875, lineHeight: 1.4, weight: 600, swiftTextStyle: "subheadline", androidSp: 14), "bodyCompact": TypographyToken(webRem: 0.8125, lineHeight: 1.7, weight: 400, swiftTextStyle: "footnote", androidSp: 13), "body": TypographyToken(webRem: 1, lineHeight: 1.5, weight: 400, swiftTextStyle: "body", androidSp: 16), "bodyEmphasis": TypographyToken(webRem: 1, lineHeight: 1.5, weight: 600, swiftTextStyle: "headline", androidSp: 16), "title": TypographyToken(webRem: 1.25, lineHeight: 1.3, weight: 650, swiftTextStyle: "title3", androidSp: 20), "display": TypographyToken(webRem: 1.75, lineHeight: 1.2, weight: 700, swiftTextStyle: "title1", androidSp: 28), "mono": TypographyToken(webRem: 0.875, lineHeight: 1.6, weight: 400, swiftTextStyle: "body", androidSp: 14)]
  public enum Typography {
    public static let caption = TypographyToken(webRem: 0.75, lineHeight: 1.4, weight: 500, swiftTextStyle: "caption1", androidSp: 12)
    public static let label = TypographyToken(webRem: 0.875, lineHeight: 1.4, weight: 600, swiftTextStyle: "subheadline", androidSp: 14)
    public static let bodyCompact = TypographyToken(webRem: 0.8125, lineHeight: 1.7, weight: 400, swiftTextStyle: "footnote", androidSp: 13)
    public static let body = TypographyToken(webRem: 1, lineHeight: 1.5, weight: 400, swiftTextStyle: "body", androidSp: 16)
    public static let bodyEmphasis = TypographyToken(webRem: 1, lineHeight: 1.5, weight: 600, swiftTextStyle: "headline", androidSp: 16)
    public static let title = TypographyToken(webRem: 1.25, lineHeight: 1.3, weight: 650, swiftTextStyle: "title3", androidSp: 20)
    public static let display = TypographyToken(webRem: 1.75, lineHeight: 1.2, weight: 700, swiftTextStyle: "title1", androidSp: 28)
    public static let mono = TypographyToken(webRem: 0.875, lineHeight: 1.6, weight: 400, swiftTextStyle: "body", androidSp: 14)
  }
  public enum Space {
    public static let none = 0
    public static let xxs = 0.125
    public static let composerFieldGap = 0.1875
    public static let xs = 0.25
    public static let sm = 0.375
    public static let md = 0.5
    public static let composerToolbarInset = 0.625
    public static let lg = 0.75
    public static let composerInputInset = 0.8125
    public static let composerIconWidth = 0.8125
    public static let xl = 1
    public static let composerIconHeight = 1.125
    public static let composerOuterInset = 1.25
    public static let _2Xl = 1.5
    public static let composerControl = 1.625
    public static let _3Xl = 2
    public static let composerFieldMin = 2.6875
    public static let _4Xl = 3
    public static let composerFieldMax = 10.125
  }
  public enum Radius {
    public static let none = 0
    public static let sm = 0.25
    public static let composerTool = 0.3125
    public static let md = 0.375
    public static let lg = 0.5
    public static let composerSend = 0.5625
    public static let control = 0.625
    public static let xl = 0.75
    public static let island = 1.125
    public static let full = 9999
  }
  public enum Layer {
    public static let base = 0
    public static let sticky = 100
    public static let overlay = 400
    public static let modal = 600
    public static let toast = 800
  }
  public enum MotionDurationMs {
    public static let instant = 0
    public static let fast = 120
    public static let standard = 180
    public static let slow = 260
  }
  public static let space: [String: Double] = ["none": 0, "xxs": 0.125, "composerFieldGap": 0.1875, "xs": 0.25, "sm": 0.375, "md": 0.5, "composerToolbarInset": 0.625, "lg": 0.75, "composerInputInset": 0.8125, "composerIconWidth": 0.8125, "xl": 1, "composerIconHeight": 1.125, "composerOuterInset": 1.25, "2xl": 1.5, "composerControl": 1.625, "3xl": 2, "composerFieldMin": 2.6875, "4xl": 3, "composerFieldMax": 10.125]
  public static let radius: [String: Double] = ["none": 0, "sm": 0.25, "composerTool": 0.3125, "md": 0.375, "lg": 0.5, "composerSend": 0.5625, "control": 0.625, "xl": 0.75, "island": 1.125, "full": 9999]
  public static let layer: [String: Int] = ["base": 0, "sticky": 100, "overlay": 400, "modal": 600, "toast": 800]
  public static let motionDurationMs: [String: Int] = ["instant": 0, "fast": 120, "standard": 180, "slow": 260]
  public static let motionEasing: [String: String] = ["standard": "cubic-bezier(0.22, 0.72, 0.25, 1)", "enter": "cubic-bezier(0.16, 1, 0.3, 1)", "exit": "cubic-bezier(0.4, 0, 1, 1)"]
  public static let reducedMotion = ReducedMotionPolicy(
    durationMultiplier: 0,
    distanceMultiplier: 0,
    allowOpacity: true,
    essentialOnly: true
  )
  public static let minimumContrast = 4.5
  public static let maximumTextScale = 2
}
