-- Review fixes for the child profile tables of the accounts module (S-20). 0002 stays as it was
-- applied; this migration tightens its checks and adds the consent locale.
-- Every character in the classes below is written as a regex escape (\uXXXX, \UXXXXXXXX), so
-- no invisible or bidi character sits in this file.

-- The trim check must match the API's String.prototype.trim: btrim only removes U+0020, so a
-- leading no-break space or ideographic space got through. The class lists every character
-- JavaScript trims (WhiteSpace and LineTerminator): U+0009 to U+000D, U+0020, U+00A0, U+1680,
-- U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F, U+3000 and U+FEFF.
ALTER TABLE child_profiles DROP CONSTRAINT child_profiles_nickname_trimmed;
ALTER TABLE child_profiles ADD CONSTRAINT child_profiles_nickname_trimmed CHECK (
  nickname !~ '^[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]'
  AND nickname !~ '[\u0009-\u000D\u0020\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]$'
);

-- Format characters (Unicode category Cf), as the API refuses them (\p{Cf}): bidi marks,
-- embeddings, overrides and isolates (U+061C, U+200E, U+200F, U+202A to U+202E, U+2066 to
-- U+2069), zero-width characters (U+200B to U+200D, U+2060, U+FEFF) and the other Cf
-- characters of Unicode 18.0 (the Node runtime's list; pg-children.test.ts compares the two).
-- They can reorder or hide the text around a nickname.
ALTER TABLE child_profiles ADD CONSTRAINT child_profiles_nickname_no_format CHECK (
  nickname !~ '[\u00AD\u0600-\u0605\u061C\u06DD\u070F\u0890\u0891\u08E2\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF\uFFF9-\uFFFB\U000110BD\U000110CD\U00013430-\U0001343F\U0001BCA0-\U0001BCA3\U0001D173-\U0001D17A\U000E0001\U000E0020-\U000E007F]'
);

-- The language of the consent wording the parent saw: 'nl' or 'en', the languages the
-- consent text exists in (packages/i18n `children.consent.*`). S-20 is not released, so rows
-- from before this migration exist only in development databases; they get 'nl', the
-- default language of the web app.
ALTER TABLE child_consents ADD COLUMN locale text NOT NULL DEFAULT 'nl'
  CONSTRAINT child_consents_locale_known CHECK (locale IN ('nl', 'en'));
ALTER TABLE child_consents ALTER COLUMN locale DROP DEFAULT;
