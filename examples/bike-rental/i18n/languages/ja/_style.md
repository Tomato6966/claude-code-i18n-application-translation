# Style guide: Japanese

## Address
- Use polite です・ます, as Japanese bike-share and transport apps do. No casual タメ口, no heavy keigo (させていただきます, いたします).
- Instructions end in 〜してください: 「自転車をラックに戻してください。」
- Skip あなた. Leave the subject out: 「利用を開始しました。」
- Buttons use a noun or the plain 〜する form: 「解錠する」「返却」
- ご is fine in set phrases (ご利用ありがとうございます). Don't add it everywhere.

## Sentences
- Short, one idea per sentence. Readers are standing next to a bike.
- Translate the meaning, not the English word order. Prefer active verbs: 「料金がかかります」, not 「料金が請求されます」.
- Put the condition or place first and the action last: 「返却するには、ラックに差し込んでください。」
- Japanese has no gender, case endings or plural, but counters and particles matter.
  - Put the counter next to the variable: 「{count}台利用できます」「残り{minutes}分」
  - Quote names that may be long or in any script: 「{station}」で返却してください
  - Don't attach さん, ら or たち to a variable unless the source clearly needs it.
  - Never build a sentence from separately translated fragments if one full string is possible.
- Don't copy source mistakes (typos, wrong numbers of spaces, unclear wording). Write the intended meaning and report the problem. Don't change prices or times on your own.

## Spelling
- Script: standard 常用漢字 with kana. Write ください, できる, など in hiragana.
- Katakana keeps the long vowel mark: ユーザー, サーバー. No half-width katakana.
- Keep brand and tech names in Latin letters: Pedalo, Bluetooth, GPS. QRコード is written without a space.
- No space between Japanese and Latin letters or numbers: 「GPSをオンにする」
- Numbers and Latin letters are half-width: 10分, 30分ごと, 2km. Money: 200円 (keep the source currency).
- Punctuation is full-width: 。、？！（）：. Use ！ rarely. No space before punctuation.
- Quotation marks are 「」, nested 『』. Not " ".
- No capital-letter emphasis to copy: English Title Case has no equivalent.
- Compounds are written solid: 料金プラン, 利用履歴.

## Labels
- As short as the source. Prefer compact nouns: 「設定」「利用履歴」「支払い方法」
- No 。 on buttons, titles or field names.
- Drop words the screen already makes clear: "Enter your bike number" → 「自転車番号」
- Full sentences (errors, help text) take です・ます and end with 。
