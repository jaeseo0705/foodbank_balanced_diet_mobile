// Shared palette. Design rules (flat surfaces, near-black text, one strong rule line
// above each section, primary color only for icons and things you can press).
export const colors = {
  background: '#FFFFFF',
  primary: '#596BA1',
  // Darker navy for text links and counts on white.
  accentText: '#2F3A5C',
  // The login button is flat now; both ends use the primary color.
  primaryGradientStart: '#596BA1',
  primaryGradientEnd: '#596BA1',
  // Near-black titles and values; dark gray supporting text.
  text: '#1F2328',
  body: '#444444',
  // Placeholder text stays clearly lighter than entered values.
  placeholder: '#6B7280',
  // Strong rule above a section and light dividers between rows.
  ink: '#15181D',
  divider: '#E3E6EB',
  // Red is reserved for real problems such as an expired date.
  danger: '#C4170D',
  border: '#C1C7D5',
  // Outline of text fields, buttons, and unchecked checkboxes: at least 3:1 on white.
  inputBorder: '#7D88A2',
  cardBorder: '#DCE2EC',
  // Cards are flat white; the two names stay for existing styles.
  cardTop: '#FFFFFF',
  cardBottom: '#FFFFFF',
  shadow: '#53617C',
  avatarBackground: '#ECF0F7',
  avatarBorder: '#C7CFDF',
  avatarPerson: '#94A3BF',
} as const;

// Corner rounding: controls (inputs, buttons) are nearly square, cards slightly rounded.
export const radius = { control: 6, card: 8, dialog: 12 } as const;
