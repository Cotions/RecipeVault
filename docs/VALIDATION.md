# Validation and the AI fix-request block

Draft 1. Companion to `AI-TEMPLATE.md`.

Validation has an unusual requirement here: most invalid files are produced by an
AI, not a human. So an error message is not for a person to read and act on — it is
**input to the next AI turn**. That makes the output format part of the design, not
an afterthought.

## The fix-request block

When a paste fails validation, the app shows exactly one thing prominently: a
copy button producing a block designed to be pasted straight back into the AI chat
that produced the bad file.

```text
RECIPEVAULT — FILE REJECTED

Your previous output did not validate. Fix every ERROR below, then return the
COMPLETE corrected file inside one ```markdown fence. Output nothing else. Do not
explain the changes. Do not return a partial file or a diff.

ERRORS — must fix:
  [E201] ingredients[0].items[3]: `unit: "cuillere"` is not allowed.
         Allowed units: g, kg, ml, cl, l, cup, tbsp, tsp, pinch, drop, lb, oz,
         piece, clove, leaf, sprig, stalk, bunch, slice, can, packet, bottle,
         jar, bag, qt, pint
  [E203] ingredients[0].items[6]: `qty: 2` present but `unit` missing.
         Every qty needs a unit. Countable items use `unit: piece`.
  [E210] ingredients[1].items[2]: `name: "500 g de lait"` contains a quantity.
         Move it: `{ qty: 500, unit: ml, name: lait }`
  [E101] `title` is missing and is required.

WARNINGS — fix if you can, the file will save without them:
  [W304] ingredients[0].items[1]: `name: "gros oignon"` may contain a size
         descriptor. Consider `{ name: oignon, note: gros }`
  [W401] no `## Préparation` section found.

