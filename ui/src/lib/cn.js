/** Join class names, skipping falsy values: cn("a", ok && "b"). */
export const cn = (...c) => c.filter(Boolean).join(" ");
