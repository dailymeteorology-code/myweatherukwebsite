/* The part of an outlook graphic (640 x 760) a map of Europe is seen in: right of the cards, under the timeline, above the footer. The
   server fits its frame round an event to this shape (server/outlook/euPlaces.js), the page lays the frame into it
   (components/studio/europeGeo.jsx). */
export const WINDOW = { x0: 200, x1: 628, y0: 140, y1: 690 };
export const ASPECT = (WINDOW.x1 - WINDOW.x0) / (WINDOW.y1 - WINDOW.y0);
