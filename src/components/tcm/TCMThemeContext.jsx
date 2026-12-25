import { createContext, useContext } from 'react';

/* TCM V3's older maps and tools: plain surfaces and hairlines, the colours of the page they are on (storm-frame.css) */
export const THEME_TOKENS = {
  light: {
    pageBg: '#f6f8fb', cardBg: '#ffffff', cardBorder: 'rgba(11,26,49,0.13)', cardShadow: 'none', cardHighlight: 'none', accentGlow: 'transparent', inputBorder: 'rgba(11,26,49,0.2)',
    textPrimary: '#0b1a31', textSecondary: 'rgba(11,26,49,0.84)', textMuted: 'rgba(11,26,49,0.66)',
    titleCardBg: 'rgba(251,253,255,0.95)', titleCardBorder: 'rgba(11,26,49,0.13)', titleCardText: '#0b1a31', titleCardSub: '#48566d',
  },
  dark: {
    pageBg: '#0e1624', cardBg: '#121c2d', cardBorder: 'rgba(255,255,255,0.13)', cardShadow: 'none', cardHighlight: 'none', accentGlow: 'transparent', inputBorder: 'rgba(255,255,255,0.2)',
    textPrimary: '#f5f8fc', textSecondary: 'rgba(236,242,250,0.88)', textMuted: 'rgba(228,236,247,0.7)',
    titleCardBg: 'rgba(11,19,34,0.93)', titleCardBorder: 'rgba(255,255,255,0.13)', titleCardText: '#f5f8fc', titleCardSub: '#b6c1d1',
  },
};

export const TCMThemeContext = createContext({ lightMode: false, toggle: () => {}, t: THEME_TOKENS.dark });
export const useTCMTheme = () => useContext(TCMThemeContext);