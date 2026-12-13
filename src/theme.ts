// Shared palette for the approved login and task-selection design.
// Keep colors here rather than deriving them from regenerated screenshots.
export const colors = {
  background: '#FFFFFF',
  primary: '#596BA1',
  // Two ends of the login button's gradient.
  primaryGradientStart: '#5C70AA',
  primaryGradientEnd: '#53669F',
  // Text grays keep at least 4.5:1 contrast on white and on the card colors below.
  text: '#5C5C5C',
  body: '#666666',
  border: '#C1C7D5',
  // Outline of text fields and unchecked checkboxes: at least 3:1 on white and cards.
  inputBorder: '#7D88A2',
  cardBorder: '#D3DAE7',
  cardTop: '#F7F8FB',
  cardBottom: '#F1F4F9',
  shadow: '#53617C',
  avatarBackground: '#ECF0F7',
  avatarBorder: '#C7CFDF',
  avatarPerson: '#94A3BF',
} as const;
