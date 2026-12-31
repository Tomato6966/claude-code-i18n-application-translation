# Style guide: German

## Address
- Use informal **du**, as German bike and scooter sharing apps (e.g. nextbike, Call a Bike style) and most mobility apps do. Lowercase: du, dein, dir.
- Instructions in the du imperative: *Scanne den Code.* / *Gib die Radnummer ein.*
- Never mix in "Sie". Never use "man" where "du" works.
- Buttons use the infinitive, not the imperative: *Rad entsperren*, *Fahrt beenden*.

## Sentences
- Short and natural. One idea per sentence. Put the most important information first.
- Active verbs: *Wir berechnen 1 €.* not *Es erfolgt eine Berechnung von 1 €.*
- Goal before action: *Um die Fahrt zu beenden, stell das Rad in ein Dock.*
- Translate the meaning, not the word order. Do not copy typos, double words or unclear phrasing from the source.
- Variables with unknown gender or case: avoid articles, adjectives and endings that depend on them. Put the variable after a noun or colon:
  - *Station: {station}* or *Abholung an der Station {station}*, not *Am {station}*
  - *Dein Tarif: {plan}*, not *Dein neuer {plan}*
- Unknown number: use the app's plural forms if available. Otherwise use a label: *Verbleibende Minuten: {count}*, never *Minute(n)*.

## Spelling
- Standard German spelling: capitalise all nouns. No all-caps words for emphasis.
- Latin script with ä, ö, ü, ß. Never write ae, oe, ue, ss as substitutes.
- Write compounds as one word: *Radnummer*, *Monatsabo*. With names or English parts, hyphenate: *Pedalo-Station*, *QR-Code*.
- No "Deppenleerzeichen": not *Rad Nummer*.
- Quotation marks: „Fahrt beenden“.
- Space before units and currency: *10 Min.*, *2,50 €*, *30 %*. No space before . , : ; ! ?
- Decimal comma; 24-hour time: *14:30 Uhr*.
- Ellipsis with a space after a whole word: *Wird entsperrt …*
- English words only when users really say them (*App*, *Code*). Capitalise them as German nouns.
- Gender-neutral where easy (*alle, die mitfahren*); no asterisks or colons inside words.

## Labels
- As short as the source. Drop articles and "bitte".
- Buttons: infinitive, *Pausieren*, *Reservieren*, *Scannen*.
- Field names and titles: nouns, *Radnummer*, *Meine Fahrten*.
- No full stop after buttons, titles or field names.
- If too long, shorten the wording; do not invent abbreviations. *Min.* and *Std.* are fine.
