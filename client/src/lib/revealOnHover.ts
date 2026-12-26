/**
 * For buttons that show only while their `group` is hovered or has the focus.
 * On touch screens they always show. While hidden, they can't be tapped.
 */
export const revealOnHover = [
  "transition-opacity opacity-0 pointer-events-none",
  "touch:opacity-100 touch:pointer-events-auto",
  "group-hover:opacity-100 group-hover:pointer-events-auto",
  "group-focus-within:opacity-100 group-focus-within:pointer-events-auto",
].join(" ");
