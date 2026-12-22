/* The site's rain colours: the radar palette of the MyWeatherUK motion graphics (mwuk-graphics RADAR_STEPS) and, since
   15 Nov 2026, its scales for the other kinds (src/strata/palettes.ts): sleet turquoise, snow pink to purple, ice orange.
   Lower bounds in mm/h of water. Shared by Model Data (lib/modelViewer.js) and Hyper-Short's map (components/tcm/rainLayer.js). */
export const RADAR_STEPS = [
  [0.05, '#B4F0FA'], [0.2, '#96D2FA'], [0.4, '#78B9FA'], [0.6, '#3C96F5'], [0.8, '#1E6EEB'],
  [1, '#483CC8'], [1.2, '#2D1EA5'], [1.4, '#32AD2B'], [1.8, '#46CE3F'], [2.2, '#5ED958'],
  [2.5, '#78E673'], [3, '#95F391'], [3.5, '#AAFDA6'], [4, '#F6FF00'], [5, '#FFBA00'],
  [6, '#FF7000'], [7, '#FF0000'], [8, '#DE0000'], [9, '#BF0000'], [10, '#990000'],
  [12, '#BF5D5D'], [14, '#DEA1A1'], [16, '#F2CFCF'], [20, '#FCE3E3'], [25, '#D6CAE4'],
  [30, '#BAA6D0'], [40, '#9B7EB9'],
];
export const SLEET_STEPS = [[0.05, '#B9F3E6'], [0.2, '#8FEBD9'], [0.4, '#5FDFCB'], [0.8, '#33D0BA'], [1.4, '#17BCA6'], [2.5, '#0BA392'],
  [4, '#078A7D'], [7, '#067168'], [12, '#055B55'], [20, '#044744'], [40, '#033533']];
export const SNOW_STEPS = [[0.05, '#F9DDF6'], [0.2, '#F2BEEE'], [0.4, '#E99CE6'], [0.8, '#DC7ADD'], [1.4, '#CB5DD3'], [2.5, '#B545C3'],
  [4, '#9C33B0'], [7, '#82249B'], [12, '#691884'], [20, '#520F6C'], [40, '#3D0A55']];
export const ICE_STEPS = [[0.05, '#FFE2C4'], [0.2, '#FFCA95'], [0.4, '#FFB066'], [0.8, '#FF963B'], [1.4, '#F77D1D'], [2.5, '#E5660E'],
  [4, '#C95209'], [7, '#A84307'], [12, '#883506'], [20, '#6A2905'], [40, '#4F1F04']];