--- YOUR FILE ---
<the rejected file, verbatim>
--- END FILE ---
```

Design choices that matter:

- **Stable numeric codes.** `E201` never changes meaning. Makes errors greppable,
  countable over time, and lets the prompt in `AI-TEMPLATE.md` be improved
  against whichever code fires most often.
- **Path, not line number.** `ingredients[0].items[3]` survives reformatting; a
  line number does not, and YAML reflow shifts every line.
- **Every error states the fix, not just the fault.** `[E210]` shows the corrected
  entry. An AI given the fix applies it; an AI given only a complaint improvises.
- **The full file is included.** The AI's own context may be gone, compacted, or a
  different session entirely. Self-contained block, always.
- **"Complete file, one fence, no explanation"** is repeated here even though it is
  in the original prompt, because that is the instruction most often lost by the
  second turn.
- **Errors and warnings separated**, with warnings explicitly marked non-blocking,
  so the AI does not restructure a valid file chasing a suggestion.

**Who fixes each code.** Every code in the tables below has a *Fixed by* column:

- `ai` — the AI that produced the file can fix it from the file and the source.
  These, and only these, go into the fix-request block.
- `app` — only the app or the person can settle it: it depends on the rest of the
  vault (slug collisions, duplicate titles, sub-recipes not added yet, the
  registry and vocabularies), on reading the photo (confirming a `[?]`), or on
  information the source may not have (servings, times, provenance — asking the
  AI invites it to invent them). These show in the app UI and in `vault check`
  output, never in the block.

A file whose only errors are `app` codes is left out of the block and listed with
the recipes the AI must not resend. **Adding a code means choosing its fixer**;
the checker's test suite fails on a code without one.

The block includes the spec only when an error suggests the AI never had it —
several `E2xx` at once, or the output not being markdown at all. Otherwise the
codes and fixes are enough, and pasting the whole of `AI-TEMPLATE.md` every time
wastes the AI's context on a one-line fix.

## Info

Not problems; shown so nothing is silent.

| Code | Fixed by | Condition |
|---|---|---|
| I701 | app | `[+]` present — text added by the transcriber, rendered distinctly |
| I702 | app | a `QUESTIONS` section or other text found outside the fences — ignored, shown to the user in case the AI asked something |

## Error codes

Hard errors. Refuse to save.

A value that *starts* with an unquoted marker (`name: [illisible]`) is read by
YAML as a list, not text. Whichever code fires on that field, its fix is the
same: wrap the value in double quotes (`name: "[illisible]"`).

| Code | Fixed by | Condition |
|---|---|---|
| E001 | ai | not valid markdown with a YAML frontmatter block |
| E002 | ai | frontmatter is not valid YAML (include the YAML parser's own message) |
| E101 | ai | `title` missing |
| E102 | ai | `slug` is not lowercase ASCII hyphenated |
| E103 | app | `slug` already exists in the vault, or twice in one paste — resolved in the app: overwrite, or a suffixed slug (see `DATA-FLOW.md`) |
| E104 | ai | `lang` not `fr` or `en` |
| E105 | ai | `family` set without `variant`, or `variant` without `family` |
| E106 | ai | `source.type` not in the allowed list |
| E107 | ai | `difficulty` or `rating` outside 1–5 |
| E108 | ai | `servings` not a positive integer, or `servings_max` ≤ `servings`. A marker in the value (`"8 [?: 6]"`) gets the fix "numbers stay plain; the doubt goes in `servings_note`" |
| E109 | ai | `times.*` not in the duration format: `30m`, `1h`, `1h15m`, range `45m-50m`. Also accepted, as unambiguous: `1h30` (= `1h30m`) and a range with the unit on the last side only — `30-40m`, `6-8h`, `3-3h30`, `1h-1h30`, `2h30-3h`; the canonical form is the one to write. A time that is only a marker (`"[+]"`) or an overnight soak (`1 nuit`) is not a duration: the fix says to remove it and keep it in the step |
| E111 | ai | `oven.unit` not `F` or `C`, `oven.temp` not a number (a marker in it gets the fix "numbers stay plain; the doubt stays in the step text"), or `temp_max` ≤ `temp` — usually two temperatures in turn ("425 puis 350"), which are not a range: `temp` holds the first, the change stays in the step |
| E112 | app | `status` or `added` written in a pasted file — the app sets these (auto-fixed on the paste path: stripped with a note, not rejected) |
| E110 | ai | `schema` missing, or a version this app does not know |
| E200 | ai | `ingredients` missing or empty |
| E201 | ai | `unit` not in the canonical unit list — the message lists the Quebec abbreviation mapping (`tasse` → `cup`, `livre` → `lb`, `c. à thé` → `tsp`) |
| E202 | ai | `unit` present without `qty` |
| E203 | ai | `qty` present without `unit` |
| E204 | ai | `qty` neither a number nor a fraction string (`"1 1/2"`, `"2/3"`). A range in one string (`"2-3"`) gets the fix `qty: 2, qty_max: 3`; a marker in the value (`"[+]"`, `"2-3 [?]"`) the fix "numbers stay plain; the doubt goes in `note`" (for `[+]`: remove `qty` and `unit`, the entry is just its `name`) |
| E205 | ai | `qty_max` present without `qty`, or `qty_max` ≤ `qty` |
| E206 | ai | `to_taste: true` together with `qty` or `unit` |
| E207 | ai | ingredient entry has no `name`, or `name` is not text |
| E208 | ai | `ingredients` is a flat list rather than groups with `items` |
| E209 | ai | duplicate ingredient `name` within one group |
| E210 | ai | `name` contains digits followed by a unit — quantity smuggled into the name |
| E211 | ai | `name` contains a comma and no `note`/`prep` — probably merged ingredients |
| E212 | ai | `buy_instead` present without `recipe` |
| E214 | ai | `alt` present without both `qty` and `unit` inside it, or with a key other than `qty`, `qty_max`, `unit` |
| E215 | ai | `or` not a list, or an entry that is neither a string nor a valid ingredient object (same rules as any ingredient entry, `name` required) |
| E216 | ai | a quantity and unit found inside `note` (`note: 2 lbs`) — should be `qty`/`unit`. Not fired when `unit` is a count or container unit (`piece`, `clove`, `leaf`, `sprig`, `stalk`, `bunch`, `slice`, `can`, `packet`, `bottle`, `jar`, `bag`) and the note holds a single size (`796 ml`, `environ 450 g`) — also when that one size is written in two unit systems, `lb`/`oz` and metric, joined by `/` or in parentheses (`10 oz / 284 ml`, `environ 1 lb (450 g)`). Always fired when `unit` is absent or a measure, when the note holds more than one amount, or when it gives an alternative (`ou`/`or` + a quantity — that belongs in `or`) |
| E217 | ai | an unknown bracket marker — only `[?]`, `[?: …]`, `[illisible]`, `[+]` are allowed. Also catches prose uncertainty (`lecture incertaine`, `incertain`) and asks for `[?]` |
| E218 | ai | a text field (`note`, `prep`, `brand`, `recipe`, `group`, `source.author`, a tag, …) holds a list, a mapping or `true`/`false` — usually a value starting with an unquoted marker (`note: [illisible]`); fixed by quoting it. Fields with their own code (`title` E101, `name` E207, `qty` E204) keep it |
| E219 | ai | an ingredient entry has an unknown key with no value — a word after a comma in a `{ … }` entry, which YAML reads as a key (`prep: cuits durs, hachés` loses `hachés`). The message names the word; the fix puts it back and quotes the value: `prep: "cuits durs, hachés"`. Replaces `W610` for that key |
| E213 | ai | sub-recipe cycle — `A` uses `B` uses `A` |
| E301 | ai | a body heading is unrecognized *and* no recognized method heading exists |

Warnings. Save, mark `needs-review`.

| Code | Fixed by | Condition |
|---|---|---|
| W302 | ai | `name` ends in a known preparation participle (`émincé`, `râpé`, `haché`) |
| W303 | app | `name` matches no registry alias and fuzzy matching found no candidate |
| W304 | ai | `name` starts with a known size descriptor (`gros`, `petit`, `grande`) |
| W305 | app | ingredient resolved by fuzzy match rather than exact alias — confirm |
| W306 | app | `recipe:` points at a slug not in the vault yet |
| W401 | ai | no method section in the body |
| W402 | ai | a step exceeds ~400 characters — probably several steps merged |
| W501 | app | tag not in the vocabulary, closest canonical suggested |
| W502 | app | `family` within edit distance 2 of an existing family — drift suspected |
| W503 | app | near-identical `title` already in the vault — duplicate paste |
| W601 | app | no `servings` |
| W602 | app | no `times` |
| W603 | app | no dish photo |
| W604 | app | `source` entirely absent — provenance lost |
| W605 | app | `[?]`, `[?: …]`, or `[illisible]` present — each location listed |
| W606 | ai | `to_taste: true` on something the registry does not class as seasoning or fat — probably should be a plain name without amount |
| W607 | ai | `name` contains a word from the known-brands list — suggest `brand:` |
| W608 | app | same title as an existing recipe — offer to make both members of a family |
| W609 | ai | step text mentions an oven temperature but `oven` is absent: a 3-digit number with `°`, `F`/`C` or `degrés` (`350 °F`, `à 350 °`, `350 F`), or right after the oven (`Four à 425`, `au four 350`, `four chaud (400)`, `bake at 350`). Not fired for sugar work (`thermomètre`, `boule molle`, `soft ball`) unless the oven is named |
| W610 | ai | unknown frontmatter key (`serving:`, `temps:`), in the frontmatter or inside `source`, `times`, `oven`, `yield`, `media`, a group or an ingredient entry — its value is ignored; the closest allowed key is suggested. A key with no value inside an ingredient entry is `E219` instead |

`E210` and `E211` are heuristics, deliberately hard errors rather than warnings.
They catch the two AI mistakes that quietly corrupt the ingredient index, and a
false positive costs one manual override — far cheaper than discovering at recipe
800 that the pantry search has been splitting onions in two the whole time.

## Several recipes in one paste

One photo can hold several recipes, so the AI may return several fenced files in
one answer. The paste box accepts that: each fence is validated and saved as its
own recipe. The fix-request block then covers only the failing ones, each with its
own file included, and says which recipes already saved so the AI does not resend
them.

## Human-facing validation

Her form UI never shows any of this. Codes and fix-request blocks exist for the
paste path. The form prevents these states structurally —
ingredient rows have separate `qty`, `unit`, `name`, `note`, `prep` inputs, so
`E210` and `E211` cannot be expressed in the first place.
