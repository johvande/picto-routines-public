// Guard for I18N-04: the app must stay switchable to right-to-left, so Tailwind
// classes and CSS use logical (start/end) properties, never left/right ones.

// `right-to-left` and `left-to-right` are prose about text direction, not classes.
const PHYSICAL_CLASS =
  /^!?-?(?:(?:m[lr]|p[lr]|scroll-[mp][lr]|left|right)-(?!to-(?:left|right)$).+|border-[lr](?:-.+)?|rounded-(?:[lr]|t[lr]|b[lr])(?:-.+)?|(?:text|float|clear|origin(?:-top|-bottom)?)-(?:left|right)|slide-(?:in-from|out-to)-(?:left|right)(?:-\d+)?)$/;

const TOKEN_SEPARATOR = /[\s"'`]+/;

/** Returns each physical Tailwind class token (variants kept) found in the source. */
export function findPhysicalClasses(source: string): string[] {
  return source.split(TOKEN_SEPARATOR).filter((token) => {
    // Tailwind v4 marks important with a trailing `!` (`text-left!`), v3 with a leading one.
    const base = token.slice(token.lastIndexOf(':') + 1).replace(/!$/, '');
    return PHYSICAL_CLASS.test(base);
  });
}

const PHYSICAL_CSS =
  /(?<![\w-])(?:(?:margin-left|margin-right|padding-left|padding-right|left|right|border-left(?:-\w+)?|border-right(?:-\w+)?)\s*:|(?:text-align|float)\s*:\s*(?:left|right)\b)/g;

/** Returns each physical CSS declaration (name and, for text-align/float, value) found. */
export function findPhysicalCss(source: string): string[] {
  return Array.from(source.matchAll(PHYSICAL_CSS), (m) => m[0].trim());
}

// Two shadcn/ui colour names mean something else in our tokens (tokens.css): `muted` is our
// grey text colour, not a grey background, and `accent` is our teal, not a soft hover
// background. Stock kit code with them renders wrongly: write `bg-accent-soft` for the soft
// background. `bg-muted` is flagged everywhere; a state variant on `bg-accent` (hover, focus,
// focus-visible, data-[…], also stacked after others) only in the kit folder components/ui/,
// where copied shadcn code lands. A teal with an opacity (`hover:bg-accent/90`) is ours.
const MUTED_BACKGROUND = /^!?bg-muted(?:\/\d+)?!?$/;
const KIT_ACCENT_STATE = /(?:^|:)(?:hover|focus|focus-visible|data-\[[^\]]*\]):!?bg-accent!?$/;
const KIT_FOLDER = /(?:^|[\\/])components[\\/]ui[\\/]/;

/** Returns each shadcn/ui colour class that clashes with our token names (see above). */
export function findKitColourClashes(path: string, source: string): string[] {
  const inKit = KIT_FOLDER.test(path);
  return source.split(TOKEN_SEPARATOR).filter((token) => {
    const base = token.slice(token.lastIndexOf(':') + 1);
    return MUTED_BACKGROUND.test(base) || (inKit && KIT_ACCENT_STATE.test(token));
  });
}
