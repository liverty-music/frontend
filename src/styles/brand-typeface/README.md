# The brand typeface: 851マカポップ

The fan app draws names and invitations in this typeface. Which texts, and from what size, is in the spec `components/infrastructure/fan/web/global/design-tokens`; `AGENTS.md` ("Brand expression and copy voice") has the rule in short.

- **Font:** 851マカポップ, version 1.01 of 2022-02-01, by 8:51:22 pm
- **Source:** https://pm85122.onamae.jp/851mkpop.html
- **Terms** (on that page, read on 2027-01-01): the font may be modified, redistributed and used commercially. The maker keeps the copyright; do not claim to have made the font and do not sell it.

## Files

`scripts/generate-brand-typeface.py` writes every file here except this one and `brand-typeface.ts`:

- `makapop-fixed.woff2`: the characters of the app's fixed brand texts (Welcome, prompt cards, celebration, quest tickets) in Japanese and English, and ASCII
- the other `makapop-*.woff2`: the remaining characters, split the way Google Fonts splits Noto Sans JP, so that a name needs only a few files
- `files.ts`: each file's URL and characters

A character whose glyph is empty in the original font, such as 「–」 or Hangul, is in the range of no file, and neither is a space other than the ordinary and the full-width one, so the browser draws it in Noto Sans JP.

## Generating the files again

Do it when the maker publishes a new version, or when the fixed brand texts have changed enough to matter. A new character in a fixed text already works without it: it comes from one of the other files.

1. Run `bun install`, which brings the split of Noto Sans JP.
2. Download the font from the page above and unpack it.
3. Run the script with the `fonttools` version its first lines name:

   ```bash
   python3 -m venv /tmp/fonttools && /tmp/fonttools/bin/pip install "fonttools[woff]==4.69.1"
   /tmp/fonttools/bin/python scripts/generate-brand-typeface.py <path to the .ttf file>
   ```

The script refuses a font other than version 1.01; for a new version, check its terms and its glyphs, then change the checksum in the script.
