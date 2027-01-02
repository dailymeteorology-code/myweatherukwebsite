/** Canvases give their memory back when they have no size; Safari keeps it for minutes otherwise, and stops drawing when it has had enough. */
export const emptyCanvases = (el) => { for (const c of el?.querySelectorAll?.('canvas') || []) { c.width = 0; c.height = 0; } };
